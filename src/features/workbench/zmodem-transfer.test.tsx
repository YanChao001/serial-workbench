import { createHash, webcrypto } from "node:crypto";
import { nativeErrorText } from "@/lib/native-error";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { SelectedFileResource } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { zmodemArmReceive, zmodemReceive } from "./file-protocol-actions";
import { operationText } from "./operation-text";
import { operation } from "./test-fixtures";
import { allowControlActions } from "./session-controls.test-fixtures";
import { ZmodemTransfer } from "./zmodem-transfer";

const t = createTranslator(en);
const target: Target = {
  hostId: "file-host",
  kind: "session",
  id: "session-4",
  sessionId: "session-4",
  sessionEpoch: "19",
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function selected(
  id: string,
  name: string,
  length: string,
): SelectedFileResource {
  return {
    reference: { hostId: target.hostId, kind: "file", id, revision: "5" },
    name,
    mime: "application/octet-stream",
    length,
  };
}

it.each([true, false])(
  "only binds a currently selected partial file (keep=%s)",
  async (keep) => {
    const destination = selected("destination", "received.bin", "0");
    const prefix = selected("prefix", "partial.bin", "512");
    const admitted: Operation = {
      ...operation(undefined, target.id),
      executionHostId: target.hostId,
      target,
      actionId: zmodemReceive,
      state: "queued",
    };
    const host = {
      pickFile: vi
        .fn<HostContextValue["pickFile"]>()
        .mockResolvedValueOnce(prefix)
        .mockResolvedValueOnce(destination),
      invoke: vi.fn<HostContextValue["invoke"]>().mockResolvedValue(admitted),
      readFile: vi.fn<HostContextValue["readFile"]>(),
      waitForOperation: vi
        .fn<HostContextValue["waitForOperation"]>()
        .mockResolvedValue({
          ...admitted,
          state: "cancelled",
          revision: "10",
        }),
      watchActions: vi.fn<HostContextValue["watchActions"]>(() => () => {}),
    };
    const user = userEvent.setup();
    render(
      <ZmodemTransfer
        t={t}
        host={host}
        target={target}
        operations={[]}
        disabled={false}
        revision="21"
        readCursor={async () => "741"}
        operationText={operationText(t, (code) => code ?? "Failed")}
      />,
    );
    await user.click(screen.getByRole("radio", { name: "Receive" }));
    const start = () =>
      screen.getByRole("button", { name: "Receive with ZMODEM" });
    await user.click(
      screen.getByRole("button", { name: "Choose partial file" }),
    );
    expect(start()).toBeDisabled();
    await user.click(
      screen.getByRole("button", { name: "Choose save location" }),
    );
    if (!keep)
      await user.click(
        screen.getByRole("button", { name: "Remove partial file" }),
      );
    expect(host.pickFile.mock.calls.map(([role]) => role)).toEqual([
      "source",
      "protocolTarget",
    ]);
    expect(host.invoke).not.toHaveBeenCalled();
    await user.click(start());
    expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
      {
        actionId: zmodemReceive,
        target,
        expectedRevision: "21",
        executionMode: "independent",
        params: {
          targetRef: destination.reference,
          startEventSeq: "741",
          ...(keep ? { prefixRef: prefix.reference } : {}),
        },
      },
      expect.any(AbortSignal),
    );
  },
);

it("arms the selected destination and reports cancellation only after the same operation settles", async () => {
  const destination = selected("destination", "received.bin", "0");
  const armed: Operation = {
    ...operation(undefined, target.id),
    executionHostId: target.hostId,
    target,
    actionId: zmodemArmReceive,
    state: "running",
  };
  let settle: ((value: Operation) => void) | undefined;
  const cancel = vi.fn().mockResolvedValue(undefined);
  const host = {
    pickFile: vi
      .fn<HostContextValue["pickFile"]>()
      .mockResolvedValue(destination),
    invoke: vi.fn<HostContextValue["invoke"]>().mockResolvedValue(armed),
    readFile: vi.fn<HostContextValue["readFile"]>(),
    waitForOperation: vi
      .fn<HostContextValue["waitForOperation"]>()
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            settle = resolve;
          }),
      ),
    watchActions: allowControlActions,
  };
  const user = userEvent.setup();
  render(
    <ZmodemTransfer
      t={t}
      host={host}
      target={target}
      operations={[]}
      disabled={false}
      canArmReceive
      readCursor={async () => "741"}
      operationText={operationText(t, (code) => code ?? "Failed")}
      cancel={cancel}
    />,
  );
  await user.click(screen.getByRole("radio", { name: "Receive" }));
  const wait = () => screen.getByRole("button", { name: "Wait for peer" });
  expect(wait()).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Choose save location" }),
  );
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(wait());
  expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      actionId: zmodemArmReceive,
      target,
      params: { targetRef: destination.reference, startEventSeq: "741" },
    }),
    expect.any(AbortSignal),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Waiting for the peer to start",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledWith(armed, expect.any(AbortSignal));
  expect(
    screen.queryByRole("button", { name: "Wait for peer" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Stopped")).toBeNull();
  expect(settle).toBeDefined();
  await act(async () =>
    settle?.({ ...armed, state: "cancelled", revision: "10" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("Stopped");
  expect(screen.getByRole("button", { name: "Wait for peer" })).toBeEnabled();
});

it("follows an existing automatic receive without attaching a new draft and changes direction on the first progress report", async () => {
  const armed: Operation = {
    ...operation("armed", target.id),
    executionHostId: target.hostId,
    target,
    actionId: zmodemArmReceive,
    revision: "1",
    state: "running",
  };
  const host = {
    pickFile: vi.fn(),
    invoke: vi.fn(),
    readFile: vi.fn(),
    waitForOperation: vi.fn(() => new Promise<Operation>(() => {})),
    watchActions: allowControlActions,
  };
  const cancel = vi.fn().mockResolvedValue(undefined);
  const panel = (entry: Operation) => (
    <ZmodemTransfer
      t={t}
      host={host}
      target={target}
      operations={[entry]}
      disabled={false}
      canArmReceive
      readCursor={async () => "0"}
      operationText={operationText(t, () => "Failed")}
      cancel={cancel}
    />
  );
  const view = render(panel(armed));
  expect(screen.queryByText("armed")).not.toBeInTheDocument();
  expect(screen.getByText("Wait for peer")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Select source file" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Waiting for the peer");
  const receiving: Operation = {
    ...armed,
    revision: "2",
    progress: { completed: "0", unit: "bytes" },
  };
  view.rerender(panel(receiving));
  expect(screen.getByText("Receive with ZMODEM")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("0 B");
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(screen.queryByText(/Waiting for the peer/)).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledExactlyOnceWith(
    receiving,
    expect.any(AbortSignal),
  );
  expect(host.invoke).not.toHaveBeenCalled();
});

it("does not report success while reading a timed-out automatic receive receipt", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const ref = {
    hostId: target.hostId,
    kind: "plugin_result" as const,
    id: "deadline",
    revision: "1",
  };
  const done: Operation = {
    ...operation(ref.id, target.id),
    executionHostId: target.hostId,
    target,
    actionId: zmodemArmReceive,
    state: "succeeded",
    result: { kind: "reference", value: { resultRef: ref } },
  };
  const bytes = Buffer.from(
    JSON.stringify({ outcome: "failed", errorCode: "ZMODEM_ARM_EXPIRED" }),
  );
  let finish!: () => void;
  const readFile = vi.fn<HostContextValue["readFile"]>(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            fileRef: ref,
            offset: "0",
            nextOffset: String(bytes.length),
            totalBytes: String(bytes.length),
            bytesBase64: bytes.toString("base64"),
            fingerprint: createHash("sha256").update(bytes).digest("hex"),
            atEnd: true,
          });
      }),
  );
  const host = {
    pickFile: vi.fn(),
    invoke: vi.fn(),
    readFile,
    waitForOperation: vi.fn().mockResolvedValue(done),
    watchActions: allowControlActions,
  };
  render(
    <ZmodemTransfer
      t={t}
      host={host}
      target={target}
      operations={[done]}
      disabled={false}
      canArmReceive
      readCursor={async () => "0"}
      operationText={operationText(t, (code) => nativeErrorText({ code }, t))}
    />,
  );
  await waitFor(() => expect(readFile).toHaveBeenCalledOnce());
  expect(screen.getByRole("status")).toHaveTextContent(
    "Reading transfer receipt",
  );
  await act(async () => finish());
  expect(
    await screen.findByText("The peer did not start within 60 seconds."),
  ).toBeVisible();
  expect(host.invoke).not.toHaveBeenCalled();
});
