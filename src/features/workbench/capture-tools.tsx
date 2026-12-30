import {
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { defaults } from "@serial-workbench/contracts";
import type {
  ActionSpec,
  CaptureMode,
  CaptureStorageLimits,
  CaptureStartParams,
  FileMetadata,
  CaptureVerifyParams,
  CaptureWriteMode,
  Direction,
  NodeCaptureExportParams,
  Operation,
  OverflowPolicy,
  RecoverPrefixParams,
  ReplayMode,
  ReplayOpenParams,
  PlainTextExportOptions,
  Target,
  TextExportParams,
} from "@serial-workbench/contracts";
import type { FileResourceRole, SelectedFileResource } from "@/lib/tauri";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { CompactLabel } from "@/components/compact-label";
import { Input } from "@/components/ui/input";
import { OptionsSelect } from "@/components/options-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { recordingKey } from "./capture-receipt";
import { OperationDetails } from "./operation-details";
import type { OperationText } from "./operation-text";
import { isOperationActive } from "@/lib/operation-state";
import { nativeErrorCode } from "@/lib/native-error";
import { pasteSeparatedLines } from "./single-line-paste";
import { parseU64, U64_MAX } from "@/lib/u64";
import { WorkbenchNotice } from "./workbench-notice";
import { WorkbenchWait } from "./workbench-wait";
import { useTransferSelection } from "./use-transfer-selection";
import { WorkbenchFileField } from "./workbench-file-field";
import { useToolAction, useToolDraft } from "./transfer-capture-actions";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

import { useToolActionObservation } from "./use-tool-action-availability";
import {
  CaptureRedactionFields,
  emptyRedactionRules,
  redactionRuleIndex,
  redactionRuleParams,
  redactionRulesReady,
  type CaptureRedactionLabels,
  type RedactionPreview,
  type RedactionRuleDraft,
} from "./capture-redaction-fields";
import { useUnsavedWork } from "@/providers/unsaved-work";

const mibBytes = 1048576n;
function storageBytes(text: string, minimum: bigint) {
  const mib = parseU64(text);
  if (mib === undefined || mib < minimum || mib > U64_MAX / mibBytes) return;
  return (mib * mibBytes).toString();
}

export type CaptureToolsLabels = Record<
  | "captureTools"
  | "selectTarget"
  | "selectRecoveryTarget"
  | "stopWaiting"
  | "fileWaitStopped"
  | "selectCsvTarget"
  | "selectJsonlTarget"
  | "selectTextTarget"
  | "selectExportTarget"
  | "selectCapture"
  | "writeMode"
  | "createNew"
  | "append"
  | "replace"
  | "raw"
  | "contentType"
  | "redacted"
  | "redactedAppendHint"
  | "overflowPolicy"
  | "stop"
  | "dropWithGap"
  | "flowControl"
  | "confirmReplacement"
  | "reviewReplacement"
  | "startCapture"
  | "capacityMiB"
  | "reserveMiB"
  | "invalidCapacity"
  | "invalidReserve"
  | "selectExisting"
  | "metadataSnapshot"
  | "verify"
  | "recoveryPreview"
  | "recoverPrefix"
  | "exportText"
  | "exportFormat"
  | "textLogFormat"
  | "textLogEncoding"
  | "textLogTimestamp"
  | "textLogReceived"
  | "textLogSource"
  | "textLogDirection"
  | "textLogBoth"
  | "originalTiming"
  | "fastest"
  | "replayMode"
  | "openReplay"
  | "verifiedPrefix"
  | "containerComplete"
  | "sourceContinuous"
  | "recoverable"
  | "unsettledOperations"
  | "containerIncomplete"
  | "sourceDiscontinuous"
  | "notRecoverable"
  | "missingVerification"
  | "unavailable"
  | "draft"
  | "saveUnavailable",
  string
> & {
  recording: string;
  playback: string;
  advanced: string;
  targetFile: string;
  sourceFile: string;
  destinationFile: string;
  recoveryDestinationFile: string;
  recoveryPreservesSource: string;
  reverify: string;
  recoveryRetryHint: string;
  recoveryFailedVolume: string;
  recoveryVolumeCorrupt: string;
  recoveryVolumeMissing: string;
  redaction: CaptureRedactionLabels;
  operationText: OperationText;
};
export type CaptureToolsDraft = {
  writeMode: CaptureWriteMode;
  replayMode: ReplayMode;
  capacityMiB: string;
  reserveMiB: string;
};
type Action<T> = (params: T, signal?: AbortSignal) => Promise<Operation>;
export type CaptureToolsProps = {
  openPlayback?: boolean;
  /** Include attachment generation; selection and verification never survive an attachment change. */
  contextKey: string;
  watchActions: HostContextValue["watchActions"];
  labels: CaptureToolsLabels;
  sessionRefs: Target[];
  recordingDeviceId?: string;
  recordingSource?: string;
  disabled?: boolean;
  operations?: readonly Operation[];
  initialDraft?: CaptureToolsDraft;
  pickFile?: (
    role: FileResourceRole,
    signal?: AbortSignal,
  ) => Promise<SelectedFileResource | null>;
  readMetadata?: HostContextValue["fileMetadata"];
  onStart?: Action<CaptureStartParams>;
  onRedactionPreview?: RedactionPreview;
  onVerify?: Action<CaptureVerifyParams>;
  onRecover?: Action<RecoverPrefixParams>;
  onExport?: Action<TextExportParams>;
  catalog?: readonly ActionSpec[];
  onPluginExport?: (
    actionId: string,
    params: NodeCaptureExportParams,
    signal?: AbortSignal,
  ) => Promise<Operation>;
  onReplay?: Action<ReplayOpenParams>;
  onSaveDraft?: (
    draft: CaptureToolsDraft,
    signal?: AbortSignal,
  ) => Promise<void>;
};
// 操作列表只保留近期任务。记住本面板已观察到的终态，避免列表淘汰后退回接纳状态。
function useCaptureTask(operations: readonly Operation[] | undefined) {
  const [task, setTask] = useState<Operation>();
  const observed = task
    ? operations?.find(
        (item) =>
          item.operationId === task.operationId &&
          recordingKey(item) === recordingKey(task) &&
          BigInt(item.revision) >= BigInt(task.revision) &&
          (isOperationActive(task.state) || !isOperationActive(item.state)),
      )
    : undefined;
  useEffect(() => {
    if (observed && observed !== task)
      setTask((current) => (current === task ? observed : current));
  }, [observed, task]);
  return [observed ?? task, setTask] as const;
}

function TaskStatus({
  operation,
  subject,
  text,
}: {
  operation: Operation;
  subject: string;
  text: OperationText;
}) {
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <div role="status" className="flex min-w-0 items-center gap-2 text-sm">
        <span title={subject} className="truncate text-muted-foreground">
          {subject}
        </span>
        <span className="shrink-0">{text.states[operation.state]}</span>
      </div>
      <OperationDetails operation={operation} label={text.details} text={text}>
        <p className="wrap-anywhere">{subject}</p>
      </OperationDetails>
    </div>
  );
}

export function CaptureTools(props: CaptureToolsProps) {
  return <CaptureToolsForm key={props.contextKey} {...props} />;
}
function CaptureToolsForm({
  openPlayback,
  labels,
  sessionRefs,
  recordingDeviceId,
  recordingSource,
  disabled,
  operations,
  initialDraft,
  pickFile,
  readMetadata,
  onStart,
  onRedactionPreview,
  onVerify,
  onRecover,
  onExport,
  catalog,
  onPluginExport,
  onReplay,
  onSaveDraft,
  watchActions,
}: CaptureToolsProps) {
  const [page, setPage] = useState(openPlayback ? "playback" : "recording");
  const focusReplacement = useRef(false);
  const [mode, setMode] = useState<CaptureMode>("raw");
  const [rules, setRules] =
    useState<readonly RedactionRuleDraft[]>(emptyRedactionRules);
  const [submittedRules, setSubmittedRules] = useState<{
    rules: readonly RedactionRuleDraft[];
    operation?: Operation;
    errorIndex?: number;
  }>();
  const rulesId = useId();
  const [target, setTarget] = useState<SelectedFileResource>();
  const [recoverySelection, setRecoverySelection] = useState<{
    verificationId: string;
    sourceFingerprint: string;
    file: SelectedFileResource;
  }>();
  const [exportTargets, setExportTargets] = useState<
    ReadonlyMap<string, SelectedFileResource>
  >(() => new Map());
  const [requestedFormat, setExportFormat] = useState("jsonl");
  const [textEncoding, setTextEncoding] =
    useState<PlainTextExportOptions["encoding"]>("utf-8");
  const [textTimestamp, setTextTimestamp] =
    useState<PlainTextExportOptions["timestamp"]>("received");
  const [textDirection, setTextDirection] = useState<Direction | "both">(
    "both",
  );
  const [metadataResult, setMetadataResult] = useState<{
    target: SelectedFileResource;
    read: typeof readMetadata;
    value: FileMetadata;
  }>();
  const [metadataFailure, setMetadataFailure] = useState<{ code?: string }>();
  const metadataError = metadataFailure
    ? labels.operationText.failure(metadataFailure.code)
    : undefined;
  const metadata =
    metadataResult &&
    metadataResult.target === target &&
    metadataResult.read === readMetadata
      ? metadataResult.value
      : undefined;
  useEffect(() => {
    setConfirmedScope(undefined);
    setMetadataResult(undefined);
    setMetadataFailure(undefined);
    if (!target || !readMetadata) return;
    const controller = new AbortController();
    void readMetadata(target.reference, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          setMetadataResult({ target, read: readMetadata, value });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setMetadataFailure({ code: nativeErrorCode(reason) });
      });
    return () => controller.abort();
  }, [target, readMetadata]);
  const [source, setSource] = useState<SelectedFileResource>();
  const [currentVerification, setVerificationOperation] =
    useCaptureTask(operations);
  const [currentResult, setResult] = useCaptureTask(operations);
  const [exportTask, setExportTask] = useCaptureTask(operations);
  const [submittedExport, setSubmittedExport] = useState<{
    params: TextExportParams;
    format: string;
    name: string;
  }>();
  const exporting = isOperationActive(exportTask?.state);
  const [recoveryTask, setRecoveryTask] = useCaptureTask(operations);
  const recovering = isOperationActive(recoveryTask?.state);
  const verificationRow = useRef<HTMLDivElement>(null);
  const recoveryRow = useRef<HTMLDivElement>(null);
  // 连接未切换时也可能更换设备、只读后恢复或重新打开同名会话。
  // 确认随来源失效，保留保存位置、回放源和磁盘设置。
  const recordingScope =
    !disabled && sessionRefs.length
      ? JSON.stringify([
          recordingDeviceId,
          sessionRefs.map(({ hostId, kind, id, sessionId, sessionEpoch }) => [
            hostId,
            kind,
            id,
            sessionId,
            sessionEpoch,
          ]),
        ])
      : undefined;
  const [confirmedScope, setConfirmedScope] = useState<string>();
  const confirmed =
    confirmedScope !== undefined && confirmedScope === recordingScope;
  if (confirmedScope !== undefined && !confirmed) setConfirmedScope(undefined);
  const [draft, setDraft] = useState<CaptureToolsDraft>(
    initialDraft ?? {
      writeMode: "create_new",
      replayMode: "original_timing",
      capacityMiB: (
        BigInt(defaults.captureStorageLimits.capacityBytes) / mibBytes
      ).toString(),
      reserveMiB: (
        BigInt(defaults.captureStorageLimits.reserveBytes) / mibBytes
      ).toString(),
    },
  );
  const action = useToolAction((reason) =>
    labels.operationText.failure(nativeErrorCode(reason)),
  );
  function changeWriteMode(value: CaptureToolsDraft) {
    // 新建用保存对话框，追加和覆盖共用已有目录选择器。
    if (
      (value.writeMode === "create_new") !==
      (draft.writeMode === "create_new")
    )
      setTarget(undefined);
    setDraft(value);
    setConfirmedScope(undefined);
  }
  useToolDraft(
    draft,
    labels.draft,
    labels.saveUnavailable,
    changeWriteMode,
    onSaveDraft,
  );
  const verifying =
    !!currentVerification && isOperationActive(currentVerification.state);
  const report =
    currentVerification?.state === "succeeded" &&
    currentVerification.result?.kind === "capture_verification"
      ? currentVerification.result.value
      : undefined;
  const redacted = mode === "redacted";
  const redactedAppend = redacted && draft.writeMode === "append";
  const sameRules = submittedRules?.rules === rules;
  const submittedOperation = submittedRules?.operation;
  const recorded =
    submittedOperation &&
    (operations?.find(
      (value) => value.operationId === submittedOperation.operationId,
    ) ??
      submittedOperation);
  const applied =
    sameRules &&
    (recorded?.result?.kind === "reference" ||
      recorded?.result?.kind === "capture_status" ||
      recorded?.state === "succeeded");
  const rejectedRule = sameRules
    ? (submittedRules?.errorIndex ?? redactionRuleIndex(recorded?.error))
    : undefined;
  useUnsavedWork({
    id: `capture-redaction-${rulesId}`,
    label: labels.redaction.rules,
    dirty: rules !== emptyRedactionRules && !applied,
    retainAfterUnmount: false,
    discard: () => {
      setRules(emptyRedactionRules);
      setSubmittedRules(undefined);
    },
  });
  const locked = Boolean(disabled || action.busy);
  const replacementReady =
    draft.writeMode !== "replace" || (metadata !== undefined && confirmed);
  const overflowPolicy: OverflowPolicy = "stop";
  const capacityBytes = storageBytes(draft.capacityMiB, 1n);
  const reserveBytes = storageBytes(draft.reserveMiB, 0n);
  const storageLimits = useMemo<CaptureStorageLimits | undefined>(
    () =>
      capacityBytes && reserveBytes
        ? { capacityBytes, reserveBytes }
        : undefined,
    [capacityBytes, reserveBytes],
  );
  const storageIssues = {
    capacityMiB: capacityBytes ? undefined : labels.invalidCapacity,
    reserveMiB: reserveBytes ? undefined : labels.invalidReserve,
  };
  function setLimit(field: keyof typeof storageIssues, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }
  const invalidLimit = !capacityBytes
    ? labels.capacityMiB
    : !reserveBytes
      ? labels.reserveMiB
      : undefined;
  const writeModes = [
    { value: "create_new", label: labels.createNew },
    { value: "append", label: labels.append },
    { value: "replace", label: labels.replace },
  ] satisfies { value: CaptureWriteMode; label: string }[];
  const destinationHint = !target
    ? draft.writeMode === "create_new"
      ? labels.selectTarget
      : labels.selectExisting
    : page === "advanced"
      ? [
          writeModes.find((item) => item.value === draft.writeMode)?.label,
          target.name,
        ].join(" · ")
      : undefined;
  const startHint =
    page === "recording" && invalidLimit
      ? labels.advanced + " · " + invalidLimit
      : destinationHint;
  const confirmHint =
    page === "advanced" &&
    target &&
    draft.writeMode === "replace" &&
    !confirmed &&
    recordingScope
      ? labels.reviewReplacement
      : undefined;
  const startDetails = recordingSource || startHint || confirmHint;
  const expectedFingerprint =
    draft.writeMode === "replace" ? metadata?.fingerprint : undefined;
  const startParams = useMemo<CaptureStartParams | undefined>(
    () =>
      target &&
      sessionRefs.length &&
      replacementReady &&
      storageLimits &&
      (!redacted || (onRedactionPreview && redactionRulesReady(rules)))
        ? {
            targetRef: target.reference,
            sessionRefs,
            mode,
            ...(redacted ? { redactionRules: redactionRuleParams(rules) } : {}),
            overflowPolicy,
            writeMode: draft.writeMode,
            storageLimits,
            ...(draft.writeMode === "replace" ? { expectedFingerprint } : {}),
          }
        : undefined,
    [
      target,
      sessionRefs,
      replacementReady,
      draft.writeMode,
      expectedFingerprint,
      overflowPolicy,
      storageLimits,
      mode,
      redacted,
      rules,
      onRedactionPreview,
    ],
  );
  const recoveryTarget =
    report?.recoverable &&
    recoverySelection?.verificationId === report.verificationId &&
    recoverySelection.sourceFingerprint === report.sourceFingerprint
      ? recoverySelection.file
      : undefined;
  const recoverParams = useMemo(
    () =>
      recoveryTarget && report?.recoverable && !recoveryTask
        ? {
            verificationId: report.verificationId,
            sourceFingerprint: report.sourceFingerprint,
            targetRef: recoveryTarget.reference,
          }
        : undefined,
    [recoveryTarget, report, recoveryTask],
  );
  const pluginExportAvailable = Boolean(onPluginExport);
  const exporters = useMemo(
    () =>
      pluginExportAvailable
        ? (catalog ?? []).flatMap((spec) => {
            const extension = spec.outputSchema["x-swb-capture-export"];
            if (
              spec.kind !== "action" ||
              typeof extension !== "string" ||
              !/^[a-z0-9]{1,16}$/.test(extension) ||
              !spec.targetKinds.includes(source?.reference.kind ?? "file")
            )
              return [];
            return [
              {
                actionId: spec.actionId,
                extension,
                format: `plugin:${extension}:${spec.actionId}`,
              },
            ];
          })
        : [],
    [catalog, pluginExportAvailable, source?.reference.kind],
  );
  const exporter = exporters.find(({ format }) => requestedFormat === format);
  const exportFormat = exporter
    ? requestedFormat
    : requestedFormat === "csv" || requestedFormat === "text"
      ? requestedFormat
      : "jsonl";
  const exportActionId = exporter?.actionId ?? "capture.export";
  // 插件退出不能自动启用另一格式的旧文件。主动切换仍保留各自选过的位置。
  const fallback = requestedFormat !== exportFormat;
  const exportTarget = fallback ? undefined : exportTargets.get(exportFormat);
  useEffect(() => {
    const stale = [...exportTargets.keys()].filter(
      (format) =>
        format.startsWith("plugin:") &&
        !exporters.some((item) => item.format === format),
    );
    if (fallback) {
      setExportFormat(exportFormat);
      stale.push(exportFormat);
    }
    if (stale.length)
      setExportTargets((previous) => {
        const next = new Map(previous);
        for (const format of stale) next.delete(format);
        return next;
      });
  }, [exportTargets, exporters, fallback, exportFormat]);
  const exportPicker = exporter
    ? {
        role: { exportCaptureTarget: exporter.extension },
        label: labels.selectExportTarget,
      }
    : exportFormat === "csv"
      ? { role: "exportCsvTarget" as const, label: labels.selectCsvTarget }
      : exportFormat === "text"
        ? {
            role: { exportCaptureTarget: "txt" },
            label: labels.selectTextTarget,
          }
        : {
            role: "exportJsonlTarget" as const,
            label: labels.selectJsonlTarget,
          };
  const exportParams = useMemo<TextExportParams | undefined>(
    () =>
      source && exportTarget
        ? {
            captureRef: source.reference,
            targetRef: exportTarget.reference,
            ...(exportFormat === "csv" ? { format: exportFormat } : {}),
            ...(exportFormat === "text"
              ? {
                  format: exportFormat,
                  textOptions: {
                    encoding: textEncoding,
                    timestamp: textTimestamp,
                    ...(textDirection !== "both" && {
                      direction: textDirection,
                    }),
                  },
                }
              : {}),
          }
        : undefined,
    [
      source,
      exportTarget,
      exportFormat,
      textEncoding,
      textTimestamp,
      textDirection,
    ],
  );
  const visibleExport =
    submittedExport &&
    (exporting ||
      (submittedExport.format === exportFormat &&
        submittedExport.params === exportParams))
      ? submittedExport
      : undefined;
  const footerSubject =
    page === "playback"
      ? currentResult?.actionId === "replay.open"
        ? labels.openReplay
        : undefined
      : currentResult?.actionId === "capture.start"
        ? labels.startCapture
        : undefined;
  const verifyParams = useMemo(
    () => (source ? { captureRef: source.reference } : undefined),
    [source],
  );
  const replayParams = useMemo(
    () =>
      source
        ? { captureRef: source.reference, mode: draft.replayMode }
        : undefined,
    [source, draft.replayMode],
  );
  const inputs = useMemo<HostActionCheckInput[]>(() => {
    const values: HostActionCheckInput[] = [];
    const refTarget = (
      reference: SelectedFileResource["reference"],
    ): Target => ({
      hostId: reference.hostId,
      kind: reference.kind,
      id: reference.id,
    });
    if (startParams)
      values.push({
        actionId: "capture.start",
        target: refTarget(startParams.targetRef),
        params: startParams,
      });
    if (verifyParams)
      values.push({
        actionId: "capture.verify",
        target: refTarget(verifyParams.captureRef),
        params: verifyParams,
      });
    if (recoverParams)
      values.push({
        actionId: "capture.recover",
        target: refTarget(recoverParams.targetRef),
        params: recoverParams,
      });
    if (exportParams)
      values.push({
        actionId: exportActionId,
        target: refTarget(exportParams.captureRef),
        params: exportParams,
      });
    if (replayParams)
      values.push({
        actionId: "replay.open",
        target: refTarget(replayParams.captureRef),
        params: replayParams,
      });
    return values;
  }, [
    startParams,
    verifyParams,
    recoverParams,
    exportParams,
    exportActionId,
    replayParams,
  ]);
  const observation = useToolActionObservation(inputs, watchActions);
  const actionObservation = (actionId: string) =>
    observation(inputs.find((input) => input.actionId === actionId));
  const canAct = (actionId: string) => {
    const value = actionObservation(actionId);
    return !locked && value?.result?.allowed === true && value.error === null;
  };
  const recoveryError = actionObservation("capture.recover")?.error;
  const canVerify =
    !verifying &&
    !recovering &&
    !!verifyParams &&
    !!onVerify &&
    canAct("capture.verify");
  function verifySource() {
    if (!canVerify || !verifyParams || !onVerify) return;
    verificationRow.current?.focus();
    runTask(async (signal) => {
      setVerificationOperation(undefined);
      setRecoverySelection(undefined);
      setRecoveryTask(undefined);
      const operation = await onVerify(verifyParams, signal);
      if (!signal.aborted) setVerificationOperation(operation);
    });
  }
  const firstFailedVolume = report?.volumeResults.find(
    (volume) => volume.status === "corrupt" || volume.status === "missing",
  );
  const selection = useTransferSelection(
    action,
    !!disabled,
    page === "recording" ? recordingScope : undefined,
  );
  const pickerKeys = {
    recording: draft.writeMode,
    source: "captureSource",
    recovery: report?.recoverable
      ? JSON.stringify([report.verificationId, report.sourceFingerprint])
      : undefined,
    export: exportFormat,
  };
  type Field = keyof typeof pickerKeys;
  const [picker, setPicker] = useState<{
    field: Field;
    key?: string;
    label: string;
  }>();
  // 切页以外，插件卸载或校验凭据变化也会让正在选择的目标失效。
  const stale = picker && picker.key !== pickerKeys[picker.field];
  const { stop } = selection;
  useLayoutEffect(() => {
    if (stale) stop();
  }, [stale, stop]);
  function changePage(next: string) {
    if (next === page) return;
    if (next !== "recording") focusReplacement.current = false;
    stop();
    selection.clear();
    setPage(next);
  }
  function filePicker(
    field: Field,
    role: FileResourceRole,
    actionLabel: string,
    accept: (file: SelectedFileResource) => void,
    unavailable = false,
  ) {
    const waiting = selection.waiting && picker?.field === field;
    const open = pickFile;
    return {
      actionLabel,
      disabled: unavailable || (locked && !waiting),
      ariaDisabled: waiting,
      onChoose:
        open &&
        ((event: MouseEvent<HTMLButtonElement>) => {
          if (locked) return;
          selection.trigger.current = event.currentTarget;
          setPicker({ field, key: pickerKeys[field], label: actionLabel });
          selection.select("choose", async (signal) => {
            if (field === "recording") {
              setConfirmedScope(undefined);
              setMetadataResult(undefined);
              setTarget(undefined);
            }
            const selected = await open(role, signal);
            if (!signal.aborted && selected) accept(selected);
          });
        }),
    };
  }
  function runTask(task: (signal: AbortSignal) => Promise<void>) {
    selection.clear();
    void action.run(task);
  }
  return (
    <section
      onKeyDownCapture={guardControlActivation}
      aria-label={labels.captureTools}
      aria-busy={action.busy && !selection.waiting}
      className="workbench-tool-form"
    >
      <Tabs
        value={page}
        onValueChange={changePage}
        className="workbench-tool-pages"
      >
        <TabsList aria-label={labels.captureTools}>
          <TabsTrigger value="recording">{labels.recording}</TabsTrigger>
          <TabsTrigger value="playback">{labels.playback}</TabsTrigger>
          <TabsTrigger value="advanced">{labels.advanced}</TabsTrigger>
        </TabsList>
        <TabsContent value="recording" className="workbench-tool-page">
          <fieldset disabled={locked && !selection.waiting}>
            <legend className="sr-only">{labels.startCapture}</legend>
            <div className="workbench-form-fields">
              {onRedactionPreview && (
                <label>
                  <span>{labels.contentType}</span>
                  <OptionsSelect<CaptureMode>
                    label={labels.contentType}
                    value={mode}
                    disabled={locked}
                    onValueChange={(value) => {
                      setMode(value);
                      setConfirmedScope(undefined);
                    }}
                    options={[
                      { value: "raw", label: labels.raw },
                      { value: "redacted", label: labels.redacted },
                    ]}
                  />
                </label>
              )}
              <label>
                <span>{labels.writeMode}</span>
                <OptionsSelect<CaptureWriteMode>
                  label={labels.writeMode}
                  value={draft.writeMode}
                  disabled={locked}
                  onValueChange={(value) =>
                    changeWriteMode({ ...draft, writeMode: value })
                  }
                  options={writeModes}
                />
              </label>
              <WorkbenchFileField
                label={labels.targetFile}
                filename={target?.name}
                {...filePicker(
                  "recording",
                  draft.writeMode === "create_new"
                    ? "captureTarget"
                    : "captureExistingTarget",
                  labels.selectTarget,
                  setTarget,
                )}
              />
              {redactedAppend && (
                <p className="text-muted-foreground">
                  {labels.redactedAppendHint}
                </p>
              )}

              {draft.writeMode === "replace" && (
                <div className="grid min-w-0 gap-1">
                  <label className="workbench-inline-check min-w-0 flex-wrap">
                    <input
                      ref={(node) => {
                        // 录制页可能晚于页签状态挂载，控件就绪后只接一次焦点。
                        if (node && focusReplacement.current) {
                          focusReplacement.current = false;
                          node.focus();
                        }
                      }}
                      type="checkbox"
                      disabled={locked || !metadata || !recordingScope}
                      checked={confirmed}
                      aria-label={labels.confirmReplacement}
                      aria-describedby={
                        target
                          ? rulesId + "-destination " + rulesId + "-snapshot"
                          : undefined
                      }
                      onChange={(event) =>
                        setConfirmedScope(
                          event.target.checked ? recordingScope : undefined,
                        )
                      }
                    />
                    <span className="shrink-0">
                      {labels.confirmReplacement}
                    </span>
                    {target && (
                      <bdi
                        id={rulesId + "-destination"}
                        className="max-w-full font-mono wrap-anywhere whitespace-break-spaces"
                      >
                        {target.name}
                      </bdi>
                    )}
                  </label>
                  {target && (
                    <p
                      id={rulesId + "-snapshot"}
                      className="text-xs text-muted-foreground wrap-anywhere"
                    >
                      {labels.metadataSnapshot}
                    </p>
                  )}
                </div>
              )}
              {redacted && onRedactionPreview && (
                <CaptureRedactionFields
                  rules={rules}
                  onRulesChange={setRules}
                  labels={labels.redaction}
                  preview={onRedactionPreview}
                  disabled={locked}
                  rejectedRule={rejectedRule}
                  formatError={labels.operationText.failure}
                />
              )}
            </div>
          </fieldset>
        </TabsContent>
        <TabsContent value="playback" className="workbench-tool-page">
          <fieldset disabled={locked && !selection.waiting}>
            <legend className="sr-only">{labels.recoveryPreview}</legend>
            <div className="workbench-form-fields">
              <WorkbenchFileField
                label={labels.sourceFile}
                filename={source?.name}
                {...filePicker(
                  "source",
                  "captureSource",
                  labels.selectCapture,
                  (selected) => {
                    setSource(selected);
                    setRecoverySelection(undefined);
                    setExportTargets(new Map());
                    setVerificationOperation(undefined);
                    setResult(undefined);
                    setRecoveryTask(undefined);
                  },
                  recovering,
                )}
              />
              <label>
                <span>{labels.replayMode}</span>
                <OptionsSelect<ReplayMode>
                  label={labels.replayMode}
                  value={draft.replayMode}
                  disabled={locked}
                  onValueChange={(value) => {
                    setDraft((current) => ({
                      ...current,
                      replayMode: value,
                    }));
                  }}
                  options={[
                    { value: "original_timing", label: labels.originalTiming },
                    { value: "fastest", label: labels.fastest },
                  ]}
                />
              </label>
              <div
                ref={verificationRow}
                tabIndex={-1}
                role="group"
                aria-label={labels.verify}
                className="flex flex-wrap items-center gap-2"
              >
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canVerify}
                  onClick={verifySource}
                >
                  {labels.verify}
                </Button>
                {currentVerification && (
                  <p role="status" className="text-xs font-medium">
                    {report
                      ? [
                          report.containerComplete
                            ? labels.containerComplete
                            : labels.containerIncomplete,
                          report.sourceContinuous
                            ? labels.sourceContinuous
                            : labels.sourceDiscontinuous,
                          report.recoverable
                            ? labels.recoverable
                            : labels.notRecoverable,
                        ].join(" · ")
                      : currentVerification.state === "succeeded"
                        ? labels.missingVerification
                        : labels.operationText.states[
                            currentVerification.state
                          ]}
                  </p>
                )}
              </div>
              {currentVerification?.error && (
                <p role="alert">
                  {labels.operationText.failure(currentVerification.error.code)}
                </p>
              )}
              {report && (
                <div aria-label={labels.recoveryPreview} className="space-y-2">
                  <dl className="workbench-capture-values">
                    {report.mode === "redacted" && (
                      <div>
                        <dt>{labels.contentType}</dt>
                        <dd>{labels.redacted}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{labels.unsettledOperations}</dt>
                      <dd>{report.unsettledOperations.length}</dd>
                    </div>
                    {firstFailedVolume && (
                      <div>
                        <dt>{labels.recoveryFailedVolume}</dt>
                        <dd>
                          {firstFailedVolume.volumeId} ·{" "}
                          {firstFailedVolume.status === "missing"
                            ? labels.recoveryVolumeMissing
                            : labels.recoveryVolumeCorrupt}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>{labels.verifiedPrefix}</dt>
                      <dd title={report.verifiedPrefix}>
                        {new Intl.NumberFormat().format(
                          BigInt(report.verifiedPrefix),
                        )}{" "}
                        {labels.operationText.records}
                      </dd>
                    </div>
                  </dl>
                  {report.recoverable && (
                    <p>{labels.recoveryPreservesSource}</p>
                  )}
                </div>
              )}
              {report?.recoverable && (
                <>
                  <WorkbenchFileField
                    label={labels.recoveryDestinationFile}
                    filename={recoveryTarget?.name}
                    {...filePicker(
                      "recovery",
                      "captureTarget",
                      labels.selectRecoveryTarget,
                      (file) => {
                        setRecoverySelection({
                          verificationId: report.verificationId,
                          sourceFingerprint: report.sourceFingerprint,
                          file,
                        });
                      },
                      !!recoveryTask,
                    )}
                  />
                  {!recoveryTask && recoveryError && (
                    <p role="status">
                      {labels.operationText.failure(
                        nativeErrorCode(recoveryError),
                      )}
                    </p>
                  )}
                  <div
                    ref={recoveryRow}
                    tabIndex={-1}
                    role="group"
                    aria-label={labels.recoverPrefix}
                    className="grid min-w-0 justify-items-start gap-2"
                  >
                    {recoveryTask ? (
                      <>
                        <TaskStatus
                          operation={recoveryTask}
                          subject={labels.recoverPrefix}
                          text={labels.operationText}
                        />
                        {recoveryTask.error && (
                          <p role="alert" className="text-sm text-destructive">
                            {labels.operationText.failure(
                              nativeErrorCode(recoveryTask.error),
                            )}
                          </p>
                        )}
                        {!recovering && recoveryTask.state !== "succeeded" && (
                          <>
                            <p className="text-sm text-muted-foreground">
                              {labels.recoveryRetryHint}
                            </p>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!canVerify}
                              onClick={verifySource}
                            >
                              {labels.reverify}
                            </Button>
                          </>
                        )}
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !recoverParams ||
                          !onRecover ||
                          !canAct("capture.recover")
                        }
                        onClick={() =>
                          runTask(async (signal) => {
                            if (
                              !recoverParams ||
                              !onRecover ||
                              !canAct("capture.recover")
                            )
                              return;
                            recoveryRow.current?.focus();
                            const operation = await onRecover(
                              recoverParams,
                              signal,
                            );
                            // Host 开始恢复即消耗校验凭据，失败后不能用原凭据重试。
                            if (!signal.aborted) setRecoveryTask(operation);
                          })
                        }
                      >
                        {labels.recoverPrefix}
                      </Button>
                    )}
                  </div>
                </>
              )}
              <hr className="border-border" />
              <label>
                <span>{labels.exportFormat}</span>
                <OptionsSelect<string>
                  label={labels.exportFormat}
                  value={exportFormat}
                  disabled={locked}
                  onValueChange={setExportFormat}
                  options={[
                    { value: "jsonl", label: "JSONL" },
                    { value: "csv", label: "CSV" },
                    { value: "text", label: labels.textLogFormat },
                    ...exporters.map(({ actionId, extension, format }) => {
                      const name =
                        extension === "sqlite"
                          ? "SQLite"
                          : extension.toUpperCase();
                      const duplicate = exporters.some(
                        (other) =>
                          other.actionId !== actionId &&
                          other.extension === extension,
                      );
                      return {
                        value: format,
                        label: duplicate ? `${name} · ${actionId}` : name,
                      };
                    }),
                  ]}
                />
              </label>
              {exportFormat === "text" && (
                <>
                  <label>
                    <span>{labels.textLogEncoding}</span>
                    <OptionsSelect<PlainTextExportOptions["encoding"]>
                      label={labels.textLogEncoding}
                      value={textEncoding}
                      disabled={locked}
                      onValueChange={setTextEncoding}
                      options={[
                        { value: "utf-8", label: "UTF-8" },
                        { value: "ascii", label: "ASCII" },
                        { value: "iso-8859-1", label: "ISO-8859-1" },
                      ]}
                    />
                  </label>
                  <label>
                    <span>{labels.textLogTimestamp}</span>
                    <OptionsSelect<PlainTextExportOptions["timestamp"]>
                      label={labels.textLogTimestamp}
                      value={textTimestamp}
                      disabled={locked}
                      onValueChange={setTextTimestamp}
                      options={[
                        { value: "received", label: labels.textLogReceived },
                        { value: "source", label: labels.textLogSource },
                      ]}
                    />
                  </label>
                  <label>
                    <span>{labels.textLogDirection}</span>
                    <OptionsSelect<Direction | "both">
                      label={labels.textLogDirection}
                      value={textDirection}
                      disabled={locked}
                      onValueChange={setTextDirection}
                      options={[
                        { value: "both", label: labels.textLogBoth },
                        { value: "rx", label: "RX" },
                        { value: "tx", label: "TX" },
                      ]}
                    />
                  </label>
                </>
              )}
              <WorkbenchFileField
                label={labels.destinationFile}
                filename={exportTarget?.name}
                {...filePicker(
                  "export",
                  exportPicker.role,
                  exportPicker.label,
                  (selected) => {
                    setExportTargets((targets) =>
                      new Map(targets).set(exportFormat, selected),
                    );
                  },
                  !source,
                )}
              />
              {visibleExport && exportTask && (
                <TaskStatus
                  operation={exportTask}
                  subject={visibleExport.name}
                  text={labels.operationText}
                />
              )}
            </div>
          </fieldset>
        </TabsContent>
        <TabsContent value="advanced" className="workbench-tool-page">
          <fieldset disabled={locked}>
            <legend className="sr-only">{labels.advanced}</legend>
            <div className="workbench-form-fields">
              <div className="workbench-form-row">
                <span>{labels.overflowPolicy}</span>
                <output>{labels.stop}</output>
              </div>
              {(["capacityMiB", "reserveMiB"] as const).map((field) => (
                <div key={field} className="workbench-form-row">
                  <label htmlFor={rulesId + "-" + field}>{labels[field]}</label>
                  <Input
                    id={rulesId + "-" + field}
                    inputMode="numeric"
                    value={draft[field]}
                    aria-invalid={!!storageIssues[field]}
                    aria-describedby={
                      storageIssues[field]
                        ? rulesId + "-" + field + "-issue"
                        : undefined
                    }
                    onPaste={(event) =>
                      pasteSeparatedLines(event, (value) =>
                        setLimit(field, value),
                      )
                    }
                    onChange={(event) =>
                      setLimit(field, event.currentTarget.value)
                    }
                  />
                  {storageIssues[field] && (
                    <p
                      role="alert"
                      id={rulesId + "-" + field + "-issue"}
                      className="workbench-form-hint text-sm text-destructive wrap-anywhere"
                    >
                      {storageIssues[field]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        </TabsContent>
      </Tabs>
      {selection.waiting && picker ? (
        <WorkbenchWait
          id={rulesId + "-picking"}
          stopLabel={labels.stopWaiting}
          message={picker.label + "…"}
          trigger={selection.trigger}
          onStop={stop}
        />
      ) : (
        selection.phase === "stopped" && (
          <p role="status" className="text-sm wrap-anywhere">
            {labels.fileWaitStopped}
          </p>
        )
      )}
      <div className="workbench-tool-footer">
        {currentResult && footerSubject && (
          <TaskStatus
            operation={currentResult}
            subject={footerSubject}
            text={labels.operationText}
          />
        )}
        {page === "playback" ? (
          <>
            <Button
              title={exportTarget?.name}
              size="sm"
              variant="outline"
              disabled={
                exporting ||
                !exportParams ||
                !(exporter ? onPluginExport : onExport) ||
                !canAct(exportActionId)
              }
              onClick={() =>
                runTask(async (signal) => {
                  if (
                    exporting ||
                    !exportParams ||
                    !exportTarget ||
                    !canAct(exportActionId)
                  )
                    return;
                  setExportTask(undefined);
                  const operation = exporter
                    ? await onPluginExport?.(
                        exporter.actionId,
                        exportParams,
                        signal,
                      )
                    : await onExport?.(exportParams, signal);
                  if (!signal.aborted && operation) {
                    setSubmittedExport({
                      params: exportParams,
                      format: exportFormat,
                      name: exportTarget.name,
                    });
                    setExportTask(operation);
                  }
                })
              }
            >
              {labels.exportText}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!replayParams || !onReplay || !canAct("replay.open")}
              onClick={() =>
                runTask(async (signal) => {
                  if (!replayParams || !onReplay || !canAct("replay.open"))
                    return;
                  const operation = await onReplay(replayParams, signal);
                  if (!signal.aborted) setResult(operation);
                })
              }
            >
              {labels.openReplay}
            </Button>{" "}
          </>
        ) : (
          <>
            {" "}
            {startDetails && (
              <div
                id={rulesId + "-start-hint"}
                className="min-w-0 flex-1 basis-40 text-sm wrap-anywhere"
              >
                {recordingSource && (
                  <p
                    role="status"
                    className="max-h-24 overflow-y-auto font-medium"
                  >
                    {recordingSource}
                  </p>
                )}
                {startHint && page === "advanced" && target ? (
                  <div
                    className="min-w-0 text-muted-foreground"
                    title={startHint}
                  >
                    <span className="sr-only">{startHint}</span>
                    <span aria-hidden="true">
                      <CompactLabel name={startHint} />
                    </span>
                  </div>
                ) : (
                  startHint && (
                    <p className="text-muted-foreground">{startHint}</p>
                  )
                )}
                {confirmHint && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto max-w-full px-0 text-start whitespace-normal underline underline-offset-2"
                    disabled={locked || !metadata}
                    onClick={() => {
                      focusReplacement.current = true;
                      changePage("recording");
                    }}
                  >
                    {confirmHint}
                  </Button>
                )}
              </div>
            )}
            <Button
              size="sm"
              aria-describedby={
                startDetails ? rulesId + "-start-hint" : undefined
              }
              disabled={!startParams || !onStart || !canAct("capture.start")}
              onClick={() =>
                runTask(async (signal) => {
                  if (!startParams || !onStart || !canAct("capture.start"))
                    return;
                  if (redacted) setSubmittedRules({ rules });
                  const operation = await onStart(startParams, signal).catch(
                    (reason: unknown) => {
                      if (!signal.aborted && redacted)
                        setSubmittedRules({
                          rules,
                          errorIndex: redactionRuleIndex(reason),
                        });
                      throw reason;
                    },
                  );
                  if (!signal.aborted) {
                    setResult(operation);
                    setConfirmedScope(undefined);
                    if (redacted) setSubmittedRules({ rules, operation });
                  }
                })
              }
            >
              {labels.startCapture}
            </Button>{" "}
          </>
        )}
      </div>
      <WorkbenchNotice
        noticeKey={`capture-metadata:${target?.reference.id}`}
        log={
          metadataError
            ? {
                module: "capture",
                level: "error",
                message: metadataError,
                code: metadataFailure?.code,
              }
            : undefined
        }
      >
        {metadataError && <p role="alert">{metadataError}</p>}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`capture:${action.failureIndex}`}
        eventKey={action.eventKey}
        log={
          action.error
            ? {
                module: "capture",
                level: "error",
                message: action.error,
                code: action.errorCode,
              }
            : undefined
        }
      >
        {action.error && <p role="alert">{action.error}</p>}
      </WorkbenchNotice>
    </section>
  );
}
