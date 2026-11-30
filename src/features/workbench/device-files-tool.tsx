import { useId, useMemo, useRef, useState } from "react";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { readVerifiedFile } from "@/lib/host-reader";
import { nativeErrorCode } from "@/lib/native-error";
import type { HostActionCheckInput } from "@/providers/host-context";
import {
  deviceFilesList,
  deviceFilesRead,
  devicePosition,
  deviceReadLimit,
  directoryPageLimit,
  maximumDevicePosition,
  parseDeviceFilesReport,
  validDevicePath,
  type DeviceFilesReport,
  type DeviceFilesRequest,
} from "./device-files-model";
import { type FileProtocolProps, sameSession } from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
import { OperationActions } from "./operation-actions";
import { useToolAction } from "./transfer-capture-actions";
import { isTransferActive } from "./transfer-progress";
import { useToolActionAvailability } from "./use-tool-action-availability";

export function DeviceFilesTool(
  props: FileProtocolProps & { deviceName: string },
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
  } = props;
  const field = useId();
  const pathField = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<DeviceFilesRequest["kind"]>("directory");
  const [path, setPath] = useState("/");
  const [offset, setOffset] = useState("0");
  const [length, setLength] = useState("256");
  const [confirmed, setConfirmed] = useState(false);
  const [lastOperation, setLastOperation] = useState<Operation>();
  const [report, setReport] = useState<DeviceFilesReport>();
  const work = useToolAction((cause) =>
    operationText.failure(nativeErrorCode(cause)),
  );
  const activeOperation = props.operations
    .filter(
      (entry) =>
        sameSession(entry, target) &&
        (entry.actionId === deviceFilesList ||
          entry.actionId === deviceFilesRead) &&
        isTransferActive(entry.state),
    )
    .at(-1);
  const operation = activeOperation ?? lastOperation;
  const active = operation && isTransferActive(operation.state);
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
    return inputs;
  }, [target, disabled]);
  const allowed = useToolActionAvailability(checks, host.watchActions);
  const canUse = allowed(checks[mode === "directory" ? 0 : 1]);
  const position = devicePosition(offset);
  const count = devicePosition(length);
  const validPath = validDevicePath(path) && (mode !== "read" || path !== "/");
  const request: DeviceFilesRequest | undefined = !validPath
    ? undefined
    : mode === "directory"
      ? { kind: "directory", path, ordinal: 0, limit: directoryPageLimit }
      : position !== undefined &&
          count !== undefined &&
          count >= 1 &&
          count <= deviceReadLimit &&
          position + count <= maximumDevicePosition
        ? { kind: "read", path, offset: position, length: count }
        : undefined;
  const label = t(
    mode === "directory"
      ? "workbench.deviceFiles.list"
      : "workbench.deviceFiles.read",
  );
  const current = canUse ? report : undefined;

  function editPath(value: string, nextMode = mode) {
    setPath(value);
    setMode(nextMode);
    setOffset("0");
    setReport(undefined);
  }

  function choosePath(value: string, nextMode: DeviceFilesRequest["kind"]) {
    editPath(value, nextMode);
    pathField.current?.focus();
  }

  function start(selection: DeviceFilesRequest | undefined) {
    if (!selection || !target || disabled || busy || !canUse || !confirmed)
      return;
    setConfirmed(false);
    setReport(undefined);
    setLastOperation(undefined);
    void work.run(async (signal) => {
      const startEventSeq = await readCursor(signal);
      signal.throwIfAborted();
      const { kind, ...range } = selection;
      const actionId = kind === "directory" ? deviceFilesList : deviceFilesRead;
      const accepted = await host.invoke(
        {
          actionId,
          target,
          expectedRevision: revision,
          executionMode: "independent",
          params: { ...range, startEventSeq, idleConfirmed: true },
        },
        signal,
      );
      signal.throwIfAborted();
      if (!sameSession(accepted, target) || accepted.actionId !== actionId)
        throw new ContractValidationError(
          "Device file operation identity changed",
        );
      setLastOperation(accepted);
      const settled = await host.waitForOperation(accepted, signal);
      signal.throwIfAborted();
      if (
        !sameSession(settled, target) ||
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
      setConfirmed(result.kind !== "failed" || result.consoleRestored);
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

  return (
    <div className="workbench-file-protocol grid min-w-0 gap-2">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2">
        <p className="min-w-0 wrap-anywhere font-medium">
          {props.deviceName
            ? `MicroPython · ${props.deviceName}`
            : "MicroPython"}
        </p>
        <ToggleGroup
          type="single"
          size="sm"
          spacing={1}
          value={mode}
          disabled={busy}
          aria-label={t("workbench.deviceFiles.tab")}
          onValueChange={(value) => {
            if (value === "directory" || value === "read") {
              setMode(value);
              setReport(undefined);
            }
          }}
        >
          <ToggleGroupItem value="directory">
            {t("workbench.deviceFiles.directory")}
          </ToggleGroupItem>
          <ToggleGroupItem value="read">
            {t("workbench.deviceFiles.fileRange")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="grid min-w-0 gap-1">
        <label htmlFor={`${field}-path`}>
          {t("workbench.deviceFiles.path")}
        </label>
        <div className="flex min-w-0 gap-2">
          <Input
            id={`${field}-path`}
            ref={pathField}
            className="min-w-0"
            value={path}
            disabled={busy}
            aria-invalid={path.length > 0 && !validPath}
            onChange={(event) => editPath(event.currentTarget.value)}
          />
          <Button
            type="button"
            variant="outline"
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
            <Input
              id={`${field}-offset`}
              inputMode="numeric"
              value={offset}
              disabled={busy}
              onChange={(event) => {
                setOffset(event.currentTarget.value);
                setReport(undefined);
              }}
            />
          </div>
          <div className="grid min-w-0 gap-1">
            <label htmlFor={`${field}-length`}>
              {t("workbench.deviceFiles.length")}
            </label>
            <Input
              id={`${field}-length`}
              inputMode="numeric"
              value={length}
              disabled={busy}
              onChange={(event) => {
                setLength(event.currentTarget.value);
                setReport(undefined);
              }}
            />
          </div>
        </div>
      )}
      {path && !validPath && (
        <p role="status">{t("workbench.deviceFiles.invalidPath")}</p>
      )}
      {mode === "read" && validPath && !request && (
        <p role="status">{t("workbench.deviceFiles.invalidRange")}</p>
      )}
      <label
        htmlFor={`${field}-ready`}
        className="flex min-w-0 items-center gap-2"
      >
        <Checkbox
          id={`${field}-ready`}
          checked={confirmed && canUse}
          disabled={busy || !canUse}
          onCheckedChange={(value) => setConfirmed(value === true)}
        />
        {t("workbench.deviceFiles.idle")}
      </label>
      {!canUse && <p role="status">{t("workbench.deviceFiles.unavailable")}</p>}
      {work.error && <p role="alert">{work.error}</p>}
      {operation && (active || !report) && (
        <p role="status">
          {operation.error
            ? operationText.failure(operation.error.code)
            : operationText.states[operation.state]}
        </p>
      )}
      {current?.kind === "failed" && (
        <p role="alert">
          {operationText.failure(current.errorCode)}{" "}
          {t(`workbench.deviceFiles.command.${current.commandStatus}`)}{" "}
          {t(
            current.consoleRestored
              ? "workbench.deviceFiles.restored"
              : "workbench.deviceFiles.consoleUnknown",
          )}
        </p>
      )}
      {current?.kind === "directory" &&
        (current.entries.length ? (
          <ul className="divide-y border-y">
            {current.entries.map((entry, index) => (
              <li
                className="flex min-w-0 items-baseline gap-2 py-1"
                key={`${entry.name}:${index}`}
              >
                {entry.kind === "other" ? (
                  <span className="min-w-0 flex-1 break-all">{entry.name}</span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-w-0 flex-1 !justify-start break-all whitespace-normal !px-2 text-left"
                    onClick={() =>
                      choosePath(
                        `${current.path === "/" ? "" : current.path}/${entry.name}`,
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
              </li>
            ))}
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
        {next && (
          <Button
            type="button"
            variant="outline"
            disabled={busy || !confirmed}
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
          </Button>
        )}
        <Button
          type="button"
          onClick={() => start(request)}
          disabled={!request || !confirmed || !canUse || busy}
        >
          {label}
        </Button>
        {operation && active && (
          <OperationActions
            operation={operation}
            watchActions={host.watchActions}
            labels={{
              operation: label,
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
    </div>
  );
}
