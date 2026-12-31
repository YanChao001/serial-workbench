import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Trash2 } from "lucide-react";
import {
  ContractValidationError,
  type Operation,
  type OperationSummary,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import { WorkbenchFileField } from "./workbench-file-field";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { GuardedActionButton } from "./guarded-action-button";
import { SingleTokenInput } from "./single-token-input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { bytesToBase64 } from "@/lib/base64";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorCode } from "@/lib/native-error";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { DeviceFileDeleteDialog } from "./device-file-delete-dialog";
import {
  deviceCreateLimit,
  deviceFileActions,
  deviceFilesCreate,
  deviceFilesDelete,
  isDeviceFileAction,
  deviceFilesList,
  deviceFilesRead,
  devicePosition,
  deviceReadLimit,
  directoryPageLimit,
  maximumDevicePosition,
  parseDeviceFilesReport,
  validDevicePath,
  type DeviceFilesMode,
  type DeviceFilesReport,
  type DeviceFilesRequest,
} from "./device-files-model";
import type { FileProtocolProps } from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
import { operationName } from "./operation-text";
import { OperationActions } from "./operation-actions";
import { useToolAction } from "./transfer-capture-actions";
import { useToolActionAvailability } from "./use-tool-action-availability";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { OperationDetails } from "./operation-details";

type CreateSourceAccess =
  | { kind: "browser" }
  | { kind: "native"; readMetadata: HostContextValue["fileMetadata"] };

type DeviceFileReceipt = {
  operation: Operation;
  selection: DeviceFilesRequest;
  report?: DeviceFilesReport;
  issue?: { code?: string };
};

export function DeviceFilesTool(
  props: FileProtocolProps & {
    deviceName: string;
    createSource?: CreateSourceAccess;
    deleteAvailable?: boolean;
    initialMode?: DeviceFilesMode;
    activity?: Operation | OperationSummary;
  },
) {
  const {
    t,
    target,
    host,
    disabled,
    revision,
    readCursor,
    operationText,
    cancel,
    createSource,
    deleteAvailable,
  } = props;
  const field = useId();
  const pathField = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [selectionMode, setMode] = useState<DeviceFilesMode>(
    props.initialMode ??
      (props.activity?.actionId === deviceFilesRead
        ? "read"
        : props.activity?.actionId === deviceFilesCreate
          ? "create"
          : "directory"),
  );
  const canCreate = createSource !== undefined;
  const mode =
    selectionMode === "create" && !canCreate ? "directory" : selectionMode;
  const [rejectedPath, setRejectedPath] = useState(false);
  const [path, setPath] = useState(mode === "directory" ? "/" : "");
  const [offset, setOffset] = useState("0");
  const [length, setLength] = useState("256");
  const [source, setSource] = useState<File | SelectedFileResource>();
  const [pendingDeletion, setPendingDeletion] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<DeviceFileReceipt>();
  const lastOperation = receipt?.operation;
  const report = receipt?.report;
  const panel = useRef<HTMLDivElement>(null);
  const restorePath = useRef(false);
  const continueRead = useRef(false);
  // 查询失败后，晚到的同一任务终态仍能解除占用。Host 成功还需读取设备报告。
  if (
    receipt?.issue &&
    lastOperation &&
    isOperationActive(lastOperation.state)
  ) {
    const terminal = props.operations.find(
      (value) =>
        !isOperationActive(value.state) &&
        matchesOperationUpdate(value, lastOperation),
    );
    if (terminal)
      setReceipt({
        ...receipt,
        operation: terminal,
        issue: terminal.state === "succeeded" ? receipt.issue : undefined,
      });
  }
  const work = useToolAction((cause) =>
    operationText.failure(nativeErrorCode(cause)),
  );
  const activeOperation = props.operations
    .filter(
      (entry) =>
        entry.operationId !== lastOperation?.operationId &&
        matchesSessionOperation(entry, target) &&
        isDeviceFileAction(entry.actionId) &&
        isOperationActive(entry.state),
    )
    .at(-1);
  const operation =
    lastOperation && isOperationActive(lastOperation.state)
      ? lastOperation
      : (activeOperation ?? lastOperation);
  const active = operation && isOperationActive(operation.state);
  const busy = work.busy || active;
  const checks = useMemo<HostActionCheckInput[]>(() => {
    if (!target || disabled) return [];
    const inputs: HostActionCheckInput[] = [
      {
        actionId: deviceFilesList,
        target,
        params: {
          idleConfirmed: true,
          path: "/",
          startEventSeq: "1",
          ordinal: 0,
          limit: 1,
        },
      },
      {
        actionId: deviceFilesRead,
        target,
        params: {
          idleConfirmed: true,
          path: "/file",
          startEventSeq: "1",
          offset: 0,
          length: 1,
        },
      },
    ];
    if (canCreate)
      inputs.push({
        actionId: deviceFilesCreate,
        target,
        params: {
          idleConfirmed: true,
          path: "/file",
          startEventSeq: "1",
          bytesBase64: "",
        },
      });
    if (deleteAvailable)
      inputs.push({
        actionId: deviceFilesDelete,
        target,
        params: {
          idleConfirmed: true,
          path: "/file",
          startEventSeq: "1",
          confirmedPath: "/file",
          soleWriterConfirmed: true,
        },
      });
    return inputs;
  }, [target, disabled, canCreate, deleteAvailable]);
  const allowed = useToolActionAvailability(checks, host.watchActions);
  const canUse = allowed(
    checks.find((check) => check.actionId === deviceFileActions[mode]),
  );
  const canDelete = allowed(
    checks.find((check) => check.actionId === deviceFilesDelete),
  );
  // 只撤回提交前的本地等待。进入 invoke 后，继续跟踪原任务。
  const { cancelWait } = work;
  const [phase, setPhase] = useState<
    "source" | DeviceFilesRequest | "interrupted"
  >();
  const preparing = useRef<{
    signal: AbortSignal;
    kind: DeviceFilesRequest["kind"] | "pick";
  } | null>(null);
  const stopPreparation = useCallback(() => {
    const pending = preparing.current;
    if (!pending) return;
    preparing.current = null;
    cancelWait(pending.signal);
    if (pending.kind !== "pick") setPhase("interrupted");
  }, [cancelWait]);
  useBeforeWorkbenchLeave(stopPreparation);
  useLayoutEffect(
    () => stopPreparation,
    [
      stopPreparation,
      revision,
      target?.hostId,
      target?.sessionId,
      target?.sessionEpoch,
      createSource?.kind,
    ],
  );
  useLayoutEffect(() => {
    if (!canUse || mode !== selectionMode) continueRead.current = false;
    if (
      !canUse ||
      mode !== selectionMode ||
      active ||
      (preparing.current?.kind === "delete" && !canDelete)
    )
      stopPreparation();
  }, [canUse, canDelete, active, mode, selectionMode, stopPreparation]);
  if (confirmed && (!canUse || active || selectionMode !== mode))
    setConfirmed(false);
  const position = devicePosition(offset);
  const count = devicePosition(length);
  const invalidOffset =
    position === undefined || position >= maximumDevicePosition;
  const invalidCount =
    count === undefined || count < 1 || count > deviceReadLimit;
  const exceedsEnd =
    !invalidOffset && !invalidCount && position + count > maximumDevicePosition;
  const rangeIssue = invalidOffset || invalidCount || exceedsEnd;
  const rangeHint = field + "-range";
  const validPath =
    validDevicePath(path) && (mode === "directory" || path !== "/");
  const sourceLength = source
    ? parseU64("reference" in source ? source.length : String(source.size))
    : undefined;
  const validSourceLength =
    sourceLength !== undefined && sourceLength <= deviceCreateLimit;
  let request: DeviceFilesRequest | undefined;
  if (validPath) {
    if (mode === "directory")
      request = {
        kind: "directory",
        path,
        ordinal: 0,
        limit: directoryPageLimit,
      };
    if (mode === "create" && validSourceLength)
      request = { kind: "create", path, length: Number(sourceLength) };
    if (mode === "read" && !rangeIssue)
      request = { kind: "read", path, offset: position, length: count };
  }
  const labels = {
    directory: "workbench.deviceFiles.list",
    read: "workbench.deviceFiles.read",
    create: "workbench.deviceFiles.create",
  } as const;
  const label = t(labels[mode]);
  const deletionOperation = lastOperation?.actionId === deviceFilesDelete;
  const reportVisible = deletionOperation
    ? canDelete && mode === "directory"
    : canUse && selectionMode === mode;
  const current = reportVisible ? report : undefined;
  const unread = reportVisible && receipt?.issue ? receipt : undefined;
  useLayoutEffect(() => {
    if (!restorePath.current || work.busy) return;
    restorePath.current = false;
    if (document.activeElement === panel.current && !busy && !unread)
      pathField.current?.focus();
  }, [work.busy, busy, unread]);

  function selectSource(file: File | SelectedFileResource) {
    setSource(file);
    setConfirmed(false);
    setReceipt(undefined);
  }

  function editPath(value: string, nextMode = mode) {
    if (mode === "create") setConfirmed(false);
    setRejectedPath(false);
    setPath(value);
    setMode(nextMode);
    setOffset("0");
    setReceipt(undefined);
  }

  // 选词期间沿用已确认的查询与回执，取消输入不会重置偏移或新建确认。
  const pathDraft = useSingleLinePreedit(path, editPath);
  const offsetDraft = useSingleLinePreedit(offset, (value) => {
    setOffset(value);
    setReceipt(undefined);
  });
  const lengthDraft = useSingleLinePreedit(length, (value) => {
    setLength(value);
    setReceipt(undefined);
  });
  const composing =
    pathDraft.composing || offsetDraft.composing || lengthDraft.composing;
  const lock = composing ? keepComposition : undefined;

  function choosePath(value: string, nextMode: DeviceFilesMode) {
    editPath(value, nextMode);
    pathField.current?.focus();
  }

  function chooseSource() {
    if (!createSource || busy || composing || !canUse) return;
    if (createSource.kind === "browser") {
      fileInput.current?.click();
      return;
    }
    void work.run(async (signal) => {
      preparing.current = { signal, kind: "pick" };
      try {
        const file = await host.pickFile("source", signal);
        signal.throwIfAborted();
        if (file) selectSource(file);
      } finally {
        if (preparing.current?.signal === signal) preparing.current = null;
      }
    });
  }

  async function readSource(
    file: File | SelectedFileResource,
    size: number,
    signal: AbortSignal,
  ) {
    if (!("reference" in file)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal.throwIfAborted();
      if (bytes.length !== size)
        throw new ContractValidationError(
          "Selected device file source changed",
        );
      return bytesToBase64(bytes);
    }
    if (createSource?.kind !== "native")
      throw new ContractValidationError("Missing device file source access");
    const metadata = await createSource.readMetadata(file.reference, signal);
    signal.throwIfAborted();
    if (metadata.purpose !== "read_file" || metadata.length !== String(size))
      throw new ContractValidationError("Selected device file source changed");
    if (size === 0) return "";
    const bytes = await readVerifiedFile(
      file.reference,
      host.readFile,
      signal,
      {
        totalBytes: metadata.length,
        fingerprint: metadata.fingerprint,
      },
    );
    return bytesToBase64(bytes);
  }

  function start(selection: DeviceFilesRequest | undefined) {
    if (!selection || !target || disabled || busy || composing) return;
    if (!canUse || (selection.kind === "delete" ? !canDelete : !confirmed))
      return;
    if (selection.kind === "create" && !source) return;
    setConfirmed(false);
    setReceipt(undefined);
    void work.run(async (signal) => {
      const { kind, ...range } = selection;
      const actionId = deviceFileActions[kind];
      preparing.current = { signal, kind };
      let startEventSeq: string;
      let params: typeof range | { path: string; bytesBase64: string };
      try {
        if (selection.kind === "create" && source) {
          setPhase("source");
          const bytesBase64 = await readSource(
            source,
            selection.length,
            signal,
          );
          signal.throwIfAborted();
          params = { path: selection.path, bytesBase64 };
        } else params = range;
        setPhase(selection);
        startEventSeq = await readCursor(signal);
        signal.throwIfAborted();
      } finally {
        if (preparing.current?.signal === signal) {
          preparing.current = null;
          setPhase(undefined);
        }
      }
      continueRead.current = kind === "directory" || kind === "read";
      const accepted = await host.invoke(
        {
          actionId,
          target,
          expectedRevision: revision,
          executionMode: "independent",
          params: { ...params, startEventSeq, idleConfirmed: true },
        },
        signal,
      );
      signal.throwIfAborted();
      if (
        !matchesSessionOperation(accepted, target) ||
        accepted.actionId !== actionId
      )
        throw new ContractValidationError(
          "Device file operation identity changed",
        );
      setReceipt({ operation: accepted, selection });
      await readReceipt(accepted, selection, signal);
    });
  }

  // 重查只跟踪同一笔接纳和同一份报告，绝不重新发起设备命令。
  async function readReceipt(
    accepted: Operation,
    selection: DeviceFilesRequest,
    signal: AbortSignal,
  ) {
    let operation = accepted;
    try {
      if (isOperationActive(accepted.state)) {
        const settled = await host.waitForOperation(
          accepted,
          signal,
          "terminal",
        );
        signal.throwIfAborted();
        if (
          !matchesOperationUpdate(settled, accepted) ||
          isOperationActive(settled.state)
        )
          throw new ContractValidationError(
            "Device file operation identity changed",
          );
        operation = settled;
        if (!receipt?.issue && operation.state === "succeeded")
          setReceipt({ operation, selection });
      }
      if (operation.state !== "succeeded")
        return setReceipt({ operation, selection });
      const reference =
        operation.result?.kind === "reference"
          ? operation.result.value.resultRef
          : undefined;
      if (
        reference?.kind !== "plugin_result" ||
        reference.id !== operation.operationId ||
        reference.hostId !== operation.executionHostId
      )
        throw new ContractValidationError(
          "Device file result identity changed",
        );
      const content = await readVerifiedFile(reference, host.readFile, signal);
      const body: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(content),
      );
      const result = parseDeviceFilesReport(body, selection);
      signal.throwIfAborted();
      setReceipt({ operation, selection, report: result });
      if (continueRead.current)
        setConfirmed(result.kind !== "failed" || result.consoleRestored);
    } catch (reason) {
      if (signal.aborted) return;
      continueRead.current = false;
      setReceipt({
        operation,
        selection,
        issue: { code: nativeErrorCode(reason) },
      });
    }
  }

  function deleteConfirmed(confirmedPath: string) {
    if (confirmedPath !== pendingDeletion || busy || !canDelete) return;
    setPendingDeletion(undefined);
    start({
      kind: "delete",
      path: confirmedPath,
      confirmedPath,
      soleWriterConfirmed: true,
    });
  }

  const next =
    current?.kind === "directory" && current.nextOrdinal !== undefined
      ? {
          kind: "directory" as const,
          path: current.path,
          limit: directoryPageLimit,
          ordinal: current.nextOrdinal,
        }
      : current?.kind === "read" &&
          current.hasMore &&
          request?.kind === "read" &&
          current.offset + current.bytes.length + request.length <=
            maximumDevicePosition
        ? { ...request, offset: current.offset + current.bytes.length }
        : undefined;

  // 只按会话、请求和权限区分，普通接收更新不能打断同一次操作。
  const ready = confirmed && canUse && !busy && !composing;
  const pressScope = (selection: DeviceFilesRequest | undefined) =>
    JSON.stringify([target, selection, ready]);
  const checking = work.busy && lastOperation?.state === "succeeded" && !report;
  const showOperation =
    operation &&
    (operation !== lastOperation || !receipt?.issue) &&
    (active || (!report && operation.state !== "succeeded" && !work.error));
  const preparingDelete = typeof phase === "object" && phase.kind === "delete";
  const pinFeedback =
    mode === "create" ||
    preparingDelete ||
    (mode === "directory" && deletionOperation);
  function hostDetails(
    record: Operation | OperationSummary,
    describedBy: string,
  ) {
    return (
      <OperationDetails
        key={record.operationId}
        operation={record}
        text={operationText}
        label={t("workbench.deviceFiles.hostDetails")}
        describedBy={describedBy}
      >
        <dl className="workbench-capture-values">
          <div>
            <dt>{t("workbench.operationId")}</dt>
            <dd className="select-text font-mono">{record.operationId}</dd>
          </div>
        </dl>
      </OperationDetails>
    );
  }
  const feedback = (checking ||
    unread ||
    phase ||
    work.error ||
    showOperation ||
    current?.kind === "failed" ||
    current?.kind === "create" ||
    current?.kind === "delete") && (
    <div className="grid min-w-0 basis-full gap-1 wrap-anywhere">
      {phase && phase !== "interrupted" && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
          <p role="status" className="min-w-0" id={field + "-preparing"}>
            {preparingDelete && (
              <span className="block whitespace-break-spaces">
                {t("workbench.deviceFiles.deleteEntry", { name: phase.path })}
              </span>
            )}
            {phase === "source" ? (
              <>
                {t("workbench.deviceFiles.source")} · {t("common.loading")}
              </>
            ) : (
              t("workbench.fileProtocol.preparing")
            )}
          </p>
          <GuardedActionButton
            scope={phase === "source" ? phase : pressScope(phase)}
            size="sm"
            variant="outline"
            aria-describedby={field + "-preparing"}
            onClick={() => {
              panel.current?.focus({ preventScroll: true });
              restorePath.current = true;
              stopPreparation();
            }}
          >
            {t("common.cancel")}
          </GuardedActionButton>
        </div>
      )}
      {phase === "interrupted" && (
        <p role="status">{t("workbench.deviceFiles.command.not_sent")}</p>
      )}
      {work.error && <p role="alert">{work.error}</p>}
      {checking && !unread && (
        <p role="status">
          {t("workbench.receipt")} · {t("common.loading")}
        </p>
      )}
      {unread && (
        <div className="flex min-w-0 items-start gap-2">
          <p className="min-w-0 flex-1" role="alert" id={field + "-receipt"}>
            {t("workbench.unknown")} ·{" "}
            <code className="whitespace-break-spaces">
              {unread.selection.path}
            </code>
            <span className="block">
              {work.busy
                ? t("common.loading")
                : operationText.failure(unread.issue?.code)}
            </span>
          </p>
          {hostDetails(unread.operation, field + "-receipt")}
        </div>
      )}
      {showOperation && (
        <p role="status">
          {operationName(operation.actionId, operationText)} ·{" "}
          {operation.error
            ? operationText.failure(operation.error.code)
            : operationText.states[operation.state]}
        </p>
      )}
      {current?.kind === "failed" && (
        <p role="alert">
          {deletionOperation && (
            <>
              <code className="whitespace-break-spaces">
                {current.path}
              </code>{" "}
            </>
          )}
          {operationText.failure(current.errorCode)}{" "}
          {t(`workbench.deviceFiles.command.${current.commandStatus}`)}{" "}
          {t(
            current.consoleRestored
              ? "workbench.deviceFiles.restored"
              : "workbench.deviceFiles.consoleUnknown",
          )}
          {mode === "create" && current.commandStatus !== "not_sent" && (
            <> {t("workbench.deviceFiles.create.unverified")}</>
          )}
          {deletionOperation && current.commandStatus !== "not_sent" && (
            <> {t("workbench.deviceFiles.deleteCheck")}</>
          )}
        </p>
      )}
      {current?.kind === "create" && (
        <p role={current.status === "created" ? "status" : "alert"}>
          {current.status === "created"
            ? t("workbench.deviceFiles.create.created", {
                bytes: formatByteSize(String(current.bytes)),
              })
            : t(`workbench.deviceFiles.create.${current.status}`)}
        </p>
      )}
      {current?.kind === "delete" && (
        <p
          className="whitespace-break-spaces"
          role={
            current.status === "deleted" || current.status === "missing"
              ? "status"
              : "alert"
          }
        >
          {t(`workbench.deviceFiles.delete.${current.status}`, {
            path: current.path,
          })}
        </p>
      )}
    </div>
  );

  return (
    <div
      ref={panel}
      className="workbench-file-protocol grid min-w-0 gap-2"
      tabIndex={-1}
      onKeyDownCapture={guardControlActivation}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="min-w-0 wrap-anywhere font-medium">
          {props.destination ??
            (props.deviceName
              ? `MicroPython · ${props.deviceName}`
              : "MicroPython")}
        </p>
        <ToggleGroup
          type="single"
          value={mode}
          disabled={busy || composing}
          {...lock}
          aria-label={t("workbench.deviceFiles.tab")}
          onValueChange={(value) => {
            if (
              value === "directory" ||
              value === "read" ||
              (canCreate && value === "create")
            ) {
              setMode(value);
              setReceipt(undefined);
              if (value === "create") setConfirmed(false);
            }
          }}
        >
          <ToggleGroupItem value="directory">
            {t("workbench.deviceFiles.directory")}
          </ToggleGroupItem>
          <ToggleGroupItem value="read">
            {t("workbench.deviceFiles.fileRange")}
          </ToggleGroupItem>
          {canCreate && (
            <ToggleGroupItem value="create">
              {t("workbench.deviceFiles.newFile")}
            </ToggleGroupItem>
          )}
        </ToggleGroup>
      </div>
      {props.activity && (
        <div className="flex min-w-0 items-start gap-2 border-y py-1 wrap-anywhere">
          <div role="status" className="min-w-0 flex-1">
            <p className="font-medium" id={field + "-activity"}>
              {t("workbench.deviceFiles.activity", {
                action: operationName(props.activity.actionId, operationText),
                state: operationText.states[props.activity.state],
              })}
            </p>
            {(props.activity.actionId === deviceFilesDelete ||
              props.activity.actionId === deviceFilesCreate) && (
              <p className="text-muted-foreground">
                {t("workbench.deviceFiles.checkActivity")}
              </p>
            )}
          </div>
          {hostDetails(props.activity, field + "-activity")}
        </div>
      )}
      <div className="workbench-form-row">
        <label htmlFor={`${field}-path`}>
          {t("workbench.deviceFiles.path")}
        </label>
        <div className="flex min-w-0 gap-2">
          <SingleLineDraftInput
            type="text"
            id={`${field}-path`}
            ref={pathField}
            className="min-w-0 flex-1"
            {...pathDraft.input}
            disabled={busy}
            aria-invalid={rejectedPath || (path.length > 0 && !validPath)}
            aria-describedby={
              rejectedPath || (path && !validPath)
                ? field + "-path-error"
                : undefined
            }
            autoComplete="off"
            spellCheck={false}
            onRejected={() => {
              setRejectedPath(true);
              setConfirmed(false);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="h-[var(--workbench-control-size)]"
            disabled={
              busy || composing || !validDevicePath(path) || path === "/"
            }
            {...lock}
            onClick={() =>
              choosePath(
                path.slice(0, path.lastIndexOf("/")) || "/",
                "directory",
              )
            }
          >
            {t("workbench.deviceFiles.parent")}
          </Button>
        </div>
      </div>
      {mode === "read" && (
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${field}-offset`}>
              {t("workbench.deviceFiles.offset")}
            </label>
            <SingleTokenInput
              id={`${field}-offset`}
              aria-invalid={invalidOffset || exceedsEnd || undefined}
              aria-describedby={
                invalidOffset || exceedsEnd ? rangeHint : undefined
              }
              inputMode="numeric"
              {...offsetDraft.input}
              disabled={busy}
            />
          </div>
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${field}-length`}>
              {t("workbench.deviceFiles.length")}
            </label>
            <SingleTokenInput
              id={`${field}-length`}
              aria-invalid={invalidCount || exceedsEnd || undefined}
              aria-describedby={
                invalidCount || exceedsEnd ? rangeHint : undefined
              }
              inputMode="numeric"
              {...lengthDraft.input}
              disabled={busy}
            />
          </div>
        </div>
      )}
      {mode === "create" && (
        <div className="grid min-w-0 gap-1" {...lock}>
          {createSource?.kind === "browser" && canUse && !busy && (
            <input
              type="file"
              hidden
              ref={fileInput}
              onChange={(event) => {
                const file = event.currentTarget.files?.item(0);
                event.currentTarget.value = "";
                if (file && !busy && canUse) selectSource(file);
              }}
            />
          )}
          <WorkbenchFileField
            label={t("workbench.deviceFiles.source")}
            actionLabel={t("workbench.tools.selectSource")}
            filename={source?.name}
            ariaDisabled={busy || !canUse || composing}
            onChoose={chooseSource}
          />
          {sourceLength !== undefined && (
            <div className="workbench-form-row">
              <span>{t("workbench.tools.fileSize")}</span>
              <output>{formatByteSize(String(sourceLength))}</output>
            </div>
          )}
          <p className="text-muted-foreground">
            {t("workbench.deviceFiles.createHint")}
          </p>
          {source && !validSourceLength && (
            <p role="alert">{t("workbench.deviceFiles.sourceLimit")}</p>
          )}
        </div>
      )}
      {(rejectedPath || (path && !validPath)) && (
        <p
          id={field + "-path-error"}
          role="status"
          className="text-destructive"
        >
          {t(
            rejectedPath
              ? "workbench.deviceFiles.rejectedPath"
              : "workbench.deviceFiles.invalidPath",
          )}
        </p>
      )}
      {mode === "read" && rangeIssue && (
        <p id={rangeHint} role="status" className="text-destructive">
          {t("workbench.deviceFiles.invalidRange")}
        </p>
      )}
      <label
        htmlFor={`${field}-ready`}
        className="flex min-w-0 items-center gap-2"
        {...lock}
      >
        <Checkbox
          id={`${field}-ready`}
          checked={confirmed && canUse}
          disabled={busy || composing || !canUse || rejectedPath}
          onCheckedChange={(value) => {
            setPhase(undefined);
            setConfirmed(value === true);
          }}
        />
        {t("workbench.deviceFiles.idle")}
      </label>
      {!canUse && <p role="status">{t("workbench.deviceFiles.unavailable")}</p>}
      {!pinFeedback && feedback}
      {current?.kind === "directory" &&
        (current.entries.length ? (
          <ul className="divide-y border-y">
            {current.entries.map((entry, index) => {
              const entryPath = `${current.path === "/" ? "" : current.path}/${entry.name}`;
              return (
                <li
                  className="flex min-w-0 items-center gap-2 py-1"
                  key={`${entry.name}:${index}`}
                >
                  {entry.kind === "other" ? (
                    <span className="min-w-0 flex-1 break-all whitespace-break-spaces">
                      {entry.name}
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="!h-auto min-h-[var(--workbench-control-size)] min-w-0 flex-1 !justify-start break-all !whitespace-break-spaces !px-2 !py-1 text-left"
                      onClick={() =>
                        choosePath(
                          entryPath,
                          entry.kind === "directory" ? "directory" : "read",
                        )
                      }
                      disabled={busy || composing}
                      {...lock}
                    >
                      {entry.name}
                    </Button>
                  )}
                  <span className="shrink-0 text-muted-foreground">
                    {entry.kind === "file" && entry.size !== undefined
                      ? formatByteSize(entry.size)
                      : t(`workbench.deviceFiles.entry.${entry.kind}`)}
                  </span>
                  {entry.kind === "file" &&
                    canDelete &&
                    validDevicePath(entryPath) && (
                      <WorkbenchIconButton
                        label={t("workbench.deviceFiles.deleteEntry", {
                          name: entry.name,
                        })}
                        tooltip={t("workbench.deviceFiles.deleteTitle")}
                        className="shrink-0 self-center"
                        disabled={busy || composing}
                        {...lock}
                        onClick={() => setPendingDeletion(entryPath)}
                      >
                        <Trash2 aria-hidden="true" />
                      </WorkbenchIconButton>
                    )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status">{t("workbench.deviceFiles.emptyDirectory")}</p>
        ))}
      {current?.kind === "read" && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="shrink-0">
            {t("workbench.deviceFiles.range", {
              offset: current.offset,
              bytes: formatByteSize(String(current.bytes.length)),
            })}
          </p>
          {current.bytes.length > 0 && (
            <code className="min-w-0 basis-32 grow rounded-md border px-2 py-1 font-mono whitespace-pre-wrap break-all">
              {formatHex(current.bytes)}
            </code>
          )}
        </div>
      )}
      <div className="workbench-tool-footer">
        {pinFeedback && feedback}
        {unread && (
          <GuardedActionButton
            scope={unread.operation.operationId}
            size="sm"
            variant="outline"
            aria-describedby={field + "-receipt"}
            disabled={work.busy || !canUse || composing}
            {...lock}
            onClick={() => {
              panel.current?.focus({ preventScroll: true });
              restorePath.current = true;
              void work.run((signal) =>
                readReceipt(unread.operation, unread.selection, signal),
              );
            }}
          >
            {t("workbench.deviceFiles.refreshReceipt")}
          </GuardedActionButton>
        )}
        {next && (
          <GuardedActionButton
            scope={pressScope(next)}
            variant="outline"
            disabled={!ready}
            {...lock}
            onClick={() => {
              if (next.kind === "read") setOffset(String(next.offset));
              start(next);
            }}
          >
            {t(
              next.kind === "directory"
                ? "workbench.deviceFiles.nextPage"
                : "workbench.deviceFiles.nextRange",
            )}
          </GuardedActionButton>
        )}
        <GuardedActionButton
          scope={pressScope(request)}
          onClick={() => start(request)}
          disabled={!request || !ready}
          {...lock}
        >
          {label}
        </GuardedActionButton>
        {operation &&
          active &&
          operation.actionId !== deviceFilesCreate &&
          operation.actionId !== deviceFilesDelete && (
            <OperationActions
              operation={operation}
              watchActions={host.watchActions}
              labels={{
                operation: operationName(operation.actionId, operationText),
                cancel: t("workbench.cancel"),
                cancelRequested: operationText.states.cancel_requested,
              }}
              formatError={operationText.failure}
              onCancel={
                cancel ? (_, signal) => cancel(operation, signal) : undefined
              }
            />
          )}
      </div>
      {pendingDeletion && (
        <DeviceFileDeleteDialog
          key={JSON.stringify([target, pendingDeletion])}
          path={pendingDeletion}
          deviceName={props.deviceName || "MicroPython"}
          destination={props.destination}
          available={canDelete && canUse && !busy}
          t={t}
          onClose={() => setPendingDeletion(undefined)}
          onDelete={deleteConfirmed}
        />
      )}
    </div>
  );
}
