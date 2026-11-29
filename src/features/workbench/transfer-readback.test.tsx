import { createHash, webcrypto } from "node:crypto";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  Operation,
  TransferReadbackResult,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import {
  kermitReceive,
  kermitSend,
  verifyReadback,
} from "./file-protocol-actions";
import { operationText } from "./operation-text";
import { allowControlActions } from "./session-controls.test-fixtures";
import { operation } from "./test-fixtures";
import { TransferReadback } from "./transfer-readback";

beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "7",
};

it("submits two eligible operation IDs and displays each digest under its own source", async () => {
  const send = {
    ...operation("send-001"),
    actionId: kermitSend,
    target,
    settledAt: "2026-11-29T00:00:01.000Z",
  };
  const receiver = {
    ...operation("recv-002"),
    actionId: kermitReceive,
    acceptedAt: "2026-11-29T00:00:02.000Z",
    target,
  };
  const earlier = {
    ...receiver,
    operationId: "recv-old",
    acceptedAt: "2026-11-29T00:00:00.000Z",
  };
  const stale = {
    ...receiver,
    operationId: "recv-stale",
    target: { ...target, sessionEpoch: "6" },
  };
  const report: TransferReadbackResult = {
    outcome: "mismatch",
    algorithm: "sha256",
    sendOperationId: send.operationId,
    readbackOperationId: receiver.operationId,
    offset: "0",
    original: { bytes: "6", digest: "1".repeat(64) },
    readback: { bytes: "6", digest: "2".repeat(64) },
  };
  const accepted: Operation = {
    ...operation("verify-1"),
    state: "queued",
    actionId: verifyReadback,
    target,
  };
  const resultRef = {
    hostId: target.hostId,
    kind: "plugin_result",
    id: accepted.operationId,
    revision: "1",
  };
  const bytes = Buffer.from(JSON.stringify(report));
  const invoke = vi.fn().mockResolvedValue(accepted);
  const readCursor = vi.fn().mockResolvedValue("1");
  const t = createTranslator(en);
  render(
    <TransferReadback
      t={t}
      operations={[send, receiver, earlier, stale]}
      target={target}
      disabled={false}
      revision="2"
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={readCursor}
      host={{
        invoke,
        pickFile: vi.fn(),
        waitForOperation: vi.fn().mockResolvedValue({
          ...accepted,
          state: "succeeded",
          result: { kind: "reference", value: { resultRef } },
        }),
        readFile: vi.fn().mockResolvedValue({
          fileRef: resultRef,
          offset: "0",
          nextOffset: String(bytes.length),
          totalBytes: String(bytes.length),
          bytesBase64: bytes.toString("base64"),
          fingerprint: createHash("sha256").update(bytes).digest("hex"),
          atEnd: true,
        }),
        watchActions: allowControlActions,
      }}
    />,
  );
  const user = userEvent.setup();
  const start = screen.getByRole("button", { name: "Verify readback" });
  expect(start).toBeDisabled();
  await user.click(screen.getByRole("combobox", { name: "Kermit send" }));
  await user.click(screen.getByRole("option", { name: "send-001" }));
  await user.click(screen.getByRole("combobox", { name: "Device readback" }));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.click(screen.getByRole("option", { name: "recv-002" }));
  expect(invoke).not.toHaveBeenCalled();
  await user.click(start);
  expect(invoke).toHaveBeenCalledWith(
    {
      actionId: verifyReadback,
      target,
      expectedRevision: "2",
      executionMode: "independent",
      params: {
        sendOperationId: "send-001",
        readbackOperationId: "recv-002",
        algorithm: "sha256",
      },
    },
    expect.any(AbortSignal),
  );
  expect(readCursor).not.toHaveBeenCalled();
  await screen.findByText("The readback differs from the complete sent file.");
  expect(screen.getByText("Original file · 6 B")).toBeVisible();
  expect(screen.getByText("Device readback file · 6 B")).toBeVisible();
  expect(screen.getByText(report.original.digest)).toBeVisible();
  expect(screen.getByText(report.readback.digest)).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "Digest algorithm" }));
  await user.click(screen.getByRole("option", { name: "CRC-32" }));
  expect(screen.queryByText(report.original.digest)).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});
