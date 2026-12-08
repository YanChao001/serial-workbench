import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import type { SelectedFileResource } from "@/lib/tauri";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import type { HostContextValue } from "@/providers/host-context";
import { operationText } from "./operation-text";
import { operation } from "./test-fixtures";
import { xmodemReceive, xmodemSend } from "./file-protocol-actions";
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
    watchActions: vi.fn<HostContextValue["watchActions"]>(() => () => {}),
  };
  const readCursor = vi
    .fn<(signal: AbortSignal) => Promise<string>>()
    .mockResolvedValue("741");
  const user = userEvent.setup();
  render(
    <XmodemTransfer
      t={t}
      host={host}
      target={target}
      operations={[]}
      disabled={false}
      revision="21"
      readCursor={readCursor}
      operationText={operationText(t, (code) => code ?? "Failed")}
    />,
  );
  return { user, file, host, readCursor };
}

it("only starts a selected source after explicit confirmation and reads a fresh cursor", async () => {
  const { user, file, host, readCursor } = fixture(xmodemSend);
  const start = screen.getByRole("button", { name: "Send with XMODEM" });
  expect(start).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Select source file" }));
  expect(host.pickFile).toHaveBeenCalledWith("source", expect.any(AbortSignal));
  expect(screen.getByRole("textbox", { name: "Source file" })).toHaveValue(
    file.name,
  );
  expect(readCursor).not.toHaveBeenCalled();
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start);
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

it("chooses a receive destination and sends only a valid explicit length", async () => {
  const { user, file, host } = fixture(xmodemReceive);
  await user.click(screen.getByRole("radio", { name: "Receive" }));
  const numeric = screen.getByRole("textbox", {
    name: "Expected bytes (optional)",
  });
  const start = screen.getByRole("button", { name: "Receive with XMODEM" });
  await user.click(
    screen.getByRole("button", { name: "Choose save location" }),
  );
  expect(host.pickFile).toHaveBeenCalledWith(
    "protocolTarget",
    expect.any(AbortSignal),
  );
  await user.type(numeric, "70000000");
  expect(start).toBeDisabled();
  expect(numeric).toHaveAttribute("aria-invalid", "true");
  await user.clear(numeric);
  await user.type(numeric, "44");
  expect(host.invoke).not.toHaveBeenCalled();
  await user.click(start);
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
