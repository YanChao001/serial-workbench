import { useEffect, useEffectEvent, useState } from "react";
import {
  validateTransferReadbackResult,
  validateTransferReadbackRetryResult,
  type Call,
  type Operation,
  type Target,
  type TransferReadbackResult,
  type TransferReadbackRetryOutcome,
} from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorCode } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import type { HostContextValue } from "@/providers/host-context";
import { formatByteSize } from "./metric-format";
import type { OperationText } from "./operation-text";
import { useToolAction } from "./transfer-capture-actions";
import { isTransferActive } from "./transfer-progress";

export const xmodemSend = "swb.builtin.file-protocol.xmodem-send";
export const xmodemReceive = "swb.builtin.file-protocol.xmodem-receive";
export const ymodemSend = "swb.builtin.file-protocol.ymodem-send";
export const ymodemReceive = "swb.builtin.file-protocol.ymodem-receive";
export const zmodemSend = "swb.builtin.file-protocol.zmodem-send";
export const zmodemReceive = "swb.builtin.file-protocol.zmodem-receive";
export const zmodemArmReceive = "swb.builtin.file-protocol.zmodem-arm-receive";
export const asciiSend = "swb.builtin.file-protocol.ascii-send";
export const kermitSend = "swb.builtin.file-protocol.kermit-send";
export const kermitReceive = "swb.builtin.file-protocol.kermit-receive";
export const verifyReadback = "swb.builtin.file-protocol.verify-readback";
export const verifyReadbackRetry =
  "swb.builtin.file-protocol.verify-readback-retry";

const actions = {
  xmodem: [xmodemSend, xmodemReceive],
  ymodem: [ymodemSend, ymodemReceive],
  zmodem: [zmodemSend, zmodemReceive, zmodemArmReceive],
  ascii: [asciiSend],
  kermit: [kermitSend, kermitReceive],
  readback: [verifyReadback, verifyReadbackRetry],
};
const protocolActions = Object.values(actions).flat();

export type FileProtocolProps = {
  t: Translate;
  host: Pick<
    HostContextValue,
    "pickFile" | "invoke" | "readFile" | "waitForOperation" | "watchActions"
  >;
  operations: readonly Operation[];
  target?: Target;
  disabled: boolean;
  revision?: string;
  operationText: OperationText;
  readCursor: (signal: AbortSignal) => Promise<string>;
  cancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
};

export function sameSession(operation: Operation, target: Target | undefined) {
  return (
    target !== undefined &&
    operation.target.hostId === target.hostId &&
    operation.target.sessionId === target.sessionId &&
    operation.target.sessionEpoch === target.sessionEpoch
  );
}

export function useFileProtocolTask(
  {
    t,
    host,
    operations,
    target,
    disabled,
    revision,
    operationText,
    readCursor,
  }: FileProtocolProps,
  kind: keyof typeof actions,
) {
  const [submitted, setSubmitted] = useState<Operation>();
  const [outcome, setOutcome] = useState<{
    id: string;
    text: string;
    readback?: TransferReadbackResult;
    retry?: TransferReadbackRetryOutcome;
  }>();
  const work = useToolAction((error) =>
    operationText.failure(nativeErrorCode(error)),
  );
  const session = operations.filter((entry) => sameSession(entry, target));
  const recent = session.filter((entry) =>
    actions[kind].includes(entry.actionId),
  );
  const projected = submitted
    ? recent.find((entry) => entry.operationId === submitted.operationId)
    : recent.at(-1);
  const operation =
    projected &&
    (!submitted || BigInt(projected.revision) >= BigInt(submitted.revision))
      ? projected
      : submitted;
  const operationId = operation?.operationId;
  const active = operation && isTransferActive(operation.state);
  const waitingForPeer =
    operation?.actionId === zmodemArmReceive &&
    (operation.state === "queued" || operation.state === "running") &&
    operation.progress === undefined;
  const busy =
    disabled ||
    work.busy ||
    active ||
    session.some(
      (entry) =>
        entry.operationId !== operationId &&
        protocolActions.includes(entry.actionId) &&
        isTransferActive(entry.state),
    );

  const observe = useEffectEvent(async (key: string, signal: AbortSignal) => {
    if (!operation || operation.operationId !== key) return;
    const current = operation;
    try {
      const settled = await host.waitForOperation(current, signal, "terminal");
      if (
        !sameSession(settled, target) ||
        settled.operationId !== key ||
        signal.aborted
      )
        return;
      setSubmitted((previous) =>
        previous && previous.operationId !== key ? previous : settled,
      );
      if (settled.state !== "succeeded") return;
      const reference =
        settled.result?.kind === "reference"
          ? settled.result.value.resultRef
          : undefined;
      if (
        reference?.kind !== "plugin_result" ||
        reference.id !== key ||
        reference.hostId !== target?.hostId
      ) {
        throw new Error("Invalid file protocol result reference");
      }
      const bytes = await readVerifiedFile(reference, host.readFile, signal);
      const value: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
      if (!isRecord(value)) throw new Error("Invalid file protocol receipt");
      const hasBytes =
        typeof value.dataBytes === "string" &&
        parseU64(value.dataBytes) !== undefined;
      const files = Array.isArray(value.files) ? value.files.length : undefined;
      const receiptSummary =
        kind === "ymodem" && files !== undefined && hasBytes
          ? t("workbench.ymodem.completed", {
              count: files,
              bytes: formatByteSize(String(value.dataBytes)),
            })
          : undefined;
      const resumed =
        kind === "zmodem" && typeof value.resumedFrom === "string"
          ? parseU64(value.resumedFrom)
          : undefined;
      let text = t("workbench.xmodem.receiptUnavailable");
      if (kind === "readback") {
        const retried = validateTransferReadbackRetryResult(value)
          ? value
          : undefined;
        const readback =
          retried?.comparison ??
          (validateTransferReadbackResult(value) ? value : undefined);
        if (!readback) throw new Error("Invalid device readback receipt");
        if (!signal.aborted) {
          setOutcome({
            id: key,
            text: t(
              readback.outcome === "matched"
                ? "workbench.readback.matched"
                : "workbench.readback.mismatch",
            ),
            readback,
            retry: retried?.retry,
          });
        }
        return;
      }
      if (kind === "ascii") {
        const bytes = hasBytes
          ? formatByteSize(String(value.dataBytes))
          : undefined;
        if (bytes && value.peerAcknowledged === false) {
          if (value.outcome === "completed") {
            text = t("workbench.ascii.completed", { bytes });
          } else if (
            value.outcome === "failed" &&
            value.errorCode === "ASCII_NON_ASCII" &&
            typeof value.sourceOffset === "string" &&
            parseU64(value.sourceOffset) !== undefined
          ) {
            text = t("workbench.ascii.invalidByte", {
              offset: value.sourceOffset,
              bytes,
            });
          }
        }
      } else if (
        kind === "kermit" &&
        hasBytes &&
        typeof value.fileId === "string"
      ) {
        const saved = t("workbench.kermit.saved", {
          bytes: formatByteSize(String(value.dataBytes)),
        });
        text =
          value.outcome === "failed" && typeof value.errorCode === "string"
            ? [operationText.failure(value.errorCode), saved].join(" ")
            : saved;
      } else if (
        kind === "kermit" &&
        hasBytes &&
        value.outcome === "completed" &&
        value.peerAcknowledged === true
      ) {
        text = t("workbench.kermit.confirmed", {
          bytes: formatByteSize(String(value.dataBytes)),
        });
      } else if (
        value.outcome === "failed" &&
        typeof value.errorCode === "string"
      ) {
        text = operationText.failure(value.errorCode);
        if (receiptSummary) text = [text, receiptSummary].join(" ");
      } else if (value.outcome === "completed" && hasBytes) {
        const bytes = formatByteSize(String(value.dataBytes));
        text =
          receiptSummary ??
          (resumed && resumed > 0n
            ? t("workbench.zmodem.resumed", { offset: String(resumed), bytes })
            : t("workbench.xmodem.completed", { bytes }));
      }
      if (!signal.aborted) setOutcome({ id: key, text });
    } catch {
      if (!signal.aborted && current.state !== "cancelled")
        setOutcome({ id: key, text: t("workbench.xmodem.receiptUnavailable") });
    }
  });
  useEffect(() => {
    if (!operationId) return;
    const controller = new AbortController();
    void observe(operationId, controller.signal);
    return () => controller.abort();
  }, [operationId]);

  function chooseFile(
    role: Parameters<HostContextValue["pickFile"]>[0],
    button: HTMLButtonElement,
    accept: (selected: SelectedFileResource) => void,
  ) {
    if (busy) return;
    const document = button.ownerDocument;
    const returnFocus = document.activeElement === button;
    void work
      .run(async (signal) => {
        const picked = await host.pickFile(role, signal);
        signal.throwIfAborted();
        if (picked) accept(picked);
      })
      .then(() => {
        if (!returnFocus) return;
        requestAnimationFrame(() => {
          if (
            button.isConnected &&
            !button.disabled &&
            document.activeElement === document.body
          )
            button.focus();
        });
      });
  }

  function start(actionId: string, params: Call["params"]) {
    if (!target || busy || !actions[kind].includes(actionId)) return;
    void work.run(async (signal) => {
      const startEventSeq =
        kind === "ascii" || kind === "readback"
          ? undefined
          : await readCursor(signal);
      signal.throwIfAborted();
      const accepted = await host.invoke(
        {
          actionId,
          target,
          expectedRevision: revision,
          executionMode: "independent",
          params:
            startEventSeq === undefined ? params : { ...params, startEventSeq },
        },
        signal,
      );
      signal.throwIfAborted();
      if (sameSession(accepted, target) && accepted.actionId === actionId)
        setSubmitted(accepted);
    });
  }

  return {
    work,
    operation,
    active,
    busy,
    readback: outcome?.id === operationId ? outcome?.readback : undefined,
    retry: outcome?.id === operationId ? outcome?.retry : undefined,
    text:
      outcome?.id === operationId && outcome
        ? outcome.text
        : waitingForPeer
          ? t("workbench.zmodem.waiting")
          : undefined,
    start,
    chooseFile,
  };
}
