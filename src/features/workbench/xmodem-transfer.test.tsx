import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import type { SelectedFileResource } from "@/lib/tauri";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { operationText } from "./operation-text";
import { operation } from "./test-fixtures";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";
import {
  activeFileProtocol,
  xmodemReceive,
  xmodemSend,
  zmodemArmReceive,
  verifyReadbackRetry,
} from "./file-protocol-actions";
import { allowControlActions } from "./session-controls.test-fixtures";
import { XmodemTransfer } from "./xmodem-transfer";

const t = createTranslator(en);
afterEach(cleanup);
const target: Target = {
  hostId: "file-host",
  kind: "session",
  id: "session-4",
  sessionId: "session-4",
  sessionEpoch: "19",
};

it("selects only active file protocols for this session and honors an explicit task", () => {
  const active: Operation = {
    ...operation("live"),
    executionHostId: target.hostId,
    target,
    actionId: zmodemArmReceive,
    state: "running",
  };
  const context = { target, operations: [active] };
  expect(activeFileProtocol(context)).toBe("zmodem");
  expect(activeFileProtocol(context, "live")).toBe("zmodem");
  expect(activeFileProtocol(context, "elsewhere")).toBeUndefined();
  expect(
    activeFileProtocol({
      ...context,
      target: { ...target, sessionEpoch: "20" },
    }),
  ).toBeUndefined();
  expect(
    activeFileProtocol({
      ...context,
      operations: [{ ...active, state: "cancelled" }],
    }),
  ).toBeUndefined();
  expect(
    activeFileProtocol({
      ...context,
      operations: [
        { ...active, actionId: verifyReadbackRetry, state: "cancel_requested" },
      ],
    }),
  ).toBe("readback");
});

function fixture(actionId: string) {
  const file: SelectedFileResource = {
    reference: {
      hostId: target.hostId,
      kind: "file",
      id: "selected-file",
      revision: "5",
    },
    name: "selected.bin",
    mime: "application/octet-stream",
    length: "420",
  };
  const admitted: Operation = {
    ...operation(undefined, target.id),
    executionHostId: target.hostId,
    target,
    actionId,
    state: "queued",
  };
  const host = {
    pickFile: vi.fn<HostContextValue["pickFile"]>().mockResolvedValue(file),
    invoke: vi.fn<HostContextValue["invoke"]>().mockResolvedValue(admitted),
    readFile: vi.fn<HostContextValue["readFile"]>(),
    waitForOperation: vi
      .fn<HostContextValue["waitForOperation"]>()
      .mockResolvedValue({
        ...admitted,
        state: "cancelled",
      }),
    watchActions: allowControlActions,
  };
  const readCursor = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockResolvedValue("741");
  const user = userEvent.setup();
  const cancel = vi.fn().mockResolvedValue(undefined);
  const panel = (
    operations: Operation[],
    disabled = false,
    revision = "21",
  ) => (
    <XmodemTransfer
      cancel={cancel}
      t={t}
      host={host}
      target={target}
      operations={operations}
      disabled={disabled}
      revision={revision}
      readCursor={readCursor}
      operationText={operationText(t, (code) => code ?? "Failed")}
    />
  );
  const listeners = new Set<() => void>();
  const view = render(panel([]), {
    wrapper: ({ children }) => (
      <WorkbenchBeforeLeave.Provider value={listeners}>
        {children}
      </WorkbenchBeforeLeave.Provider>
    ),
  });
  return {
    user,
    file,
    host,
    readCursor,
    admitted,
    cancel,
    leave: () => listeners.forEach((stop) => stop()),
    refresh: (operations: Operation[], disabled = false, revision = "21") =>
      view.rerender(panel(operations, disabled, revision)),
  };
}

it.each(["restricted", "revision", "competing", "leave"] as const)(
  "discards a late replacement after %s without unlocking the next picker",
  async (change) => {
    const { user, host, file, admitted, refresh, leave } = fixture(xmodemSend);
    const choose = screen.getByRole("button", { name: "Select source file" });
    const send = () => screen.getByRole("button", { name: "Send with XMODEM" });
    const source = screen.getByRole("textbox", { name: "Source file" });
    await user.click(choose);
    let release!: (file: SelectedFileResource) => void;
    let retry!: (file: SelectedFileResource) => void;
    host.pickFile
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          retry = resolve;
        }),
      );
    await user.click(choose);
    const signal = host.pickFile.mock.calls[1]?.[1];
    if (change === "leave") act(() => leave());
    else
      refresh(
        change === "competing"
          ? [
              {
                ...admitted,
                actionId: "swb.builtin.file-protocol.kermit-receive",
              },
            ]
          : [],
        change === "restricted",
        change === "revision" ? "22" : "21",
      );
    refresh([]);
    expect(signal?.aborted).toBe(true);
    expect(source).toHaveValue(file.name);
    expect(send()).toBeEnabled();
    await user.click(choose);
    await act(async () => release({ ...file, name: "late.bin" }));
    expect(source).toHaveValue(file.name);
    expect(send()).toBeDisabled();
    expect(choose).toHaveAttribute("aria-disabled", "true");
    await act(async () => retry({ ...file, name: "current.bin" }));
    expect(source).toHaveValue("current.bin");
    expect(send()).toBeEnabled();
    expect(host.invoke).not.toHaveBeenCalled();
  },
);

it.each(["restricted", "revision", "competing"] as const)(
  "retires a pending cursor after %s even if the session becomes ready again",
  async (change) => {
    const { user, host, readCursor, admitted, refresh } = fixture(xmodemSend);
    let release!: (position: string) => void;
    readCursor.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const send = () => screen.getByRole("button", { name: "Send with XMODEM" });
    await user.click(
      screen.getByRole("button", { name: "Select source file" }),
    );
    await user.click(send());
    const signal = readCursor.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    refresh(
      change === "competing"
        ? [
            {
              ...admitted,
              actionId: "swb.builtin.file-protocol.kermit-receive",
            },
          ]
        : [],
      change === "restricted",
      change === "revision" ? "22" : "21",
    );
    refresh([]);
    expect(send()).toBeEnabled();
    expect(send()).toHaveAccessibleDescription(/Transfer not started/);
    expect(signal?.aborted).toBe(true);
    let finish!: (position: string) => void;
    readCursor.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await user.click(send());
    await act(async () => release("415"));
    expect(host.invoke).not.toHaveBeenCalled();
    expect(send()).toBeDisabled();
    expect(send()).toHaveAccessibleDescription(/Reading the stream position/);
    await act(async () => finish("741"));
    expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        params: expect.objectContaining({ startEventSeq: "741" }),
      }),
      expect.any(AbortSignal),
    );
  },
);

it("only starts a selected source after explicit confirmation and reads a fresh cursor", async () => {
  const { user, file, host, readCursor } = fixture(xmodemSend);
  const start = () => screen.getByRole("button", { name: "Send with XMODEM" });
  expect(start()).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Select source file" }));
  expect(host.pickFile).toHaveBeenCalledWith("source", expect.any(AbortSignal));
  expect(screen.getByRole("textbox", { name: "Source file" })).toHaveValue(
    file.name,
  );
  expect(readCursor).not.toHaveBeenCalled();
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start());
  expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
    {
      actionId: xmodemSend,
      target,
      expectedRevision: "21",
      executionMode: "independent",
      params: {
        sourceRef: file.reference,
        blockBytes: "1024",
        startEventSeq: "741",
      },
    },
    expect.any(AbortSignal),
  );
});

it("keeps a new receive task cancellable after an earlier send has stopped", async () => {
  const { user, host, admitted, cancel, refresh } = fixture(xmodemSend);
  await user.click(screen.getByRole("button", { name: "Select source file" }));
  await user.click(screen.getByRole("button", { name: "Send with XMODEM" }));
  await screen.findByText("Stopped");
  const previous = { ...admitted, state: "cancelled" as const };
  const next = {
    ...admitted,
    operationId: "next",
    actionId: xmodemReceive,
    state: "running" as const,
  };
  host.waitForOperation.mockImplementation(
    () => new Promise<Operation>(() => {}),
  );
  refresh([previous, { ...next, target: { ...target, sessionEpoch: "18" } }]);
  expect(
    screen.queryByRole("button", { name: "Cancel" }),
  ).not.toBeInTheDocument();
  refresh([previous, next]);
  const stop = screen.getByRole("button", { name: "Cancel" });
  await user.click(stop);
  expect(cancel).toHaveBeenCalledExactlyOnceWith(next, expect.any(AbortSignal));
  refresh([{ ...next, revision: "3", state: "cancelled" }, previous]);
  expect(
    screen.queryByRole("button", { name: "Cancel" }),
  ).not.toBeInTheDocument();
  refresh([next]);
  expect(screen.getByText("Stopped")).toBeVisible();
});

it("chooses a receive destination and sends only a valid explicit length", async () => {
  const { user, file, host } = fixture(xmodemReceive);
  await user.click(screen.getByRole("radio", { name: "Receive" }));
  const numeric = screen.getByRole("textbox", {
    name: "Expected bytes (optional)",
  });
  const start = () =>
    screen.getByRole("button", { name: "Receive with XMODEM" });
  await user.click(
    screen.getByRole("button", { name: "Choose save location" }),
  );
  expect(host.pickFile).toHaveBeenCalledWith(
    "protocolTarget",
    expect.any(AbortSignal),
  );
  await user.type(numeric, "70000000");
  expect(start()).toBeDisabled();
  expect(numeric).toHaveAttribute("aria-invalid", "true");
  await user.clear(numeric);
  await user.type(numeric, "44");
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start());
  expect(host.invoke).toHaveBeenCalledExactlyOnceWith(
    {
      actionId: xmodemReceive,
      target,
      expectedRevision: "21",
      executionMode: "independent",
      params: {
        targetRef: file.reference,
        startEventSeq: "741",
        maximumBytes: "67108864",
        expectedBytes: "44",
      },
    },
    expect.any(AbortSignal),
  );
});
