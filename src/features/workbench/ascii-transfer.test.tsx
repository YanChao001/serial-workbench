import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { AsciiTransfer } from "./ascii-transfer";
import { asciiSend } from "./file-protocol-actions";
import { operationText } from "./operation-text";
import { allowControlActions } from "./session-controls.test-fixtures";
import { operation } from "./test-fixtures";

afterEach(cleanup);

it("shows an ASCII transfer as stopped only after the Host settles cancellation", async () => {
  const t = createTranslator(en);
  const target: Target = {
    hostId: "file-host",
    kind: "session",
    id: "session-4",
    sessionId: "session-4",
    sessionEpoch: "19",
  };
  const admitted: Operation = {
    ...operation(undefined, target.id),
    executionHostId: target.hostId,
    target,
    actionId: asciiSend,
    state: "running",
  };
  let settle: ((operation: Operation) => void) | undefined;
  const terminal = new Promise<Operation>((resolve) => {
    settle = resolve;
  });
  const host = {
    pickFile: vi.fn<HostContextValue["pickFile"]>().mockResolvedValue({
      reference: {
        hostId: target.hostId,
        kind: "file",
        id: "source",
        revision: "1",
      },
      name: "source.txt",
      mime: "text/plain",
      length: "8",
    }),
    invoke: vi.fn<HostContextValue["invoke"]>().mockResolvedValue(admitted),
    readFile: vi.fn<HostContextValue["readFile"]>(),
    waitForOperation: vi.fn<HostContextValue["waitForOperation"]>(
      async (_operation, _signal, until) => {
        const settled = await terminal;
        if (until === "terminal") return settled;
        throw Object.assign(new Error("Operation did not succeed"), {
          code: "OPERATION_ABORTED",
          operationId: settled.operationId,
          operationState: settled.state,
        });
      },
    ),
    watchActions: allowControlActions,
  };
  const cancel = vi.fn().mockResolvedValue(undefined);
  render(
    <AsciiTransfer
      t={t}
      host={host}
      target={target}
      operations={[]}
      disabled={false}
      readCursor={async () => "1"}
      operationText={operationText(t, (code) => code ?? "Failed")}
      cancel={cancel}
    />,
  );

  const user = userEvent.setup();
  const send = screen.getByRole("button", { name: "Send with ASCII" });
  await user.click(screen.getByRole("button", { name: "Select source file" }));
  await user.click(send);
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledWith(admitted, expect.any(AbortSignal));
  expect(send).toBeDisabled();
  expect(screen.queryByText("Stopped")).toBeNull();

  expect(settle).toBeDefined();
  await act(async () =>
    settle?.({ ...admitted, state: "cancelled", revision: "2" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("Stopped");
  expect(send).toBeEnabled();
  expect(host.readFile).not.toHaveBeenCalled();
});
