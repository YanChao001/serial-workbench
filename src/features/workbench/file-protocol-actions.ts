import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import {
  validateTransferReadbackResult,
  validateTransferReadbackRetryResult,
  type Call,
  type Operation,
  type Target,
  type TransferReadbackResult,
  type TransferReadbackRetryOutcome,
} from "@serial-workbench/contracts";
import { restorePickerFocus } from "./file-picker-focus";
import { followTransfer } from "./transfer-operation";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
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
export type FileProtocolMode = keyof typeof actions;
const protocolModes = Object.keys(actions) as FileProtocolMode[];
const protocolActions = Object.values(actions).flat();

// 只用于打开时定位。后续进度不得把用户正在编辑的其他页签切走。
export function activeFileProtocol(
  { operations, target }: Pick<FileProtocolProps, "operations" | "target">,
  revealedOperationId?: string,
) {
  const active = operations.find(
    (entry) =>
      (!revealedOperationId || entry.operationId === revealedOperationId) &&
      isOperationActive(entry.state) &&
      matchesSessionOperation(entry, target) &&
      protocolActions.includes(entry.actionId),
  );
  return (
    active &&
    protocolModes.find((mode) => actions[mode].includes(active.actionId))
  );
}

export type FileProtocolProps = {
  t: Translate;
  host: Pick<
    HostContextValue,
    "pickFile" | "invoke" | "readFile" | "waitForOperation" | "watchActions"
  >;
  operations: readonly Operation[];
  target?: Target;
  destination?: string;
  actorId?: string;
  disabled: boolean;
  writeNotice?: string;
  revision?: string;
  operationText: OperationText;
  readCursor: (signal: AbortSignal) => Promise<string>;
  cancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
};

export function useFileProtocolTask(
  {
    t,
    host,
    operations,
    target,
    disabled,
    writeNotice,
    revision,
    operationText,
    readCursor,
  }: FileProtocolProps,
  kind: keyof typeof actions,
) {
  // 每次选取单独计数，同名替换也会撤销旧按压，控件无需保存文件凭据。
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [startedId, setStartedId] = useState<string>();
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
  const session = operations.filter((entry) =>
    matchesSessionOperation(entry, target),
  );
  const recent = session.filter((entry) =>
    actions[kind].includes(entry.actionId),
  );
  const { operation, changed } = followTransfer(
    submitted,
    recent,
    recent.at(-1),
  );
  if (operation && changed) setSubmitted(operation);
  const operationId = operation?.operationId;
  const active = operation && isOperationActive(operation.state);
  const waitingForPeer =
    operation?.actionId === zmodemArmReceive &&
    (operation.state === "queued" || operation.state === "running") &&
    operation.progress === undefined;
  const occupied = session.some(
    (entry) =>
      entry.operationId !== operationId &&
      protocolActions.includes(entry.actionId) &&
      isOperationActive(entry.state),
  );
  const blocked = disabled || !!active || occupied;
  const busy = work.busy || blocked;
  const noticeId = useId();
  const preparation = useRef<AbortSignal | null>(null);
  const [phase, setPhase] = useState<
    | "preparing"
    | "interrupted"
    | "pickerStopped"
    | { trigger: { current: HTMLButtonElement } }
  >();
  const { cancelWait } = work;
  const invalidate = useCallback(() => {
    const signal = preparation.current;
    if (!signal) return;
    preparation.current = null;
    cancelWait(signal);
    setPhase((waiting) =>
      typeof waiting === "object" ? "pickerStopped" : "interrupted",
    );
  }, [cancelWait]);
  useBeforeWorkbenchLeave(invalidate);
  // 只撤回选文件或读取流位置的准备阶段。发起后继续观察原任务，是否接纳由 Host 决定。
  useLayoutEffect(
    () => invalidate,
    [
      invalidate,
      blocked,
      revision,
      target?.hostId,
      target?.sessionId,
      target?.sessionEpoch,
    ],
  );

  function notice() {
    if (active) return;
    if (disabled) return writeNotice ?? t(`workbench.${kind}.unavailable`);
    if (occupied) return t("workbench.fileProtocol.occupied");
    if (typeof phase === "object") return t("workbench.fileProtocol.picking");
    if (phase) return t(`workbench.fileProtocol.${phase}`);
  }

  const observe = useEffectEvent(async (key: string, signal: AbortSignal) => {
    if (!operation || operation.operationId !== key) return;
    const current = operation;
    try {
      const settled = await host.waitForOperation(current, signal, "terminal");
      if (
        !matchesSessionOperation(settled, target) ||
        !matchesOperationUpdate(settled, current) ||
        isOperationActive(settled.state)
      )
        throw new Error("Invalid file protocol operation");
      if (signal.aborted) return;
      setSubmitted((previous) =>
        previous && !matchesOperationUpdate(settled, previous)
          ? previous
          : settled,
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
    void work.run(async (signal) => {
      preparation.current = signal;
      setPhase({ trigger: { current: button } });
      try {
        const picked = await host.pickFile(role, signal);
        signal.throwIfAborted();
        if (picked) {
          setSelectionVersion((version) => version + 1);
          accept(picked);
        }
      } finally {
        if (preparation.current === signal) {
          preparation.current = null;
          setPhase(undefined);
          if (returnFocus) restorePickerFocus(button);
        }
      }
    });
  }

  function start(actionId: string, params: Call["params"]) {
    if (!target || busy || !actions[kind].includes(actionId)) return;
    void work.run(async (signal) => {
      let startEventSeq: string | undefined;
      if (kind !== "ascii" && kind !== "readback") {
        preparation.current = signal;
        setPhase("preparing");
        try {
          startEventSeq = await readCursor(signal);
          signal.throwIfAborted();
        } finally {
          if (preparation.current === signal) {
            preparation.current = null;
            setPhase(undefined);
          }
        }
      } else setPhase(undefined);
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
      if (
        matchesSessionOperation(accepted, target) &&
        accepted.actionId === actionId
      ) {
        setStartedId(accepted.operationId);
        setSubmitted(accepted);
      }
    });
  }

  // 插件执行成功仍可能返回超时或校验失败，等读完文件再展示协议结果。
  const pendingText =
    operation?.state === "succeeded"
      ? t("workbench.xmodem.readingReceipt")
      : waitingForPeer
        ? t("workbench.zmodem.waiting")
        : undefined;
  const hint = notice();
  return {
    work,
    selectionVersion,
    notice: hint,
    noticeId: hint ? noticeId : undefined,
    picker:
      typeof phase === "object"
        ? { trigger: phase.trigger, stop: invalidate }
        : undefined,
    operation,
    active,
    fromForm: !!operationId && operationId === startedId,
    busy,
    readback: outcome?.id === operationId ? outcome?.readback : undefined,
    retry: outcome?.id === operationId ? outcome?.retry : undefined,
    text: outcome?.id === operationId && outcome ? outcome.text : pendingText,
    start,
    chooseFile,
  };
}
