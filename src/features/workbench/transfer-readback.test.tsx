import { createHash, webcrypto } from "node:crypto";
import type { ComponentProps } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  Operation,
  TransferReadbackResult,
  TransferReadbackRetryResult,
} from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import {
  kermitReceive,
  kermitSend,
  verifyReadback,
  verifyReadbackRetry,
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
  const foreign = {
    ...receiver,
    operationId: "recv-foreign",
    executionHostId: "other-host",
    acceptedAt: "2026-11-29T00:00:03.000Z",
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
  const retryAccepted = {
    ...accepted,
    operationId: "retry-1",
    actionId: verifyReadbackRetry,
  };
  const retryResultRef = { ...resultRef, id: retryAccepted.operationId };
  const retryReport: TransferReadbackRetryResult = {
    comparison: {
      ...report,
      algorithm: "crc32",
      original: { bytes: "6", digest: "12345678" },
      readback: { bytes: "6", digest: "87654321" },
    },
    retry: { kind: "acknowledged", bytes: "6" },
  };
  const bytes = Buffer.from(JSON.stringify(report));
  const retryBytes = Buffer.from(JSON.stringify(retryReport));
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(accepted)
    .mockResolvedValueOnce(retryAccepted);
  const readCursor = vi.fn().mockResolvedValue("1");
  const t = createTranslator(en);
  render(
    <TransferReadback
      t={t}
      operations={[send, receiver, earlier, stale, foreign]}
      target={target}
      disabled={false}
      retryAccess="allowed"
      revision="2"
      operationText={operationText(t, (error) => error ?? "Failed")}
      readCursor={readCursor}
      host={{
        invoke,
        pickFile: vi.fn(),
        waitForOperation: vi
          .fn()
          .mockResolvedValueOnce({
            ...accepted,
            state: "succeeded",
            result: { kind: "reference", value: { resultRef } },
          })
          .mockResolvedValueOnce({
            ...retryAccepted,
            state: "succeeded",
            result: { kind: "reference", value: { resultRef: retryResultRef } },
          }),
        readFile: vi
          .fn()
          .mockResolvedValueOnce({
            fileRef: resultRef,
            offset: "0",
            nextOffset: String(bytes.length),
            totalBytes: String(bytes.length),
            bytesBase64: bytes.toString("base64"),
            fingerprint: createHash("sha256").update(bytes).digest("hex"),
            atEnd: true,
          })
          .mockResolvedValueOnce({
            fileRef: retryResultRef,
            offset: "0",
            nextOffset: String(retryBytes.length),
            totalBytes: String(retryBytes.length),
            bytesBase64: retryBytes.toString("base64"),
            fingerprint: createHash("sha256").update(retryBytes).digest("hex"),
            atEnd: true,
          }),
        watchActions: allowControlActions,
      }}
    />,
  );
  const user = userEvent.setup();
  const start = () => screen.getByRole("button", { name: "Verify readback" });
  expect(start()).toBeDisabled();
  await user.click(screen.getByRole("combobox", { name: "Kermit send" }));
  await user.click(screen.getByRole("option", { name: "send-001" }));
  await user.click(screen.getByRole("combobox", { name: "Device readback" }));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.click(screen.getByRole("option", { name: "recv-002" }));
  expect(invoke).not.toHaveBeenCalled();
  await user.click(start());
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

  const enable = screen.getByRole("checkbox", {
    name: "Retry once on mismatch",
  });
  expect(enable).not.toBeChecked();
  await user.click(enable);
  const retry = () =>
    screen.getByRole("button", {
      name: "Verify and allow one retry",
    });
  expect(retry()).toBeDisabled();
  await user.type(
    screen.getByRole("textbox", { name: "Exact peer file name" }),
    "SOURCE.BIN",
  );
  await user.click(retry());
  expect(invoke).toHaveBeenLastCalledWith(
    {
      actionId: verifyReadbackRetry,
      target,
      expectedRevision: "2",
      executionMode: "independent",
      params: {
        comparison: {
          sendOperationId: "send-001",
          readbackOperationId: "recv-002",
          algorithm: "crc32",
        },
        overwriteName: "SOURCE.BIN",
      },
    },
    expect.any(AbortSignal),
  );
  await screen.findByText(
    "The peer acknowledged the 6 B retry. Receive a fresh device copy to verify it.",
  );
  expect(enable).not.toBeChecked();
  expect(
    screen.queryByRole("textbox", { name: "Exact peer file name" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Verify readback" })).toBeEnabled();
  expect(screen.getByText("12345678")).toBeVisible();
  expect(screen.getByText("87654321")).toBeVisible();
  expect(readCursor).not.toHaveBeenCalled();
});

it("keeps the comparison but drops overwrite consent when retry is blocked or removed", async () => {
  const t = createTranslator(en);
  const send = { ...operation("sent"), actionId: kermitSend, target };
  const copy = {
    ...operation("copy"),
    actionId: kermitReceive,
    target,
    acceptedAt: "2026-11-09T00:00:00Z",
  };
  const host = {
    invoke: vi.fn(),
    pickFile: vi.fn(),
    waitForOperation: vi.fn(),
    readFile: vi.fn(),
    watchActions: allowControlActions,
  };
  const panel = (
    retryAccess: ComponentProps<typeof TransferReadback>["retryAccess"],
  ) => (
    <TransferReadback
      t={t}
      host={host}
      operations={[send, copy]}
      target={target}
      disabled={false}
      retryAccess={retryAccess}
      writeNotice={retryAccess === "restricted" ? "Read only" : undefined}
      operationText={operationText(t, () => "Failed")}
      readCursor={async () => "1"}
    />
  );
  const view = render(panel("allowed"));
  const user = userEvent.setup();
  for (const [label, id] of [
    ["Kermit send", "sent"],
    ["Device readback", "copy"],
  ] as const) {
    await user.click(screen.getByRole("combobox", { name: label }));
    await user.click(screen.getByRole("option", { name: id }));
  }
  await user.click(screen.getByRole("checkbox"));
  await user.type(
    screen.getByRole("textbox", { name: "Exact peer file name" }),
    "SOURCE.BIN",
  );
  expect(
    screen.getByRole("button", { name: "Verify and allow one retry" }),
  ).toBeEnabled();
  view.rerender(panel("restricted"));
  const retry = screen.getByRole("checkbox");
  expect(retry).toHaveAccessibleDescription(/Read only.*verify/i);
  expect(retry).toHaveAttribute("aria-disabled", "true");
  expect(retry).not.toBeChecked();
  await user.click(retry);
  expect(retry).not.toBeChecked();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Verify readback" })).toBeEnabled();
  view.rerender(panel("allowed"));
  expect(retry).not.toBeChecked();
  expect(retry).not.toHaveAccessibleDescription();
  await user.click(retry);
  const name = screen.getByRole("textbox", { name: "Exact peer file name" });
  expect(name).toHaveValue("");
  await user.type(name, "NEXT.BIN");
  view.rerender(panel("unsupported"));
  expect(
    screen.getByRole("combobox", { name: "Digest algorithm" }),
  ).toHaveFocus();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  view.rerender(panel("allowed"));
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Verify readback" })).toBeEnabled();
  expect(
    screen.queryByRole("textbox", { name: "Exact peer file name" }),
  ).not.toBeInTheDocument();
  expect(host.invoke).not.toHaveBeenCalled();
});
