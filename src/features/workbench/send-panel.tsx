import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Code2,
  Eraser,
  FileUp,
  Send,
  LoaderCircle,
  Save,
  Settings2,
  ReceiptText,
  Repeat2,
} from "lucide-react";
import type {
  LineEnding,
  Operation,
  SessionSnapshot,
  Target,
  TerminalSettings,
  TerminalMode,
  TextEncoding,
  TxSourceText,
} from "@serial-workbench/contracts";
import {
  ContractValidationError,
  TX_MAX_BYTES,
} from "@serial-workbench/contracts";
import {
  encodeSend,
  formatHex,
  HexInputError,
  parseHex,
} from "@serial-workbench/host-client";
import {
  guardControlActivation,
  preventEditorEnter,
} from "@/commands/guard-action-enter";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { useComposerLayout } from "./use-composer-layout";
import {
  operationFailureEventKey,
  operationFailureKey,
  WorkbenchNotice,
} from "./workbench-notice";
import { matchesOperationUpdate } from "@/lib/host-target";
import { isMacOS } from "@/lib/platform";
import { isOperationActive } from "@/lib/operation-state";
import { nativeErrorCode } from "@/lib/native-error";
import { formatByteSize } from "./metric-format";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { DraftReview } from "./draft-review";
import type { FrameDraftGuard } from "./frame-draft";
import type { DraftEnding, DraftOwner, DraftStore } from "./draft-store";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  formatShortcut,
  isImeKey,
  matchesShortcut,
  SEND_EDITOR_SHORTCUT,
} from "@/commands/shortcuts";
import type { WorkbenchLabels } from "./labels";
import {
  terminalTypographyStyle,
  workbenchStatus,
} from "./stream-presentation";
import { TxReceiptFacts } from "./tx-receipt-facts";
import { confirmedSessionWrite } from "./send-history-model";
import { useHoldSend } from "./use-hold-send";
import { createViewSend, type ViewSend } from "./view-send";
import {
  appendSendChecksum,
  DEFAULT_SEND_CHECKSUM,
  type SendChecksum,
} from "./send-checksum";
import { pasteSeparatedLines } from "./single-line-paste";
import { SendChecksumSettings } from "./send-checksum-settings";
import {
  SendPreprocessSettings,
  preprocessStatus,
  useSendPreprocess,
} from "./send-preprocess-settings";
import type { SendPreprocessQuery } from "./send-preprocess";
import { convertSendDraft } from "./send-draft-conversion";
import { expandSendEscapes, SendEscapeError } from "./send-escapes";
import { MixedSendInput } from "./mixed-send-input";
import { SendDraftEditor } from "./send-draft-editor";
import { TextEncodingSelect } from "./text-encoding-select";
import {
  createTextSendPreview,
  encodeTextSend,
  encodeText,
  TextEncodingError,
  type TextSendPreview,
} from "@/lib/text-encoding";
import { useTextEncoding } from "@/hooks/use-text-encoding";
import { bytesToBase64 } from "@/lib/base64";
import { canWriteSession, sessionWriteConflict } from "./session-write";
import type {
  HostContextValue,
  SendSourceMetadata,
  SendTurnaround,
} from "@/providers/host-context";
import { paneShortcut } from "@/commands/view-navigation";
import {
  CommandsContext,
  dispatchCommandShortcut,
} from "@/providers/commands-context";
import {
  characterRemapTransform,
  remapCharacters,
  type CharacterRemapRules,
} from "./character-remap";
const NO_LINE_ENDING: LineEnding = { kind: "none" };

// 按下到点击之间的失焦会结束组字并重新启用按钮。保留指针命中，阻止本次按下转移焦点。
const keepComposition = {
  style: { pointerEvents: "auto" },
  onPointerDownCapture(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    // 即使松手前选词完成，释放也应归属外层，不能在重新启用的按钮上合成点击。
    event.currentTarget.parentElement?.setPointerCapture(event.pointerId);
  },
} as const;
type SendPreview = {
  prepared?: TextSendPreview;
  ending?: Uint8Array;
  invalid: boolean;
  reason?:
    "lineBreak" | "unrepresentable" | "loading" | "hex" | "limit" | "checksum";
  checksumHex?: string;
  checksumLength?: number;
  source?: TxSourceText;
  hexIssue?: { field: "draft" | "ending"; start: number; end: number };
};

function bytePreview(bytes: Uint8Array): TextSendPreview {
  return Object.freeze({
    byteLength: bytes.length,
    readBytes: () => bytes.slice(),
  });
}

export type SendPanelProps = {
  /** 只约束发送能力；本地草稿仍可编辑。 */
  readOnly?: boolean;
  /** 本地草稿尚未恢复时锁定编辑及变换，不影响离线草稿的正常编辑能力。 */
  draftReadOnly?: boolean;
  onFrameDraftGuard?: (guard: FrameDraftGuard | undefined) => void;
  draftCaption?: string;
  accessStatus?: string;
  draftActions?: ReactNode;
  command?: ReturnType<DraftStore["getCommand"]>;
  manualEnding?: DraftEnding;
  onManualEndingChange?: (ending: DraftEnding) => void;
  onClearCommandEnding?: () => void;
  onClearDraft?: () => void;
  onSaveDrafts?: () => void;
  draftsDirty?: boolean;
  draftSaveIssue?: string;
  draftReview?: DraftOwner;
  mode?: TerminalMode;
  /** 与同一事件中的 onDraftChange 一并提交转换后的模式与正文。 */
  onSendModeChange?: (mode: TerminalMode) => void;
  encoding?: TextEncoding;
  onEncodingChange?: (encoding: TextEncoding) => void;
  terminalSettings?: TerminalSettings;
  presentationLabels?: {
    customLineEnding: string;
    customLineEndingHex: string;
  };
  initialMode?: "text" | "hex";
  session?: SessionSnapshot;
  draft: string;
  draftOwnerKey?: string;
  onDraftChange: (value: string) => void;
  labels: WorkbenchLabels;
  onSend: (
    bytes: Uint8Array,
    signal?: AbortSignal,
    source?: SendSourceMetadata,
    expectedRevision?: string,
    rs485?: SendTurnaround,
  ) => Promise<Operation>;
  turnaround?: { enabled: boolean; issue?: string; params?: SendTurnaround };
  viewSend?: ViewSend;
  waitForSend?: HostContextValue["waitForOperation"];
  holdSend?: {
    scope: string;
    target: Target;
  };
  globalSendPreview?: TextSendPreview;
  preprocessDraftOwners?: readonly string[];
  preprocessScope?: string;
  preprocessQuery?: SendPreprocessQuery;
  sendRemap?: CharacterRemapRules;
  onClearSendRemap?: () => void;
  /** 最终发送字节的不可变快照，非法输入和卸载时为 null。 */
  onPreviewChange?: (preview: TextSendPreview | null) => void;
  permissionAllowed?: boolean;
  closing?: boolean;
  onSendFile?: () => void;
  onOpenTransfer?: () => void;
  transferLabel?: string;
  fileBusy?: boolean;
  operations?: readonly Operation[];
  formatError?: (error: { code?: string }) => string;
  deviceName?: string;
  disconnectedReason?: string;
};
function SendMappingNotice({ clear }: { clear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="workbench-compose-mapping">
      <span role="status">{t("characterRemap.sendApplied")}</span>
      <Button type="button" variant="ghost" size="sm" onClick={clear}>
        {t("characterRemap.sendClear")}
      </Button>
    </div>
  );
}

function DraftEndingNotice({
  fromFrame,
  ending,
  inherited,
  disabled,
  onRestore,
}: {
  fromFrame?: boolean;
  ending: LineEnding;
  inherited: Pick<LineEnding, "kind">;
  disabled?: boolean;
  onRestore: () => void;
}) {
  const { t } = useI18n();
  function label(value: Pick<LineEnding, "kind">) {
    if (value.kind === "none") return t("commandLibrary.noEnding");
    if (value.kind === "custom") return t("commandLibrary.customEnding");
    return value.kind.toUpperCase();
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1 pb-1 text-xs">
      <span role="status">
        {fromFrame
          ? t("workbench.frameTemplate.noEnding")
          : t("commandLibrary.activeEnding", { ending: label(ending) })}
      </span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-xs"
        disabled={disabled}
        onClick={onRestore}
      >
        {t("commandLibrary.restoreEnding", { ending: label(inherited) })}
      </Button>
    </div>
  );
}

export function SendPanel({
  readOnly = false,
  draftReadOnly = false,
  onFrameDraftGuard,
  draftCaption,
  accessStatus,
  draftActions,
  command,
  manualEnding: controlledEnding,
  onManualEndingChange,
  onClearCommandEnding,
  onClearDraft,
  onSaveDrafts,
  draftsDirty = false,
  draftSaveIssue,
  draftReview,
  session,
  draft,
  draftOwnerKey,
  onDraftChange,
  labels,
  onSend,
  turnaround,
  viewSend,
  waitForSend,
  holdSend,
  globalSendPreview,
  preprocessDraftOwners,
  preprocessScope,
  preprocessQuery,
  sendRemap,
  onClearSendRemap,
  onPreviewChange,
  permissionAllowed,
  closing = false,
  onSendFile,
  onOpenTransfer,
  transferLabel,
  fileBusy = false,
  operations = [],
  formatError,
  deviceName,
  disconnectedReason,
  initialMode = "text",
  mode: controlledMode,
  onSendModeChange,
  encoding: controlledEncoding,
  onEncodingChange,
  terminalSettings,
  presentationLabels,
}: SendPanelProps) {
  const composer = useComposerLayout();
  const draftInput = useRef<HTMLTextAreaElement>(null);
  const [composing, setComposing] = useState(false);

  const currentDraft = useRef(draft);
  currentDraft.current = draft;
  const id = useId();
  const [openedReceipt, setOpenedReceipt] = useState<{
    tracker: ViewSend;
    id: string;
  }>();
  const [conversionError, setConversionError] = useState<
    "INVALID_HEX" | "INVALID_UTF8" | "INVALID_ENCODING" | "UNREPRESENTABLE"
  >();
  const [escapeError, setEscapeError] = useState<SendEscapeError>();
  const [localMode, setMode] = useState<TerminalMode | null>(null);
  const mode =
    controlledMode ?? localMode ?? terminalSettings?.sendMode ?? initialMode;
  const [localEncoding, setEncoding] = useState<TextEncoding>();
  const encoding =
    controlledEncoding ??
    localEncoding ??
    terminalSettings?.sendEncoding ??
    "utf-8";
  const encodingStatus = useTextEncoding(encoding);
  const [localEnding, setLocalEnding] = useState<DraftEnding>();
  const manualEnding = onManualEndingChange ? controlledEnding : localEnding;
  const setEnding = onManualEndingChange ?? setLocalEnding;
  const inheritedEnding =
    manualEnding ?? terminalSettings?.lineEnding ?? NO_LINE_ENDING;
  const commandEnding = command?.lineEnding;
  const ending = commandEnding ?? inheritedEnding;
  const storedEnding = commandEnding ?? terminalSettings?.lineEnding;
  const suffixHex =
    ending.kind !== "custom"
      ? ""
      : !commandEnding && manualEnding?.customHex !== undefined
        ? manualEnding.customHex
        : storedEnding?.kind === "custom"
          ? formatHex(encodeSend("", "text", storedEnding))
          : "";
  const commandApplication = command?.application;
  useEffect(() => {
    if (commandApplication === undefined) return;
    setConversionError(undefined);
    setEscapeError(undefined);
  }, [commandApplication]);
  const sessionScope = session
    ? JSON.stringify([session.sessionId, session.sessionEpoch])
    : null;
  // 行输入只改变本编辑器的提交手势，不持久化到收发共用的 TerminalMode。
  const checksumOwner = JSON.stringify([draftOwnerKey, sessionScope]);
  const [interruption, setInterruption] = useState<{
    owner: string;
    attempt: number;
  }>();
  if (interruption && interruption.owner !== checksumOwner)
    setInterruption(undefined);
  const [lineScope, setLineScope] = useState<{
    owner: string;
    application: symbol | undefined;
  }>();
  const lineInput =
    mode === "text" &&
    lineScope?.owner === checksumOwner &&
    lineScope.application === commandApplication;
  if (lineScope && !lineInput) setLineScope(undefined);
  const [checksumState, setChecksumState] = useState({
    owner: checksumOwner,
    value: DEFAULT_SEND_CHECKSUM,
  });
  const checksum =
    checksumState.owner === checksumOwner
      ? checksumState.value
      : DEFAULT_SEND_CHECKSUM;
  const [checksumOpen, setChecksumOpen] = useState(false);
  if (checksumState.owner !== checksumOwner) {
    setChecksumOpen(false);
    setChecksumState({ owner: checksumOwner, value: DEFAULT_SEND_CHECKSUM });
  }
  const tracker = useMemo(
    () => viewSend ?? createViewSend(sessionScope),
    [viewSend, sessionScope],
  );
  const currentSend = useSyncExternalStore(tracker.subscribe, tracker.snapshot);
  const receipt = currentSend.receipt;
  const receiptId = receipt?.operationId;
  const receiptOpen =
    openedReceipt?.tracker === tracker && openedReceipt.id === receiptId;
  if (openedReceipt && !receiptOpen) setOpenedReceipt(undefined);
  const { receiptDevice, previousReceipt } = currentSend;
  useLayoutEffect(() => {
    if (!receiptId) return;
    const shared = operations.find(
      (operation) => operation.operationId === receiptId,
    );
    if (shared) tracker.observe(shared);
  }, [operations, receiptId, tracker]);
  const busy =
    !!currentSend.pending ||
    (!waitForSend && !!receipt && isOperationActive(receipt.state));
  const txReceipt =
    receipt?.result?.kind === "tx" ? receipt.result.value : undefined;
  // 上一笔未拿到终态时，不能把最后读到的排队状态当作当前进度。
  const confirmationLost =
    receipt &&
    isOperationActive(receipt.state) &&
    (currentSend.waitFailed || previousReceipt);
  const receiptStatus = confirmationLost
    ? labels.unknown
    : receipt &&
      workbenchStatus(
        receipt.state === "succeeded" &&
          txReceipt &&
          txReceipt.outcome !== "accepted"
          ? txReceipt.outcome
          : receipt.state,
        labels,
      );
  const error = currentSend.error;
  const receiptCode = receipt?.error?.code ?? txReceipt?.backendError?.code;
  const errorCode = error !== undefined ? currentSend.errorCode : receiptCode;
  const outcome =
    txReceipt?.outcome ??
    (receipt?.state === "failed"
      ? "rejected"
      : receipt?.state === "unknown"
        ? "unknown"
        : undefined);
  const controlUnknown =
    receipt?.state === "unknown" && receiptCode === "CONTROL_UNKNOWN";
  const partialOrUnknown = outcome === "partial" || outcome === "unknown";
  const receiptReason = receiptCode
    ? formatError?.({ code: receiptCode })
    : undefined;
  const controlWarning = controlUnknown
    ? (receiptReason ?? labels.controlUnknown)
    : undefined;
  const showResendHint =
    !controlUnknown && (confirmationLost || outcome === "unknown");
  const receiptFault =
    !busy &&
    receipt &&
    !isOperationActive(receipt.state) &&
    outcome &&
    (controlUnknown || partialOrUnknown || outcome === "rejected")
      ? (controlWarning ??
        (txReceipt && partialOrUnknown ? undefined : receiptReason) ??
        `${labels.send}: ${workbenchStatus(outcome, labels)}`)
      : undefined;
  const noticeMessage = error ?? receiptFault;
  const noticeEventKey = error
    ? currentSend.errorEventKey
    : receiptFault && receipt
      ? operationFailureKey(receipt)
      : undefined;
  const preparing = useRef<AbortController | null>(null);
  useEffect(() => {
    setConversionError(undefined);
    setEscapeError(undefined);
  }, [tracker]);
  useLayoutEffect(() => {
    return () => {
      // 切走时撤销尚未提交的变换。已交给 Host 的请求继续由原视图跟踪。
      if (!viewSend || preparing.current) tracker.stopWaiting();
      preparing.current = null;
    };
  }, [tracker, viewSend]);
  const endingKind = ending.kind;
  const basePreview = useMemo<SendPreview>(() => {
    if (lineInput) {
      if (!draft) return { invalid: false };
      if (/[\r\n]/.test(draft)) return { invalid: true, reason: "lineBreak" };
    }
    let field: "draft" | "ending" = "ending";
    try {
      if (mode !== "hex" && encodingStatus !== "ready")
        return { invalid: true, reason: "loading" };
      const suffix: LineEnding =
        endingKind === "custom"
          ? {
              kind: "custom",
              bytesBase64: bytesToBase64(parseHex(suffixHex)),
            }
          : { kind: endingKind };
      field = "draft";
      let text = draft;
      let source: TxSourceText | undefined;
      if (mode === "text" && sendRemap) {
        if (draft.length > TX_MAX_BYTES)
          return { invalid: true, reason: "limit" };
        const original = encodeText(draft, "utf-8");
        if (original.length > TX_MAX_BYTES)
          return { invalid: true, reason: "limit" };
        const mapped = remapCharacters(draft, sendRemap, TX_MAX_BYTES);
        if (!mapped.ok) return { invalid: true, reason: "limit" };
        text = mapped.text;
        if (lineInput && !text) return { invalid: false };
        if (lineInput && /[\r\n]/.test(text))
          return { invalid: true, reason: "lineBreak" };
        source = {
          utf8Base64: bytesToBase64(original),
          encoding,
          mapping: { ...sendRemap, replacements: [...sendRemap.replacements] },
        };
      }
      return {
        prepared: createTextSendPreview(text, mode, suffix, encoding),
        ending: encodeTextSend("", mode, suffix, encoding),
        source,
        invalid: false,
      };
    } catch (error) {
      return {
        invalid: true,
        reason: error instanceof TextEncodingError ? error.code : "hex",
        hexIssue:
          error instanceof HexInputError
            ? { field, start: error.start, end: error.end }
            : undefined,
      };
    }
  }, [
    draft,
    mode,
    lineInput,
    endingKind,
    suffixHex,
    encoding,
    encodingStatus,
    sendRemap,
  ]);
  const preprocessInput = useMemo(() => {
    const { prepared, ending } = basePreview;
    return prepared && ending ? { prepared, ending } : undefined;
  }, [basePreview]);
  const preprocessOwner = draftOwnerKey ?? "";
  const preprocessTarget = JSON.stringify([preprocessScope, sessionScope]);
  const preprocessDisabled =
    draftReadOnly || preprocessDraftOwners?.includes(preprocessOwner) === false;
  const preprocess = useSendPreprocess(
    preprocessOwner,
    preprocessTarget,
    session?.revision,
    preprocessInput,
    preprocessQuery,
    preprocessDraftOwners,
  );
  const processed =
    preprocess.current?.status === "ready"
      ? preprocess.current.bytes
      : undefined;
  const waitingForPreprocess = preprocess.enabled && !processed;
  // 预处理和附加校验属于编辑器，加载完整帧时不替用户切换设置。
  const frameGuard = busy
    ? "busy"
    : preprocess.enabled
      ? "preprocess"
      : checksum.algorithm !== "none"
        ? "checksum"
        : "ready";
  useLayoutEffect(() => {
    onFrameDraftGuard?.(frameGuard);
    return () => onFrameDraftGuard?.(undefined);
  }, [onFrameDraftGuard, frameGuard]);
  const preview = useMemo<SendPreview>(() => {
    const ending = basePreview.ending;
    let prepared = basePreview.prepared;
    if (basePreview.invalid || !prepared || !ending) return basePreview;
    if (waitingForPreprocess) return { invalid: false };
    if (processed) {
      const bytes = new Uint8Array(processed.length + ending.length);
      bytes.set(processed);
      bytes.set(ending, processed.length);
      prepared = bytePreview(bytes);
    }
    let checksumHex: string | undefined;
    let checksumLength: number | undefined;
    if (checksum.algorithm !== "none") {
      const bytes = prepared.readBytes();
      checksumLength =
        bytes.length - (checksum.includeEnding ? 0 : ending.length);
      const checked = appendSendChecksum(bytes, bytes.length - ending.length, {
        ...checksum,
        algorithm: checksum.algorithm,
      });
      if (!checked)
        return { invalid: true, reason: "checksum", checksumLength };
      checksumHex = formatHex(checked.checksum);
      prepared = bytePreview(checked.bytes);
    }
    return {
      ...basePreview,
      prepared,
      checksumHex,
      checksumLength,
      invalid: prepared.byteLength > TX_MAX_BYTES,
      reason: prepared.byteLength > TX_MAX_BYTES ? "limit" : undefined,
    };
  }, [basePreview, waitingForPreprocess, processed, checksum]);
  const finalPreprocessed =
    preprocess.enabled && !preview.invalid ? preview.prepared : undefined;
  const hexIssue = preview.hexIssue;
  const endingStart = hexIssue?.field === "ending" ? hexIssue.start : undefined;
  const endingEnd = hexIssue?.field === "ending" ? hexIssue.end : undefined;
  const hexPosition = hexIssue
    ? Array.from(
        (hexIssue.field === "draft" ? draft : suffixHex).slice(
          0,
          hexIssue.start,
        ),
      ).length + 1
    : undefined;
  const previewError =
    preview.reason === "lineBreak"
      ? labels.lineBreak
      : preview.reason === "limit"
        ? labels.sendLimit.replace(
            "{limit}",
            formatByteSize(String(TX_MAX_BYTES)),
          )
        : preview.reason === "checksum"
          ? labels.checksumInvalidRange
          : preview.reason === "loading"
            ? encodingStatus === "error"
              ? labels.encodingLoadFailed
              : labels.encodingLoading
            : preview.reason === "unrepresentable"
              ? labels.unrepresentableEncoding
              : hexPosition === undefined
                ? labels.invalidHex
                : (hexIssue?.field === "ending"
                    ? labels.invalidHexEndingAt
                    : labels.invalidHexDraftAt
                  ).replace("{position}", String(hexPosition));
  const escapeMessage =
    escapeError?.kind === "limit"
      ? labels.escapedDraftTooLong
      : labels.invalidSendEscape;
  const conversionMessage =
    conversionError === "INVALID_HEX"
      ? labels.invalidHex
      : conversionError === "UNREPRESENTABLE"
        ? labels.unrepresentableEncoding
        : conversionError === "INVALID_ENCODING"
          ? labels.invalidEncoding
          : labels.invalidUtf8;
  const previewCallback = useRef(onPreviewChange);
  useEffect(() => {
    previewCallback.current = onPreviewChange;
  }, [onPreviewChange]);
  useEffect(() => {
    previewCallback.current?.(
      preview.invalid ? null : (preview.prepared ?? null),
    );
  }, [preview]);
  useEffect(() => () => previewCallback.current?.(null), []);
  const sessionBlocked =
    draftReadOnly ||
    readOnly ||
    closing ||
    !session ||
    !canWriteSession(session);
  const rs485 = turnaround?.params;
  const disabled =
    sessionBlocked ||
    permissionAllowed === false ||
    !!(turnaround?.enabled && (turnaround.issue || !rs485));
  // 映射摘要在接纳前异步计算。门控失效后再恢复，仍须用户重新发起。
  const admissionVersion = useRef(0);
  useLayoutEffect(() => {
    admissionVersion.current++;
  }, [sessionScope, session?.revision, disabled, lineInput, rs485]);
  const conflict = session && sessionWriteConflict(session);
  const disabledReason = closing
    ? labels.closing
    : draftReadOnly
      ? labels.unavailable
      : readOnly
        ? (accessStatus ?? labels.readOnly)
        : !session || session.state !== "open"
          ? (disconnectedReason ?? labels.disconnected)
          : session.readOnly
            ? labels.readOnly
            : session.txGate !== "ready"
              ? workbenchStatus(session.txGate, labels)
              : conflict
                ? labels[conflict]
                : permissionAllowed === false &&
                    (preview.prepared?.byteLength ?? 0) > 0
                  ? labels.sendNotAllowed
                  : undefined;
  const sendHint =
    disabledReason ??
    turnaround?.issue ??
    (preview.invalid
      ? previewError
      : waitingForPreprocess
        ? preprocessStatus(preprocess, labels.preprocess)
        : busy
          ? labels.sending
          : !preview.prepared?.byteLength
            ? labels.emptyDraft
            : lineInput
              ? labels.lineHint
              : `${formatShortcut(SEND_EDITOR_SHORTCUT)} ${labels.send}`);
  async function send(scopeSignal?: AbortSignal) {
    const prepared = preview.prepared;
    if (
      composing ||
      disabled ||
      preview.invalid ||
      busy ||
      tracker.snapshot().pending ||
      !prepared?.byteLength ||
      scopeSignal?.aborted
    )
      return;
    const controller = new AbortController();
    const version = admissionVersion.current;
    setInterruption(undefined);
    preparing.current = controller;
    tracker.update({
      pending: controller,
      receipt: tracker.snapshot().receipt,
      previousReceipt: true,
    });
    const isCurrent = () =>
      !controller.signal.aborted && tracker.snapshot().pending === controller;
    let admitted: Operation | undefined;
    try {
      const sourceText = preview.source;
      const bytes = prepared.readBytes();
      const transforms = sourceText
        ? [await characterRemapTransform(sourceText.mapping)]
        : undefined;
      if (!isCurrent()) return;
      if (scopeSignal?.aborted || version !== admissionVersion.current) {
        tracker.stopWaiting();
        return;
      }
      const source =
        sourceText && transforms ? { sourceText, transforms } : undefined;
      preparing.current = null;
      admitted = rs485
        ? await onSend(
            bytes,
            controller.signal,
            source,
            session?.revision,
            rs485,
          )
        : scopeSignal || preprocess.enabled
          ? await onSend(bytes, controller.signal, source, session?.revision)
          : source
            ? await onSend(bytes, controller.signal, source)
            : await onSend(bytes, controller.signal);
      if (!isCurrent()) return;
      if (waitForSend && isOperationActive(admitted.state)) {
        tracker.update({
          pending: controller,
          receipt: admitted,
          receiptDevice: deviceName,
        });
        // 停止连发手势不影响已接纳写入的回执等待。
        const settled = await waitForSend(
          admitted,
          controller.signal,
          "terminal",
        );
        if (!isCurrent()) return;
        const latest = tracker.snapshot().receipt;
        if (
          !latest ||
          !matchesOperationUpdate(settled, latest) ||
          isOperationActive(settled.state)
        )
          throw new ContractValidationError();
        admitted = settled;
      }
      tracker.update({ receipt: admitted, receiptDevice: deviceName });
      return admitted;
    } catch (reason) {
      const code = nativeErrorCode(reason);
      if (!isCurrent()) return;
      const latest = tracker.snapshot().receipt;
      if (admitted && latest && !isOperationActive(latest.state)) {
        tracker.update({ receipt: latest });
        return;
      }
      tracker.update({
        receipt: latest,
        previousReceipt: !admitted,
        waitFailed: !!admitted,
        error: admitted
          ? labels.sendWaitFailed
          : (formatError?.({ code }) ?? `${labels.send}: ${labels.failed}`),
        errorCode: code,
        errorEventKey: operationFailureEventKey(reason),
      });
    } finally {
      if (preparing.current === controller) preparing.current = null;
    }
  }
  const sendDisabled =
    composing || disabled || preview.invalid || !preview.prepared?.byteLength;
  const sendScope =
    !sendDisabled && holdSend
      ? JSON.stringify([
          holdSend.scope,
          sessionScope,
          session?.revision,
          session?.configurationRevision,
          checksumOwner,
          rs485,
        ])
      : undefined;
  const canHold = !!sendScope && !turnaround?.enabled;
  const hold = useHoldSend(
    sendScope,
    preview.prepared,
    !busy,
    () => void send(),
    canHold
      ? async (signal) => {
          if (!holdSend || !preview.prepared) return false;
          const settled = await send(signal);
          if (!settled || signal.aborted) return false;
          const bytes = preview.prepared.readBytes();
          return !!confirmedSessionWrite(
            settled,
            { bytes, bytesBase64: bytesToBase64(bytes) },
            holdSend.target,
          );
        }
      : undefined,
    (button) => {
      setInterruption((previous) => ({
        owner: checksumOwner,
        attempt: (previous?.attempt ?? 0) + 1,
      }));
      const doc = button.ownerDocument;
      if (doc.activeElement === button || doc.activeElement === doc.body)
        draftInput.current?.focus({ preventScroll: true });
    },
  );
  function sendOnce() {
    if (!hold.isHolding()) void send();
  }
  const commands = useContext(CommandsContext);
  const registerGlobalTarget = commands?.globalSend?.registerTarget;
  const draftShortcut = paneShortcut(commands?.commands, "send");
  // 预检查按草稿防抖，授权快照只能启用对应的最终字节。
  const globalDraft =
    globalSendPreview === preview.prepared ? globalSendPreview : undefined;
  const globalSend = useRef<(signal: AbortSignal) => void>(undefined);
  useLayoutEffect(() => {
    globalSend.current = (signal) => {
      if (!hold.isHolding()) void send(signal);
    };
  });
  useLayoutEffect(() => {
    if (!canHold || !globalDraft) return;
    return registerGlobalTarget?.((signal) => globalSend.current?.(signal));
  }, [canHold, globalDraft, registerGlobalTarget, sendScope]);
  const sendButtonHint = composing
    ? labels.finishComposition
    : hold.holding
      ? labels.holdingSend
      : canHold && !busy
        ? `${sendHint} · ${labels.holdSendHint}`
        : sendHint;

  const lineReady =
    lineInput && !sendDisabled && !busy && !hold.holding && !accessStatus;
  const sessionOpen = session?.state === "open";
  const emptyDraft = draft.length === 0;
  const invalidChecksum = preview.reason === "checksum";
  // 弹层关闭时，逐键变化的发送快照不参与工具栏缓存。
  const visiblePreview =
    checksumOpen && !preview.invalid ? preview.prepared : undefined;
  const visibleChecksumLength = checksumOpen
    ? preview.checksumLength
    : undefined;
  const preprocessIssue =
    preprocess.enabled && preview.invalid ? previewError : undefined;
  const endingIssue = endingStart !== undefined ? previewError : undefined;
  const toolbar = useMemo(
    () => (
      <div
        className="workbench-toolbar workbench-compose-toolbar"
        onKeyDownCapture={(event) => {
          // 只保护工具栏内的操作。浮层、草稿换行和按住发送各自处理按键。
          if (
            event.target instanceof Node &&
            event.currentTarget.contains(event.target)
          )
            guardControlActivation(event);
        }}
        data-surface="transparent"
      >
        <h2 className="sr-only">{labels.send}</h2>
        <ToggleGroup
          disabled={draftReadOnly}
          type="single"
          value={lineInput ? "line" : mode}
          aria-label={labels.sendMode}
          onValueChange={(selection) => {
            if (
              selection !== "text" &&
              selection !== "hex" &&
              selection !== "line"
            )
              return;
            const value = selection === "line" ? "text" : selection;
            const nextLine =
              selection === "line"
                ? { owner: checksumOwner, application: commandApplication }
                : undefined;
            if (value === mode) {
              setLineScope(nextLine);
              setConversionError(undefined);
              return;
            }
            const converted = convertSendDraft(
              currentDraft.current,
              mode,
              value,
              encoding,
            );
            if (!converted.ok) {
              setConversionError(converted.code);
              return;
            }
            setConversionError(undefined);
            setEscapeError(undefined);
            setLineScope(nextLine);
            onDraftChange(converted.draft);
            setMode(value);
            onSendModeChange?.(value);
          }}
        >
          {(["text", "line", "hex"] as const).map((value) => (
            <ToggleGroupItem
              key={value}
              value={value}
              disabled={
                encodingStatus !== "ready" &&
                (mode === "hex" ? value !== "hex" : value === "hex")
              }
            >
              {value === "line" ? labels.lineInput : labels[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <TextEncodingSelect
          disabled={draftReadOnly}
          value={encoding}
          label={labels.sendEncoding}
          onChange={(value) => {
            if (!value) return;
            setEncoding(value);
            setConversionError(undefined);
            setEscapeError(undefined);
            onEncodingChange?.(value);
          }}
        />
        {mode === "text" && (
          <WorkbenchIconButton
            label={labels.expandSendEscapes}
            disabled={draftReadOnly || emptyDraft || encodingStatus !== "ready"}
            onClick={() => {
              setEscapeError(undefined);
              setConversionError(undefined);
              const original = currentDraft.current;
              try {
                const hex = expandSendEscapes(original, encoding);
                onDraftChange(hex);
                setMode("hex");
                onSendModeChange?.("hex");
                draftInput.current?.focus();
              } catch (error) {
                if (!(error instanceof SendEscapeError)) {
                  setConversionError("UNREPRESENTABLE");
                  return;
                }
                setEscapeError(error);
                const input = draftInput.current;
                if (input) {
                  input.focus();
                  input.setSelectionRange(error.start, error.end);
                }
              }
            }}
          >
            <Code2 aria-hidden="true" />
          </WorkbenchIconButton>
        )}
        <MixedSendInput
          key={`mixed-${draftOwnerKey ?? ""}`}
          readDraft={() => currentDraft.current}
          encoding={encoding}
          disabled={draftReadOnly === true || encodingStatus !== "ready"}
          labels={labels}
          onApply={(hex) => {
            setConversionError(undefined);
            setEscapeError(undefined);
            onDraftChange(hex);
            setMode("hex");
            onSendModeChange?.("hex");
          }}
        />
        <Select
          disabled={draftReadOnly}
          value={ending.kind}
          onValueChange={(kind) => {
            if (
              kind === "none" ||
              kind === "cr" ||
              kind === "lf" ||
              kind === "crlf" ||
              kind === "custom"
            )
              setEnding({ ...manualEnding, kind });
          }}
        >
          <SelectTrigger size="sm" aria-label={labels.lineEnding}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["none", "cr", "lf", "crlf"] as const).map((kind) => (
              <SelectItem key={kind} value={kind}>
                {kind === "none" ? labels.none : kind.toUpperCase()}
              </SelectItem>
            ))}
            {presentationLabels && (
              <SelectItem value="custom">
                {presentationLabels.customLineEnding}
              </SelectItem>
            )}
          </SelectContent>
        </Select>
        {presentationLabels && ending.kind === "custom" && (
          <Popover>
            <PopoverTrigger asChild>
              <WorkbenchIconButton
                label={presentationLabels.customLineEnding}
                disabled={draftReadOnly}
              >
                <Settings2 aria-hidden="true" />
              </WorkbenchIconButton>
            </PopoverTrigger>
            <PopoverContent
              aria-label={presentationLabels.customLineEnding}
              className="workbench-detail-popover workbench-form-popover"
              side="top"
              align="start"
            >
              <label className="workbench-custom-ending">
                {presentationLabels.customLineEndingHex}
                <Input
                  disabled={draftReadOnly}
                  value={suffixHex}
                  onPaste={(event) =>
                    pasteSeparatedLines(event, (customHex) =>
                      setEnding({ kind: "custom", customHex }),
                    )
                  }
                  onChange={(event) =>
                    setEnding({ kind: "custom", customHex: event.target.value })
                  }
                  aria-invalid={endingStart !== undefined}
                  aria-describedby={
                    endingIssue ? `${id}-ending-error` : undefined
                  }
                  onKeyDown={(event) => {
                    if (
                      endingStart !== undefined &&
                      endingEnd !== undefined &&
                      matchesShortcut(event.nativeEvent, SEND_EDITOR_SHORTCUT)
                    ) {
                      event.preventDefault();
                      event.currentTarget.setSelectionRange(
                        endingStart,
                        endingEnd,
                      );
                    }
                  }}
                />
              </label>
              {endingIssue && (
                <p
                  id={id + "-ending-error"}
                  role="status"
                  className="text-sm text-destructive"
                >
                  {endingIssue}
                </p>
              )}
            </PopoverContent>
          </Popover>
        )}
        <div className="workbench-compose-group">
          <SendChecksumSettings
            key={checksumOwner}
            value={checksum}
            disabled={draftReadOnly}
            preview={visiblePreview}
            onOpenChange={setChecksumOpen}
            checksumHex={preview.checksumHex}
            sourceLength={visibleChecksumLength}
            labels={labels}
            onChange={(value: SendChecksum) =>
              setChecksumState({ owner: checksumOwner, value })
            }
          />
          <SendPreprocessSettings
            key={`preprocess:${preprocessOwner}`}
            preprocess={preprocess}
            labels={labels.preprocess}
            final={finalPreprocessed}
            previewIssue={preprocessIssue}
            disabled={preprocessDisabled}
          />
        </div>
        <div className="workbench-compose-actions">
          {draftActions}
          {onSaveDrafts && (
            <WorkbenchIconButton
              label={labels.saveDrafts}
              {...(composing && keepComposition)}
              tooltip={composing ? labels.finishComposition : draftSaveIssue}
              aria-describedby={draftSaveIssue ? `${id}-draft-save` : undefined}
              disabled={
                composing || draftReadOnly || !draftsDirty || !!draftSaveIssue
              }
              onClick={() => {
                draftInput.current?.focus({ preventScroll: true });
                onSaveDrafts();
              }}
            >
              <Save aria-hidden="true" />
            </WorkbenchIconButton>
          )}
          <Popover
            open={receiptOpen}
            onOpenChange={(open) =>
              setOpenedReceipt(
                open && receiptId ? { tracker, id: receiptId } : undefined,
              )
            }
          >
            <PopoverTrigger asChild>
              <WorkbenchIconButton label={labels.receipt} disabled={!receipt}>
                <ReceiptText aria-hidden="true" />
              </WorkbenchIconButton>
            </PopoverTrigger>
            {receipt && (
              <PopoverContent
                key={receiptId}
                aria-label={labels.receipt}
                className="workbench-detail-popover workbench-send-receipt"
                onCloseAutoFocus={(event) => {
                  // 退场期间用户已回到草稿或发送按钮，避免抢走焦点并打断按住发送。
                  if (composer.current?.contains(document.activeElement))
                    event.preventDefault();
                }}
                side="top"
                align="end"
              >
                <div role="status" aria-live="off" aria-label={labels.receipt}>
                  <p className="workbench-receipt-heading">
                    <strong>
                      {previousReceipt
                        ? labels.previousReceipt
                        : labels.receipt}
                      {receiptDevice && (
                        <>
                          {" "}
                          · <bdi>{receiptDevice}</bdi>
                        </>
                      )}
                    </strong>
                    <span>{receiptStatus}</span>
                  </p>
                  {controlWarning && <p role="alert">{controlWarning}</p>}
                  {showResendHint && <p>{labels.transferUnknownHint}</p>}
                  {(receipt.state === "cancelled" || controlUnknown) &&
                    txReceipt && (
                      <p>{workbenchStatus(txReceipt.outcome, labels)}</p>
                    )}
                  <p className="font-mono text-muted-foreground">{receiptId}</p>
                  {txReceipt && (
                    <TxReceiptFacts receipt={txReceipt} labels={labels} />
                  )}
                </div>
              </PopoverContent>
            )}
          </Popover>
          <div className="workbench-compose-group">
            {onOpenTransfer && (
              <WorkbenchIconButton
                label={transferLabel ?? labels.sendFile}
                onClick={onOpenTransfer}
                disabled={draftReadOnly || !sessionOpen || readOnly || fileBusy}
              >
                <Settings2 aria-hidden="true" />
              </WorkbenchIconButton>
            )}
            <WorkbenchIconButton
              label={labels.sendFile}
              onClick={onSendFile}
              disabled={sessionBlocked || !onSendFile || fileBusy}
              aria-describedby={
                sessionBlocked ? `${id}-send-reason` : undefined
              }
              tooltip={
                sessionBlocked
                  ? disabledReason
                  : !onSendFile
                    ? labels.fileUnavailable
                    : labels.sendFile
              }
            >
              <FileUp aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={labels.clearDraft}
              {...(composing && keepComposition)}
              tooltip={composing ? labels.finishComposition : undefined}
              disabled={composing || draftReadOnly || emptyDraft}
              onClick={() => {
                setConversionError(undefined);
                setEscapeError(undefined);
                if (onClearDraft) onClearDraft();
                else onDraftChange("");
                draftInput.current?.focus();
              }}
            >
              <Eraser aria-hidden="true" />
            </WorkbenchIconButton>
          </div>
        </div>
      </div>
    ),
    [
      id,
      mode,
      lineInput,
      commandApplication,
      encodingStatus,
      encoding,
      onDraftChange,
      onSendModeChange,
      onEncodingChange,
      ending.kind,
      manualEnding,
      setEnding,
      onClearDraft,
      suffixHex,
      presentationLabels,
      endingStart,
      endingEnd,
      draftActions,
      onSaveDrafts,
      composing,
      draftsDirty,
      draftSaveIssue,
      composer,
      tracker,
      receiptDevice,
      previousReceipt,
      receiptOpen,
      receipt,
      receiptId,
      receiptStatus,
      controlUnknown,
      controlWarning,
      showResendHint,
      txReceipt,
      labels,
      onOpenTransfer,
      transferLabel,
      sessionOpen,
      readOnly,
      draftReadOnly,
      sessionBlocked,
      disabledReason,
      fileBusy,
      onSendFile,
      emptyDraft,
      draftOwnerKey,
      checksumOwner,
      checksum,
      preview.checksumHex,
      visiblePreview,
      visibleChecksumLength,
      preprocessIssue,
      endingIssue,
      preprocess,
      preprocessDisabled,
      preprocessOwner,
      finalPreprocessed,
    ],
  );
  return (
    <section
      ref={composer}
      aria-label={labels.send}
      className="workbench-send"
      data-panel-id="send"
    >
      {toolbar}
      {mode === "text" && sendRemap && onClearSendRemap && (
        <SendMappingNotice
          clear={() => {
            draftInput.current?.focus({ preventScroll: true });
            onClearSendRemap();
          }}
        />
      )}
      {commandEnding &&
        onClearCommandEnding &&
        (!command?.fromFrame || inheritedEnding.kind !== "none") && (
          <DraftEndingNotice
            fromFrame={command?.fromFrame}
            ending={commandEnding}
            inherited={inheritedEnding}
            disabled={draftReadOnly}
            onRestore={() => {
              draftInput.current?.focus({ preventScroll: true });
              onClearCommandEnding();
            }}
          />
        )}
      <span role="status" className="sr-only">
        {hold.holding
          ? labels.holdingSend
          : receiptStatus
            ? `${previousReceipt ? labels.previousReceipt : labels.receipt}: ${receiptStatus}`
            : ""}
      </span>
      {draftCaption && (
        <span id={`${id}-draft-owner`} className="sr-only">
          {draftCaption}
        </span>
      )}
      {draftReview && !draftReadOnly && (
        <DraftReview
          {...draftReview}
          issue={draftSaveIssue}
          descriptionId={`${id}-draft-save`}
          returnFocus={draftInput}
          labels={labels}
        />
      )}
      <div className="workbench-compose-body">
        <label htmlFor={`${id}-draft`} className="sr-only">
          {labels.draft}
        </label>
        <div
          className="workbench-draft-frame"
          data-surface="reading"
          data-invalid={preview.invalid || undefined}
        >
          <SendDraftEditor
            positionOwner={draftReview}
            grammar={mode === "hex" ? "hex" : "text"}
            value={draft}
            readOnly={draftReadOnly}
            ref={draftInput}
            id={`${id}-draft`}
            data-focus-announcement={`${labels.draft}, ${lineInput ? labels.lineInput : labels[mode]}`}
            spellCheck={false}
            aria-keyshortcuts={[
              draftShortcut,
              lineInput && "Enter",
              isMacOS() ? "Meta+Enter" : "Control+Enter",
            ]
              .filter(Boolean)
              .join(" ")}
            placeholder={lineInput ? labels.lineHint : undefined}
            data-surface="transparent"
            onValueChange={(value) => {
              if (draftReadOnly) return;
              setConversionError(undefined);
              setEscapeError(undefined);
              onDraftChange(value);
            }}
            aria-invalid={
              (preview.invalid &&
                !invalidChecksum &&
                hexIssue?.field !== "ending") ||
              !!escapeError
            }
            aria-describedby={
              [
                draftSaveIssue ? `${id}-draft-save` : undefined,
                draftCaption ? `${id}-draft-owner` : undefined,
                accessStatus ? `${id}-access` : undefined,
                lineReady ? `${id}-line-hint` : undefined,
                preview.invalid &&
                !invalidChecksum &&
                hexIssue?.field !== "ending"
                  ? `${id}-invalid`
                  : undefined,
                escapeError ? `${id}-escape` : undefined,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            className="workbench-draft font-mono"
            style={terminalTypographyStyle(terminalSettings?.typography)}
            rows={3}
            onCompositionStart={() => {
              // 原生热键可在本次渲染撤销发送目标前到达。
              globalSend.current = undefined;
              setComposing(true);
            }}
            onCompositionEnd={() => setComposing(false)}
            onBlur={(event) => {
              // 窗口切到后台时，草稿仍可能持有文档焦点和未确认的候选。
              if (
                event.currentTarget.ownerDocument.activeElement !==
                event.currentTarget
              )
                setComposing(false);
            }}
            onKeyDown={(event) => {
              const key = event.nativeEvent;
              // 选词确认留给输入法。组合结束后仍按住的回车不能接管草稿换行。
              if (composing || isImeKey(key)) {
                preventEditorEnter(event);
                return;
              }
              const sendShortcut = matchesShortcut(key, SEND_EDITOR_SHORTCUT);
              if (lineInput && key.key === "Enter") {
                const submit =
                  matchesShortcut(key, {
                    key: "Enter",
                    allowInEditable: true,
                  }) || sendShortcut;
                if (!submit) dispatchCommandShortcut(key, commands);
                event.preventDefault();
                if (submit) sendOnce();
                return;
              }
              if (sendShortcut) {
                event.preventDefault();
                if (hexIssue?.field === "draft") {
                  event.currentTarget.setSelectionRange(
                    hexIssue.start,
                    hexIssue.end,
                  );
                  return;
                }
                sendOnce();
              }
            }}
          />
          <div className="flex min-w-0 items-center justify-end">
            {accessStatus && (
              <span
                id={`${id}-access`}
                role="status"
                className="mr-auto ml-2 truncate text-xs text-muted-foreground"
              >
                {accessStatus}
              </span>
            )}
            {lineReady && (
              <span
                id={`${id}-line-hint`}
                className="mr-auto ml-2 truncate text-xs text-muted-foreground"
                title={labels.lineHint}
              >
                <span aria-hidden="true">
                  <kbd>Enter</kbd> {labels.send}
                </span>
                <span className="sr-only">{labels.lineHint}</span>
              </span>
            )}
            <span
              role="note"
              className="workbench-draft-bytes"
              aria-label={labels.draftByteCount}
            >
              {waitingForPreprocess ||
              (preview.invalid && preview.reason !== "limit")
                ? "—"
                : formatByteSize(String(preview.prepared?.byteLength ?? 0))}
            </span>
          </div>
        </div>
        <WorkbenchIconButton
          {...hold.handlers}
          {...(composing && keepComposition)}
          label={busy && !hold.holding ? labels.sending : labels.send}
          tooltip={sendButtonHint}
          variant="default"
          className="workbench-send-button"
          aria-busy={hold.holding || busy || undefined}
          aria-describedby={`${id}-send-reason`}
          data-holding={hold.holding || undefined}
          aria-disabled={(busy && !hold.holding) || undefined}
          disabled={sendDisabled}
        >
          {hold.holding ? (
            <Repeat2 aria-hidden="true" />
          ) : busy ? (
            <LoaderCircle
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <Send aria-hidden="true" />
          )}
        </WorkbenchIconButton>
      </div>
      {preview.invalid && (
        <p
          id={`${id}-invalid`}
          className={hexIssue ? "text-xs text-destructive" : "sr-only"}
        >
          {previewError}
        </p>
      )}
      {escapeError && (
        <p id={`${id}-escape`} className="sr-only">
          {escapeMessage}
        </p>
      )}
      {/* 按钮通过 aria-describedby 读取说明，编辑时无需排版这段不可见文字。 */}
      <span id={`${id}-send-reason`} hidden>
        {sendButtonHint}
      </span>
      <WorkbenchNotice
        noticeKey={`send-interrupted:${interruption?.attempt}`}
        level="warning"
      >
        {interruption && <p role="status">{labels.sendPressInterrupted}</p>}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`draft-validation:${encoding}:${preview.reason ?? "none"}:${encodingStatus}`}
        level="error"
      >
        {(invalidChecksum && !checksumOpen) ||
        preview.reason === "limit" ||
        preview.reason === "lineBreak" ||
        preview.reason === "unrepresentable" ||
        (preview.reason === "loading" && encodingStatus === "error") ? (
          <p role="alert">{previewError}</p>
        ) : null}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`draft-escape:${escapeError?.kind ?? "none"}:${escapeError?.start ?? ""}`}
        level="error"
      >
        {escapeError && <p role="alert">{escapeMessage}</p>}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`draft-conversion:${conversionError ?? "none"}`}
        log={
          conversionError
            ? {
                module: "serial",
                level: "error",
                code: conversionError,
                message: conversionMessage,
              }
            : undefined
        }
      >
        {conversionError ? <p role="alert">{conversionMessage}</p> : null}
      </WorkbenchNotice>
      <WorkbenchNotice
        eventKey={noticeEventKey}
        inline={receiptOpen && txReceipt !== undefined && error === undefined}
        noticeKey={
          error
            ? `send:${sessionScope}:${errorCode}:${error}`
            : `receipt:${receiptId}:${receipt?.revision}`
        }
        log={
          noticeMessage
            ? {
                module: "serial",
                level:
                  error === undefined && partialOrUnknown ? "warning" : "error",
                message: error ?? receiptReason ?? noticeMessage,
                code: errorCode,
                context: error === undefined ? receiptDevice : deviceName,
              }
            : undefined
        }
      >
        {noticeMessage && <p role="alert">{noticeMessage}</p>}
      </WorkbenchNotice>
    </section>
  );
}
