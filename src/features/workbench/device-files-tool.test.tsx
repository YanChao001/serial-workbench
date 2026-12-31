import { createHash, webcrypto } from "node:crypto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileReadParams } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostInvocation } from "@/providers/host-context";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";
import { DeviceFilesTool } from "./device-files-tool";
import {
  deviceFilesCreate,
  deviceFilesDelete,
  deviceFilesList,
  deviceFilesRead,
  parseDeviceFilesReport,
} from "./device-files-model";
import { operationText } from "./operation-text";
import {
  observeControlActions,
  target,
} from "./session-controls.test-fixtures";
import { operation } from "./test-fixtures";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["cancelled", "failed", "interrupted", "unknown", "late"] as const)(
  "releases the form when the Host reports %s",
  async (state) => {
    const t = createTranslator(en);
    const permissions = observeControlActions();
    const accepted = {
      ...operation("list-request"),
      target,
      actionId: deviceFilesList,
      state: "queued" as const,
    };
    const invoke = vi.fn(async () => accepted);
    const waitForOperation = vi.fn(
      async (
        _op: ReturnType<typeof operation>,
        _signal?: AbortSignal,
        until?: string,
      ) => {
        if (state === "late") throw new Error("Disconnected");
        if (until !== "terminal") throw new Error("Non-success terminal state");
        return { ...accepted, revision: "2", state };
      },
    );
    const readFile = vi.fn();
    const text = operationText(t, (error) => error ?? "Failed");
    const tool = (operations: ReturnType<typeof operation>[]) => (
      <DeviceFilesTool
        t={t}
        deviceName="Virtual"
        operations={operations}
        target={target}
        disabled={false}
        operationText={text}
        readCursor={async () => "7"}
        host={{
          invoke,
          pickFile: vi.fn(),
          watchActions: permissions.watchActions,
          waitForOperation,
          readFile,
        }}
      />
    );
    const view = render(tool([]));
    act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
    const user = userEvent.setup();
    const confirm = screen.getByRole("checkbox", { name: /blank MicroPython/ });
    await user.click(confirm);
    await user.click(screen.getByRole("button", { name: "List directory" }));
    if (state === "late") {
      const refresh = await screen.findByRole("button", {
        name: "Refresh receipt",
      });
      const cancelled = {
        ...accepted,
        state: "cancelled" as const,
        revision: "2",
      };
      view.rerender(
        tool([
          { ...cancelled, revision: "0" },
          { ...cancelled, operationId: "other" },
          { ...cancelled, actionId: deviceFilesRead },
        ]),
      );
      expect(confirm).toBeDisabled();
      expect(refresh).toBeEnabled();
      view.rerender(tool([cancelled]));
      expect(refresh).not.toBeInTheDocument();
    }
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(confirm).not.toBeChecked();
    expect(
      screen.getByText(
        new RegExp(text.states[state === "late" ? "cancelled" : state]),
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Queued/)).toBeNull();
    expect(invoke).toHaveBeenCalledOnce();
    expect(readFile).not.toHaveBeenCalled();
  },
);

it.each(["ready", "revoked"])("reads files with %s access", async (access) => {
  const t = createTranslator(en);
  const permissions = observeControlActions();
  const idFor = (actionId: string) =>
    actionId === deviceFilesList ? "dir-result" : "read-result";
  const referenceFor = (id: string) => ({
    id,
    hostId: target.hostId,
    kind: "plugin_result",
    revision: "1",
  });
  const invoke = vi.fn(async (call: HostInvocation) => ({
    ...operation(idFor(call.actionId)),
    target,
    actionId: call.actionId,
    state: "queued" as const,
  }));
  const readCursor = vi
    .fn()
    .mockResolvedValueOnce("22")
    .mockResolvedValueOnce("43");
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const fileRead = vi.fn(async ({ fileRef }: FileReadParams) => {
    if (fileRef.id === "read-result" && access === "revoked") await pending;
    const content = Buffer.from(
      JSON.stringify(
        fileRef.id === "dir-result"
          ? {
              outcome: "completed",
              console: "restored",
              path: "/flash",
              entries: [
                { name: "logs", kind: "directory" },
                { name: "wave.bin", kind: "file", size: "4" },
              ],
            }
          : {
              outcome: "completed",
              console: "restored",
              path: "/flash/wave.bin",
              offset: 0,
              bytesBase64: "AAT/Cg==",
              hasMore: false,
            },
      ),
    );
    return {
      fileRef,
      offset: "0",
      nextOffset: String(content.length),
      totalBytes: String(content.length),
      atEnd: true,
      bytesBase64: content.toString("base64"),
      fingerprint: createHash("sha256").update(content).digest("hex"),
    };
  });
  render(
    <DeviceFilesTool
      t={t}
      deviceName="COM7"
      operations={[]}
      target={target}
      disabled={false}
      revision="5"
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={readCursor}
      host={{
        invoke,
        pickFile: vi.fn(),
        watchActions: permissions.watchActions,
        waitForOperation: vi.fn(async (accepted) => ({
          ...accepted,
          state: "succeeded",
          result: {
            kind: "reference",
            value: { resultRef: referenceFor(accepted.operationId) },
          },
        })),
        readFile: fileRead,
      }}
    />,
  );
  const user = userEvent.setup();
  const listing = () => screen.getByRole("button", { name: "List directory" });
  const confirm = screen.getByRole("checkbox", { name: /blank MicroPython/ });
  expect(confirm).toBeDisabled();
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  expect(listing()).toBeDisabled();
  const path = screen.getByRole("textbox", { name: "Device path" });
  await user.clear(path);
  await user.type(path, "/flash");
  await user.click(confirm);
  expect(invoke).not.toHaveBeenCalled();
  await user.click(listing());
  expect(invoke).toHaveBeenNthCalledWith(
    1,
    {
      actionId: deviceFilesList,
      executionMode: "independent",
      target,
      expectedRevision: "5",
      params: {
        path: "/flash",
        ordinal: 0,
        limit: 64,
        idleConfirmed: true,
        startEventSeq: "22",
      },
    },
    expect.any(AbortSignal),
  );
  const file = await screen.findByRole("button", { name: "wave.bin" });
  expect(screen.getByRole("button", { name: "logs" })).toBeVisible();
  expect(confirm).toBeChecked();
  await user.click(file);
  expect(path).toHaveValue("/flash/wave.bin");
  expect(path).toHaveFocus();
  expect(invoke).toHaveBeenCalledTimes(1);
  const length = screen.getByRole("textbox", { name: "Bytes to read" });
  await user.clear(length);
  await user.type(length, "4");
  await user.click(screen.getByRole("button", { name: "Read file" }));
  if (access === "revoked") {
    await waitFor(() => expect(fileRead).toHaveBeenCalledTimes(2));
    act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
    act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
    finish();
  }
  expect(await screen.findByText("00 04 FF 0A")).toBeVisible();
  expect(confirm).toHaveAttribute("aria-checked", String(access === "ready"));
  expect(invoke).toHaveBeenNthCalledWith(
    2,
    {
      actionId: deviceFilesRead,
      executionMode: "independent",
      target,
      expectedRevision: "5",
      params: {
        path: "/flash/wave.bin",
        offset: 0,
        length: 4,
        idleConfirmed: true,
        startEventSeq: "43",
      },
    },
    expect.any(AbortSignal),
  );
  act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
  expect(screen.queryByText("00 04 FF 0A")).toBeNull();
  expect(screen.getByRole("button", { name: "Read file" })).toBeDisabled();
});

it("rejects results outside the request identity and requires an exact page continuation", () => {
  const request = {
    kind: "directory",
    path: "/flash",
    ordinal: 4,
    limit: 1,
  } as const;
  const result = {
    outcome: "completed",
    path: "/flash",
    console: "restored",
    entries: [{ name: "wave.bin", kind: "file", size: "7" }],
    nextOrdinal: 5,
  };
  expect(parseDeviceFilesReport(result, request)).toMatchObject({
    nextOrdinal: 5,
  });
  expect(() =>
    parseDeviceFilesReport({ ...result, nextOrdinal: 6 }, request),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport({ ...result, path: "/sd" }, request),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport(
      { ...result, entries: [{ kind: "file", name: "../bad" }] },
      request,
    ),
  ).toThrow();
});

it("validates desktop file selection before invoking one session-scoped creation", async () => {
  const t = createTranslator(en);
  const permissions = observeControlActions();
  const source = {
    reference: {
      hostId: target.hostId,
      kind: "file",
      id: "sample",
      revision: "5",
    },
    name: "empty.bin",
    mime: "application/octet-stream",
    length: "0",
  };
  const pickFile = vi
    .fn()
    .mockResolvedValueOnce({ ...source, name: "large.bin", length: "4097" })
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce(null);
  const metadata = {
    fileRef: source.reference,
    purpose: "read_file" as const,
    length: source.length,
    fingerprint: createHash("sha256").digest("hex"),
  };
  const readMetadata = vi
    .fn()
    .mockResolvedValueOnce({ ...metadata, length: "1" })
    .mockResolvedValueOnce(metadata);
  const invoke = vi.fn(async (call: HostInvocation) => ({
    ...operation("create-result"),
    target,
    actionId: call.actionId,
    state: "queued" as const,
  }));
  const result = {
    kind: "plugin_result",
    id: "create-result",
    hostId: target.hostId,
    revision: "1",
  };
  const content = Buffer.from(
    JSON.stringify({
      outcome: "completed",
      console: "restored",
      path: "/flash/empty",
      status: "created",
      bytes: 0,
    }),
  );
  const fileRead = vi.fn(async ({ fileRef }: FileReadParams) => ({
    fileRef,
    offset: "0",
    nextOffset: String(content.length),
    totalBytes: String(content.length),
    atEnd: true,
    bytesBase64: content.toString("base64"),
    fingerprint: createHash("sha256").update(content).digest("hex"),
  }));
  const readCursor = vi.fn().mockResolvedValue("52");
  render(
    <DeviceFilesTool
      t={t}
      deviceName="COM7"
      operations={[]}
      target={target}
      disabled={false}
      revision="5"
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={readCursor}
      createSource={{ kind: "native", readMetadata }}
      host={{
        invoke,
        pickFile,
        watchActions: permissions.watchActions,
        waitForOperation: vi.fn(async (accepted) => ({
          ...accepted,
          state: "succeeded",
          result: { kind: "reference", value: { resultRef: result } },
        })),
        readFile: fileRead,
      }}
    />,
  );
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  const user = userEvent.setup();
  const consent = screen.getByRole("checkbox", { name: /blank MicroPython/ });
  await user.click(consent);
  await user.click(screen.getByRole("radio", { name: "Create" }));
  expect(consent).not.toBeChecked();
  const path = screen.getByRole("textbox", { name: "Device path" });
  await user.clear(path);
  await user.type(path, "/flash/empty");
  const pick = screen.getByRole("button", { name: "Select source file" });
  const submit = () =>
    screen.getByRole("button", { name: "Create device file" });
  await user.click(pick);
  expect(await screen.findByRole("alert")).toHaveTextContent("4 KiB or less");
  expect(submit()).toBeDisabled();
  await user.click(pick);
  const filename = screen.getByRole("textbox", { name: "Local source file" });
  await waitFor(() => expect(filename).toHaveValue("empty.bin"));
  expect(screen.getByText("0 B", { exact: true })).toBeVisible();
  await user.click(pick);
  expect(filename).toHaveValue("empty.bin");
  expect(readMetadata).not.toHaveBeenCalled();
  let finishPicker!: (value: typeof source) => void;
  pickFile.mockReturnValueOnce(
    new Promise<typeof source>((resolve) => {
      finishPicker = resolve;
    }),
  );
  await user.click(pick);
  act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  expect(consent).toBeEnabled();
  await act(async () => finishPicker({ ...source, name: "stale.bin" }));
  expect(filename).toHaveValue("empty.bin");
  await user.click(consent);
  expect(invoke).not.toHaveBeenCalled();
  await user.click(submit());
  await screen.findByRole("alert");
  expect(invoke).not.toHaveBeenCalled();
  expect(readCursor).not.toHaveBeenCalled();
  expect(consent).not.toBeChecked();
  await user.click(consent);
  await user.click(submit());
  expect(await screen.findByText("Created and verified 0 B.")).toBeVisible();
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    {
      actionId: deviceFilesCreate,
      executionMode: "independent",
      target,
      expectedRevision: "5",
      params: {
        path: "/flash/empty",
        bytesBase64: "",
        idleConfirmed: true,
        startEventSeq: "52",
      },
    },
    expect.any(AbortSignal),
  );
  expect(fileRead).toHaveBeenCalledTimes(1);
  expect(consent).not.toBeChecked();
  act(() =>
    permissions.publish(
      permissions.subscriptions[0]!,
      (input) => input.actionId !== deviceFilesCreate,
    ),
  );
  expect(screen.queryByText("Created and verified 0 B.")).toBeNull();
  expect(submit()).toBeDisabled();
});

it("verifies the creation's path and byte count before trusting a result", () => {
  const request = { kind: "create", path: "/flash/new", length: 4 } as const;
  const response = {
    outcome: "completed",
    console: "restored",
    path: request.path,
  };
  expect(
    parseDeviceFilesReport(
      { ...response, status: "created", bytes: 4 },
      request,
    ),
  ).toEqual({ kind: "create", status: "created", bytes: 4 });
  expect(
    parseDeviceFilesReport({ ...response, status: "conflict" }, request),
  ).toEqual({ kind: "create", status: "conflict" });
  expect(() =>
    parseDeviceFilesReport(
      { ...response, status: "created", bytes: 3 },
      request,
    ),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport(
      { ...response, status: "unverified", bytes: 4 },
      request,
    ),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport(
      { ...response, path: "/old-session", status: "conflict" },
      request,
    ),
  ).toThrow();
});

it("reads a paired-browser source only when the user submits the binary creation", async () => {
  const t = createTranslator(en);
  const permissions = observeControlActions();
  const invoke = vi.fn(async (call: HostInvocation) => ({
    ...operation("create-browser"),
    target,
    actionId: call.actionId,
    state: "queued" as const,
  }));
  const nativePick = vi.fn();
  const { container, unmount } = render(
    <DeviceFilesTool
      t={t}
      deviceName="COM7"
      operations={[]}
      target={target}
      disabled={false}
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={async () => "8"}
      initialMode="create"
      createSource={{ kind: "browser" }}
      host={{
        invoke,
        pickFile: nativePick,
        watchActions: permissions.watchActions,
        waitForOperation: vi.fn(async (accepted) => ({
          ...accepted,
          state: "failed",
        })),
        readFile: vi.fn(),
      }}
    />,
  );
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  const source = new Uint8Array([0, 4, 255, 10]);
  const arrayBuffer = vi.fn().mockResolvedValue(source.buffer);
  const file = Object.assign(new File([source], "browser.bin"), {
    arrayBuffer,
  });
  const input =
    container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const user = userEvent.setup();
  const path = screen.getByRole("textbox", { name: "Device path" });
  await user.clear(path);
  await user.type(path, "/flash/browser.bin");
  await user.upload(input, file);
  const consent = screen.getByRole("checkbox", { name: /blank MicroPython/ });
  const submit = () =>
    screen.getByRole("button", { name: "Create device file" });
  await user.click(consent);
  await user.type(path, "2");
  expect(consent).not.toBeChecked();
  await user.type(path, "{Backspace}");
  await user.click(consent);
  await user.upload(
    input,
    Object.assign(new File([source], "new.bin"), { arrayBuffer }),
  );
  expect(consent).not.toBeChecked();
  await user.click(consent);
  act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  expect(consent).not.toBeChecked();
  await user.click(consent);
  expect(arrayBuffer).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
  await user.click(submit());
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actionId: deviceFilesCreate,
        params: {
          path: "/flash/browser.bin",
          bytesBase64: "AAT/Cg==",
          idleConfirmed: true,
          startEventSeq: "8",
        },
      }),
      expect.any(AbortSignal),
    ),
  );
  expect(arrayBuffer).toHaveBeenCalledTimes(1);
  expect(nativePick).not.toHaveBeenCalled();

  let finishRead: (bytes: ArrayBuffer) => void;
  const late = new Promise<ArrayBuffer>((resolve) => {
    finishRead = resolve;
  });
  arrayBuffer.mockReturnValueOnce(late);
  await waitFor(() => expect(consent).toBeEnabled());
  await user.click(consent);
  await user.click(submit());
  await waitFor(() => expect(arrayBuffer).toHaveBeenCalledTimes(2));
  act(() => permissions.publish(permissions.subscriptions[0]!, () => false));
  act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
  expect(consent).toBeEnabled();
  expect(consent).not.toBeChecked();
  const previous = finishRead!;
  arrayBuffer.mockReturnValueOnce(
    new Promise<ArrayBuffer>((resolve) => {
      finishRead = resolve;
    }),
  );
  await user.click(consent);
  await user.click(submit());
  await waitFor(() => expect(arrayBuffer).toHaveBeenCalledTimes(3));
  await act(async () => previous(source.buffer));
  expect(consent).toBeDisabled();
  expect(invoke).toHaveBeenCalledTimes(1);
  unmount();
  await act(async () => finishRead(source.buffer));
  expect(invoke).toHaveBeenCalledTimes(1);
});

it.each(["submit", "revoke", "leave", "unmount"])(
  "requires a fresh path and current access through cursor resolution before deletion (%s)",
  async (step) => {
    const t = createTranslator(en);
    const permissions = observeControlActions();
    const invoke = vi.fn(async (call: HostInvocation) => ({
      ...operation(call.actionId === deviceFilesList ? "list" : "delete"),
      target,
      actionId: call.actionId,
      state: "queued" as const,
    }));
    const fileRead = vi.fn(async ({ fileRef }: FileReadParams) => {
      const value =
        fileRef.id === "list"
          ? {
              path: "/flash",
              entries: [
                { name: "logs", kind: "directory" },
                { name: "wave.bin", kind: "file", size: "4" },
              ],
            }
          : { path: "/flash/wave.bin", status: "deleted" };
      const bytes = Buffer.from(
        JSON.stringify({
          outcome: "completed",
          console: "restored",
          ...value,
        }),
      );
      return {
        fileRef,
        offset: "0",
        nextOffset: String(bytes.length),
        totalBytes: String(bytes.length),
        atEnd: true,
        bytesBase64: bytes.toString("base64"),
        fingerprint: createHash("sha256").update(bytes).digest("hex"),
      };
    });
    const listeners = new Set<() => void>();
    let finishCursor!: (cursor: string) => void;
    const pendingCursor = new Promise<string>((resolve) => {
      finishCursor = resolve;
    });
    const { unmount } = render(
      <DeviceFilesTool
        t={t}
        deviceName="COM7"
        operations={[]}
        target={target}
        disabled={false}
        deleteAvailable
        revision="5"
        operationText={operationText(t, (error) => error ?? "Failed")}
        readCursor={vi
          .fn()
          .mockResolvedValueOnce("16")
          .mockReturnValueOnce(pendingCursor)}
        host={{
          invoke,
          pickFile: vi.fn(),
          watchActions: permissions.watchActions,
          waitForOperation: vi.fn(async (accepted) => ({
            ...accepted,
            state: "succeeded",
            result: {
              kind: "reference",
              value: {
                resultRef: {
                  kind: "plugin_result",
                  hostId: target.hostId,
                  id: accepted.operationId,
                  revision: "1",
                },
              },
            },
          })),
          readFile: fileRead,
        }}
      />,
      {
        wrapper: ({ children }) => (
          <WorkbenchBeforeLeave.Provider value={listeners}>
            {children}
          </WorkbenchBeforeLeave.Provider>
        ),
      },
    );
    act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
    const user = userEvent.setup();
    const path = screen.getByRole("textbox", { name: "Device path" });
    await user.clear(path);
    await user.type(path, "/flash");
    await user.click(
      screen.getByRole("checkbox", { name: /blank MicroPython/ }),
    );
    await user.click(screen.getByRole("button", { name: "List directory" }));
    const action = await screen.findByRole("button", {
      name: "Delete wave.bin",
    });
    expect(screen.queryByRole("button", { name: "Delete logs" })).toBeNull();
    await user.click(action);
    let dialog = within(
      await screen.findByRole("dialog", { name: "Delete device file" }),
    );
    expect(dialog.getByText("/flash/wave.bin")).toBeVisible();
    expect(dialog.getByText("Remove this file from COM7.")).toBeVisible();
    const inputName = "Re-enter the device path";
    await waitFor(() =>
      expect(dialog.getByRole("textbox", { name: inputName })).toHaveFocus(),
    );
    await user.type(
      dialog.getByRole("textbox", { name: inputName }),
      "/Flash/wave.bin",
    );
    await user.click(dialog.getByRole("checkbox"));
    expect(dialog.getByRole("button", { name: "Delete file" })).toBeDisabled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(action).toHaveFocus());
    expect(invoke).toHaveBeenCalledTimes(1);
    await user.click(action);
    dialog = within(
      await screen.findByRole("dialog", { name: "Delete device file" }),
    );
    const confirm = () => dialog.getByRole("button", { name: "Delete file" });
    await user.type(
      dialog.getByRole("textbox", { name: inputName }),
      "/flash/wave.bin",
    );
    expect(confirm()).toBeDisabled();
    await user.click(dialog.getByRole("checkbox"));
    expect(confirm()).toBeEnabled();
    const editing = dialog.getByRole("textbox", { name: inputName });
    if (step === "revoke") {
      await user.click(editing);
      fireEvent.compositionStart(editing);
      fireEvent.change(editing, { target: { value: "/flash/wave.binx" } });
      expect(confirm()).toBeDisabled();
    }
    act(() =>
      permissions.publish(
        permissions.subscriptions[0]!,
        (input) => input.actionId !== deviceFilesDelete,
      ),
    );
    expect(confirm()).toBeDisabled();
    expect(invoke).toHaveBeenCalledTimes(1);
    act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
    if (step === "revoke") {
      expect(editing).not.toBeInTheDocument();
      fireEvent.compositionEnd(editing, {
        target: { value: "/flash/wave.bin" },
      });
      fireEvent.input(editing, { target: { value: "/flash/wave.bin" } });
    }
    expect(confirm()).toBeDisabled();
    expect(dialog.getByRole("textbox", { name: inputName })).toHaveValue("");
    expect(dialog.getByRole("checkbox")).not.toBeChecked();
    await user.type(
      dialog.getByRole("textbox", { name: inputName }),
      "/flash/wave.bin",
    );
    await user.click(dialog.getByRole("checkbox"));
    await user.click(confirm());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Cancel" }),
    ).toHaveAccessibleDescription(
      /Delete \/flash\/wave\.bin.*Reading the stream position/,
    );
    if (step === "revoke") {
      act(() =>
        permissions.publish(
          permissions.subscriptions[0]!,
          (input) => input.actionId !== deviceFilesDelete,
        ),
      );
      act(() => permissions.publish(permissions.subscriptions[0]!, () => true));
    }
    if (step === "leave") act(() => listeners.forEach((stop) => stop()));
    if (step === "revoke" || step === "leave") {
      expect(
        screen.getByText("The file command was never sent."),
      ).toBeVisible();
      expect(
        screen.getByRole("checkbox", { name: /blank MicroPython/ }),
      ).toBeEnabled();
    }
    if (step === "unmount") unmount();
    await act(async () => finishCursor("55"));
    if (step !== "submit") {
      if (step === "revoke")
        expect(
          await screen.findByText("The file command was never sent."),
        ).toBeVisible();
      expect(invoke).toHaveBeenCalledTimes(1);
      return;
    }
    const receipt = "Deleted /flash/wave.bin and verified its absence.";
    expect(await screen.findByText(receipt)).toBeVisible();
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      {
        actionId: deviceFilesDelete,
        target,
        expectedRevision: "5",
        executionMode: "independent",
        params: {
          path: "/flash/wave.bin",
          confirmedPath: "/flash/wave.bin",
          idleConfirmed: true,
          soleWriterConfirmed: true,
          startEventSeq: "55",
        },
      },
      expect.any(AbortSignal),
    );
    expect(invoke).toHaveBeenCalledTimes(2);
    act(() =>
      permissions.publish(
        permissions.subscriptions[0]!,
        (input) => input.actionId !== deviceFilesDelete,
      ),
    );
    expect(screen.queryByText(receipt)).toBeNull();
  },
);

it("rejects deletion receipts for another path and preserves prior absence", () => {
  const request = {
    kind: "delete",
    path: "/flash/wave.bin",
    confirmedPath: "/flash/wave.bin",
    soleWriterConfirmed: true,
  } as const;
  const result = {
    outcome: "completed",
    console: "restored",
    path: request.path,
    status: "missing",
  };
  expect(parseDeviceFilesReport(result, request)).toEqual({
    kind: "delete",
    path: request.path,
    status: "missing",
  });
  expect(() =>
    parseDeviceFilesReport({ ...result, path: "/flash/other.bin" }, request),
  ).toThrow();
  expect(() =>
    parseDeviceFilesReport({ ...result, status: "created" }, request),
  ).toThrow();
  expect(
    parseDeviceFilesReport(
      {
        outcome: "failed",
        console: "unconfirmed",
        commandStatus: "accepted",
        errorCode: "MICROPYTHON_REPL_TIMEOUT",
      },
      request,
    ),
  ).toEqual({
    kind: "failed",
    path: request.path,
    consoleRestored: false,
    commandStatus: "accepted",
    errorCode: "MICROPYTHON_REPL_TIMEOUT",
  });
});
