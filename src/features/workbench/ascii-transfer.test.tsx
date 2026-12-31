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
    readFile: vi
      .fn<HostContextValue["readFile"]>()
      .mockRejectedValue(new Error("Preview unavailable")),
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
  const send = () => screen.getByRole("button", { name: "Send with ASCII" });
  await user.click(screen.getByRole("button", { name: "Select source file" }));
  expect(await screen.findByText(/Could not check the source/)).toBeVisible();
  await user.click(send());
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(cancel).toHaveBeenCalledWith(admitted, expect.any(AbortSignal));
  expect(
    screen.queryByRole("button", { name: "Send with ASCII" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Stopped")).toBeNull();

  expect(settle).toBeDefined();
  await act(async () =>
    settle?.({ ...admitted, state: "cancelled", revision: "2" }),
  );
  expect(screen.getByText("Stopped")).toHaveAttribute("role", "status");
  expect(screen.getByRole("button", { name: "Send with ASCII" })).toBeEnabled();
  expect(host.readFile).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ offset: "0", maxBytes: "8" }),
  );
});

it("checks one block per selection and never applies a delayed invalid sample to another file", async () => {
  const t = createTranslator(en);
  const target: Target = {
    hostId: "file-host",
    kind: "session",
    id: "session-4",
    sessionId: "session-4",
    sessionEpoch: "19",
  };
  const first = {
    reference: {
      hostId: target.hostId,
      kind: "file" as const,
      id: "first",
      revision: "1",
    },
    name: "first.txt",
    mime: "text/plain",
    length: "8",
  };
  const second = {
    ...first,
    name: "second.txt",
    reference: { ...first.reference, id: "second" },
    length: "65536",
  };
  let complete!: () => void;
  const readFile = vi
    .fn<HostContextValue["readFile"]>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () =>
            resolve({
              fileRef: first.reference,
              offset: "0",
              nextOffset: "8",
              totalBytes: "8",
              atEnd: true,
              bytesBase64: Buffer.alloc(8, 255).toString("base64"),
              fingerprint: "a".repeat(64),
            });
        }),
    )
    .mockResolvedValueOnce({
      fileRef: second.reference,
      offset: "0",
      nextOffset: "4096",
      totalBytes: second.length,
      atEnd: false,
      bytesBase64: Buffer.alloc(4096, 65).toString("base64"),
      fingerprint: "b".repeat(64),
    });
  const host = {
    pickFile: vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second),
    readFile,
    invoke: vi.fn(),
    waitForOperation: vi.fn(),
    watchActions: allowControlActions,
  };
  render(
    <AsciiTransfer
      host={host}
      t={t}
      target={target}
      disabled={false}
      operations={[]}
      operationText={operationText(t, () => "Failed")}
      readCursor={async () => "1"}
    />,
  );
  const user = userEvent.setup();
  const pick = screen.getByRole("button", { name: "Select source file" });
  const start = () => screen.getByRole("button", { name: "Send with ASCII" });
  await user.click(pick);
  expect(start()).toBeDisabled();
  await user.click(pick);
  expect(start()).toBeDisabled();
  expect(screen.getByText("Source file · 65536 B")).toBeVisible();
  await act(async () => complete());
  expect(await screen.findByText(/Only the first 4096/)).toBeVisible();
  expect(start()).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.type(
    screen.getByRole("textbox", { name: "Between lines (ms)" }),
    "1",
  );
  expect(readFile).toHaveBeenCalledTimes(2);
  expect(readFile).toHaveBeenLastCalledWith({
    fileRef: second.reference,
    offset: "0",
    maxBytes: "4096",
  });
  expect(host.invoke).not.toHaveBeenCalled();
});
