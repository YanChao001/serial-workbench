import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  ContractValidationError,
  type Operation,
  type OperationSummary,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { matchesSessionOperation } from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { WorkbenchFileField } from "./workbench-file-field";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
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

type CreateSourceAccess =
  | { kind: "browser" }
  | { kind: "native"; readMetadata: HostContextValue["fileMetadata"] };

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
  const [lastOperation, setLastOperation] = useState<Operation>();
  const [report, setReport] = useState<DeviceFilesReport>();
  const work = useToolAction((cause) =>
    operationText.failure(nativeErrorCode(cause)),
  );
  const activeOperation = props.operations
    .filter(
      (entry) =>
        matchesSessionOperation(entry, target) &&
        isDeviceFileAction(entry.actionId) &&
        isOperationActive(entry.state),
    )
    .at(-1);
  const operation = activeOperation ?? lastOperation;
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
  // 读取源文件或 RX 游标期间撤权，即使随即恢复也不能提交旧请求。
  const [interrupted, setInterrupted] = useState(false);
  const preparing = useRef<DeviceFilesRequest | undefined>(undefined);
  useLayoutEffect(() => {
    if (
      !canUse ||
      mode !== selectionMode ||
      active ||
      (preparing.current?.kind === "delete" && !canDelete)
    )
      preparing.current = undefined;
  }, [canUse, canDelete, active, mode, selectionMode]);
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

  function selectSource(file: File | SelectedFileResource) {
    setSource(file);
    setConfirmed(false);
    setReport(undefined);
  }

  function editPath(value: string, nextMode = mode) {
    if (mode === "create") setConfirmed(false);
    setRejectedPath(false);
    setPath(value);
    setMode(nextMode);
    setOffset("0");
    setReport(undefined);
  }

  function choosePath(value: string, nextMode: DeviceFilesMode) {
    editPath(value, nextMode);
    pathField.current?.focus();
  }

  function chooseSource() {
    if (!createSource || busy || !canUse) return;
    if (createSource.kind === "browser") {
      fileInput.current?.click();
      return;
    }
    void work.run(async (signal) => {
      const file = await host.pickFile("source", signal);
      signal.throwIfAborted();
      if (file) selectSource(file);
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
    if (!selection || !target || disabled || busy) return;
    if (!canUse || (selection.kind === "delete" ? !canDelete : !confirmed))
      return;
    if (selection.kind === "create" && !source) return;
    setConfirmed(false);
    setInterrupted(false);
    setReport(undefined);
    setLastOperation(undefined);
    void work.run(async (signal) => {
      preparing.current = selection;
      const { kind, ...range } = selection;
      const actionId = deviceFileActions[kind];
      const params =
        selection.kind === "create" && source
          ? {
              path: selection.path,
              bytesBase64: await readSource(source, selection.length, signal),
            }
          : range;
      if (preparing.current !== selection) return setInterrupted(true);
      const startEventSeq = await readCursor(signal);
      signal.throwIfAborted();
      if (preparing.current !== selection) return setInterrupted(true);
      preparing.current = undefined;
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
      setLastOperation(accepted);
      const settled = await host.waitForOperation(accepted, signal);
      signal.throwIfAborted();
      if (
        !matchesSessionOperation(settled, target) ||
        settled.operationId !== accepted.operationId ||
        settled.actionId !== actionId
      )
        throw new ContractValidationError(
          "Device file operation identity changed",
        );
      setLastOperation(settled);
      if (settled.state !== "succeeded") return;
      const reference =
        settled.result?.kind === "reference"
          ? settled.result.value.resultRef
          : undefined;
      if (
        reference?.kind !== "plugin_result" ||
        reference.id !== settled.operationId ||
        reference.hostId !== target.hostId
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
      setReport(result);
      if (kind === "directory" || kind === "read")
        setConfirmed(result.kind !== "failed" || result.consoleRestored);
    });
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
  const ready = confirmed && canUse && !busy;
  const pressScope = (selection: DeviceFilesRequest | undefined) =>
    JSON.stringify([target, selection, ready]);
  const showOperation =
    operation &&
    (active || (!report && operation.state !== "succeeded" && !work.error));
  const pinFeedback =
    mode === "create" || (mode === "directory" && deletionOperation);
  const feedback = (interrupted ||
    work.error ||
    showOperation ||
    current?.kind === "failed" ||
    current?.kind === "create" ||
    current?.kind === "delete") && (
    <div className="grid min-w-0 basis-full gap-1 wrap-anywhere">
      {interrupted && (
        <p role="status">{t("workbench.deviceFiles.command.not_sent")}</p>
      )}
      {work.error && <p role="alert">{work.error}</p>}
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
          disabled={busy}
          aria-label={t("workbench.deviceFiles.tab")}
          onValueChange={(value) => {
            if (
              value === "directory" ||
              value === "read" ||
              (canCreate && value === "create")
            ) {
              setMode(value);
              setReport(undefined);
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
        <div className="min-w-0 border-y py-1 wrap-anywhere" role="status">
          <p>
            {t("workbench.deviceFiles.activity", {
              action: operationName(props.activity.actionId, operationText),
              state: operationText.states[props.activity.state],
            })}
          </p>
          <span className="font-mono text-xs select-text text-muted-foreground">
            {props.activity.operationId}
          </span>
          {(props.activity.actionId === deviceFilesDelete ||
            props.activity.actionId === deviceFilesCreate) && (
            <p className="text-muted-foreground">
              {t("workbench.deviceFiles.checkActivity")}
            </p>
          )}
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
            value={path}
            disabled={busy}
            aria-invalid={rejectedPath || (path.length > 0 && !validPath)}
            aria-describedby={
              rejectedPath || (path && !validPath)
                ? field + "-path-error"
                : undefined
            }
            autoComplete="off"
            spellCheck={false}
            onValueChange={editPath}
            onRejected={() => {
              setRejectedPath(true);
              setConfirmed(false);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="h-[var(--workbench-control-size)]"
            disabled={busy || !validDevicePath(path) || path === "/"}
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
              value={offset}
              disabled={busy}
              onValueChange={(value) => {
                setOffset(value);
                setReport(undefined);
              }}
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
              value={length}
              disabled={busy}
              onValueChange={(value) => {
                setLength(value);
                setReport(undefined);
              }}
            />
          </div>
        </div>
      )}
      {mode === "create" && (
        <div className="grid min-w-0 gap-1">
          {createSource?.kind === "browser" && (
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
            ariaDisabled={busy || !canUse}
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
      >
        <Checkbox
          id={`${field}-ready`}
          checked={confirmed && canUse}
          disabled={busy || !canUse || rejectedPath}
          onCheckedChange={(value) => {
            setInterrupted(false);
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
                      disabled={busy}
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
                        disabled={busy}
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
        {next && (
          <GuardedActionButton
            scope={pressScope(next)}
            variant="outline"
            disabled={!ready}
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
