import { act, cleanup, render, screen } from "@testing-library/react";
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
afterEach(cleanup);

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
    const start = screen.getByRole("button", { name: "Receive with ZMODEM" });
    await user.click(
      screen.getByRole("button", { name: "Choose partial file" }),
    );
    expect(start).toBeDisabled();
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
    await user.click(start);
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
  const wait = screen.getByRole("button", { name: "Wait for peer" });
  expect(wait).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Choose save location" }),
  );
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(wait);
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
  expect(wait).toBeDisabled();
  expect(screen.queryByText("Stopped")).toBeNull();
  expect(settle).toBeDefined();
  await act(async () =>
    settle?.({ ...armed, state: "cancelled", revision: "10" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("Stopped");
  expect(wait).toBeEnabled();
});
