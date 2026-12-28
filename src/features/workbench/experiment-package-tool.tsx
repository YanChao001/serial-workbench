import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  ExperimentDependency,
  ExperimentExportParams,
  ExperimentInspection,
  ExperimentPackage,
  NodePackageId,
  NodePackageSummary,
  ObjectRef,
  OperationSummary,
  SessionSnapshot,
  WorkspaceDocumentResult,
} from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isOperationTerminal } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { HostConnection } from "@/lib/host-client";
import { nativeErrorText } from "@/lib/native-error";
import { reportClientError } from "@/lib/report-error";
import { saveTextExport } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { FolderOpen } from "lucide-react";
import { loadInstalledPlugins } from "../plugins/node-management";
import { pasteSeparatedLines } from "./single-line-paste";
import { WorkbenchFileField } from "./workbench-file-field";
import { operationStateText } from "./operation-text";
import { formatSerialLine } from "./serial-configuration";

const exportAction = "workspace.experiment.export";
const inspectAction = "workspace.experiment.inspect";
const maxArchiveBytes = 192 * 1024;
const maxSelection = 64;
const dependencyLabels = {
  matched: "workbench.experiment.matched",
  missing: "workbench.experiment.missing",
  changed: "workbench.experiment.changed",
  unavailable: "workbench.experiment.unavailable",
  other_host: "workbench.experiment.otherHost",
} as const satisfies Record<ExperimentDependency, string>;

interface Props {
  base: WorkspaceDocumentResult;
  connection: HostConnection;
  summaries: readonly OperationSummary[];
  sessions: readonly SessionSnapshot[];
  disabled: boolean;
  canSave: boolean;
  onSave: HostContextValue["saveWorkspace"];
  onAcknowledged: (result: WorkspaceDocumentResult) => void;
  pickRecording?: (
    signal: AbortSignal,
  ) => ReturnType<HostContextValue["pickFile"]>;
  onBack: () => void;
}

function toggle<T>(items: readonly T[], value: T) {
  return items.includes(value)
    ? items.filter((item) => item !== value)
    : [...items, value];
}

function recordingKey(reference: ObjectRef) {
  return JSON.stringify([
    reference.hostId,
    reference.kind,
    reference.id,
    reference.revision,
  ]);
}

export function ExperimentPackageTool({
  base,
  connection,
  summaries,
  sessions,
  disabled,
  canSave,
  onSave,
  onAcknowledged,
  pickRecording,
  onBack,
}: Props) {
  const { t } = useI18n();
  const stateText = operationStateText(t);
  const [mode, setMode] = useState<"export" | "import">("export");
  const [packages, setPackages] = useState<NodePackageSummary[]>();
  const [packagesError, setPackagesError] = useState<string>();
  const [parsers, setParsers] = useState<NodePackageId[]>([]);
  const [recordings, setRecordings] = useState<string[]>([]);
  const [pickedRecordings, setPickedRecordings] = useState<
    ReadonlyMap<
      string,
      {
        reference: ObjectRef;
        name: string;
      }
    >
  >(new Map());
  const [operations, setOperations] = useState<string[]>([]);
  const firmwareId = useId();
  const [firmware, setFirmware] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  function changeVersion(id: string, version: string) {
    setFirmware((current) => {
      const next = new Map(current);
      if (version) next.set(id, version);
      else next.delete(id);
      return next;
    });
  }
  const [exportPreview, setExportPreview] = useState<{
    value: ExperimentPackage;
    params: ExperimentExportParams;
  }>();
  const [file, setFile] = useState<File>();
  const [importPreview, setImportPreview] = useState<{
    result: ExperimentInspection;
    json: string;
    base: WorkspaceDocumentResult;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const request = useRef<AbortController | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const fileControl = useRef<HTMLInputElement>(null);
  const chooseFile = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const previewRegion = useRef<HTMLDivElement>(null);
  const document = base.document.value;

  useEffect(() => {
    first.current?.focus();
    return () => {
      const pending = request.current;
      request.current = null;
      pending?.abort();
    };
  }, []);
  useEffect(() => {
    let current = true;
    let unsubscribe: (() => void) | undefined;
    void connection
      .onCatalogChanged(() => {
        if (!current) return;
        request.current?.abort();
        setExportPreview(undefined);
        setImportPreview(undefined);
      })
      .then(
        (stop) => {
          if (current) unsubscribe = stop;
          else stop();
        },
        (reason: unknown) => {
          if (current)
            reportClientError(
              reason,
              "Experiment package catalog notifications",
            );
        },
      );
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [connection]);
  useEffect(() => {
    if (exportPreview || importPreview)
      previewRegion.current?.focus({ preventScroll: true });
  }, [exportPreview, importPreview]);
  useEffect(() => {
    if (mode !== "export" || disabled) return;
    const controller = new AbortController();
    void loadInstalledPlugins(connection, controller.signal, {
      parserOnly: true,
    }).then(
      ({ packages }) => {
        if (controller.signal.aborted) return;
        setPackages(packages.filter((item) => item.version !== undefined));
        setPackagesError(undefined);
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setPackages(undefined);
        setPackagesError(nativeErrorText(reason, t));
      },
    );
    return () => controller.abort();
  }, [connection, disabled, mode, t]);

  function clear() {
    setParsers([]);
    setRecordings([]);
    setOperations([]);
    setFirmware(new Map());
    setExportPreview(undefined);
    setFile(undefined);
    setImportPreview(undefined);
    setError(undefined);
  }

  useUnsavedWork({
    id: "experiment-package-" + base.scope.scopeId,
    label: t("workbench.experiment.title"),
    dirty:
      busy ||
      Boolean(
        file ||
        exportPreview ||
        parsers.length ||
        recordings.length ||
        operations.length ||
        firmware.size,
      ),
    discard: () => {
      request.current?.abort();
      setBusy(false);
      clear();
    },
  });

  const references = new Map<string, { reference: ObjectRef; name: string }>();
  for (const reference of document.captures) {
    if (
      reference.hostId !== base.scope.target.hostId ||
      (reference.kind !== "capture" && reference.kind !== "file") ||
      reference.revision === undefined
    )
      continue;
    const key = recordingKey(reference);
    if (!references.has(key)) {
      references.set(key, {
        reference,
        name: t("workbench.experiment.recordingNumber", {
          number: references.size + 1,
        }),
      });
    }
  }
  for (const [key, entry] of pickedRecordings) references.set(key, entry);
  const workspaceDevices = new Set(
    document.bindings
      .filter((item) => item.hostId === base.scope.target.hostId)
      .map((item) => item.deviceId),
  );
  const workspaceSessions = new Set(
    sessions
      .filter((item) => workspaceDevices.has(item.deviceId))
      .map((item) => item.sessionId),
  );
  const settledRuns = summaries.filter(
    (summary) =>
      summary.executionHostId === base.scope.target.hostId &&
      (summary.revealTarget.workspaceId === base.scope.target.id ||
        (summary.revealTarget.workspaceId === undefined &&
          workspaceSessions.has(
            summary.target.sessionId ?? summary.revealTarget.sessionId ?? "",
          ))) &&
      isOperationTerminal(summary.state),
  );
  const invalidVersions = document.bindings.map(({ bindingId }) => {
    const version = firmware.get(bindingId);
    return version !== undefined && !/^[a-z0-9_.+-]{1,64}$/i.test(version);
  });
  const firmwareInvalid = invalidVersions.some(Boolean);
  const exportCurrent =
    exportPreview?.params.workspaceRevision === base.document.revision;
  const importCurrent =
    importPreview?.base.document.revision === base.document.revision;
  const locked = busy || disabled;
  const confirmable = useRef<typeof importPreview>(undefined);
  useLayoutEffect(() => {
    confirmable.current =
      importCurrent && canSave && !disabled ? importPreview : undefined;
  }, [importCurrent, canSave, disabled, importPreview]);

  useEffect(() => {
    if (mode === "import" && error && !file && !locked)
      chooseFile.current?.focus();
  }, [mode, error, file, locked]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    try {
      await action(controller.signal);
    } catch (reason: unknown) {
      if (!controller.signal.aborted) setError(nativeErrorText(reason, t));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  async function readExport(
    params: ExperimentExportParams,
    signal: AbortSignal,
  ) {
    const result = await connection.client.query(
      connection.buildQuery(exportAction, base.scope.target, params),
      signal,
    );
    if (result.kind !== "experiment_package")
      throw new ContractValidationError();
    return result.value;
  }

  function previewExport() {
    if (firmwareInvalid) return;
    void run(async (signal) => {
      const configuration = document.bindings.flatMap((binding, index) => {
        const version = firmware.get(binding.bindingId);
        return version ? [{ binding: index + 1, version }] : [];
      });
      const params: ExperimentExportParams = {
        workspaceRevision: base.document.revision,
        parsers,
        recordings: recordings.flatMap((key) => {
          const entry = references.get(key);
          return entry ? [entry.reference] : [];
        }),
        operations: settledRuns
          .filter((item) => operations.includes(item.operationId))
          .map((item) => item.operationId),
        firmware: configuration,
      };
      const value = await readExport(params, signal);
      signal.throwIfAborted();
      setExportPreview({ value, params });
    });
  }

  function chooseRecording() {
    if (!pickRecording) return;
    void run(async (signal) => {
      const selected = await pickRecording(signal);
      signal.throwIfAborted();
      if (!selected) return;
      const key = recordingKey(selected.reference);
      setPickedRecordings((current) => new Map(current).set(key, selected));
      setRecordings((current) =>
        current.includes(key) ? current : [...current, key],
      );
    });
  }

  async function readPackage(
    selected: File,
    signal: AbortSignal,
    expected?: string,
  ) {
    const json = await selected.text().catch(() => undefined);
    signal.throwIfAborted();
    if (json === undefined || (expected !== undefined && json !== expected)) {
      setImportPreview(undefined);
      setFile(undefined);
      setError(t("workbench.experiment.fileChanged"));
      return;
    }
    return json;
  }

  function previewImport(selected: File) {
    setFile(selected);
    setImportPreview(undefined);
    void run(async (signal) => {
      if (selected.size > maxArchiveBytes) throw { code: "LIMIT_EXCEEDED" };
      const json = await readPackage(selected, signal);
      if (json === undefined) return;
      const result = await connection.client.query(
        connection.buildQuery(inspectAction, base.scope.target, { json }),
        signal,
      );
      signal.throwIfAborted();
      if (result.kind !== "experiment_inspection")
        throw new ContractValidationError();
      if (
        result.value.experiment.parsers.length !==
          result.value.parserStatus.length ||
        result.value.experiment.recordings.length !==
          result.value.recordingStatus.length
      )
        throw new ContractValidationError();
      setImportPreview({ result: result.value, base, json });
    });
  }

  function confirmImport() {
    if (!file || !importPreview || !importCurrent || !canSave) return;
    void run(async (signal) => {
      // 同名文件可能已被覆盖。重读期间工作区版本与授权也可能改变。
      const json = await readPackage(file, signal, importPreview.json);
      signal.throwIfAborted();
      if (json === undefined || confirmable.current !== importPreview) return;
      const result = await onSave(
        importPreview.base,
        {
          ...importPreview.result.experiment.workspace,
          name: importPreview.base.document.value.name,
          // 共享包中的录制仅用于依赖检查，本地关联沿用目标工作区的记录。
          captures: importPreview.base.document.value.captures,
        },
        signal,
      );
      signal.throwIfAborted();
      onAcknowledged(result);
      setFile(undefined);
      setImportPreview(undefined);
      setStatus(t("workbench.experiment.imported"));
    });
  }

  function saveExport() {
    if (!exportPreview || !exportCurrent) return;
    void run(async (signal) => {
      let value;
      try {
        value = await readExport(exportPreview.params, signal);
        signal.throwIfAborted();
      } catch (reason: unknown) {
        if (!signal.aborted) setExportPreview(undefined);
        throw reason;
      }
      const content = JSON.stringify(value);
      if (content !== JSON.stringify(exportPreview.value)) {
        setExportPreview({ value, params: exportPreview.params });
        setStatus(t("workbench.experiment.previewChanged"));
        return;
      }
      const fileName = await saveTextExport(
        t("workbench.experiment.fileName"),
        content,
      );
      signal.throwIfAborted();
      if (fileName !== null) {
        clear();
        setStatus(t("workbench.experiment.saved"));
      }
    });
  }

  return (
    <section
      onKeyDownCapture={guardControlActivation}
      className="workbench-workspace-editor workbench-experiment"
      aria-label={t("workbench.experiment.title")}
    >
      <div className="workbench-workspace-step-bar">
        <h2 className="workbench-workspace-step-title">
          {t("workbench.experiment.title")}
        </h2>
        <ToggleGroup
          type="single"
          aria-label={t("workbench.experiment.title")}
          value={mode}
          disabled={locked}
          onValueChange={(value) => {
            if (value === "export" || value === "import") setMode(value);
            setError(undefined);
            setStatus(undefined);
          }}
        >
          <ToggleGroupItem ref={first} value="export">
            {t("workbench.experiment.export")}
          </ToggleGroupItem>
          <ToggleGroupItem value="import">
            {t("workbench.experiment.import")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div
        className="workbench-workspace-content app-scroll-region"
        aria-busy={busy}
      >
        <p className="workbench-experiment-context">
          <span className="font-medium text-foreground">
            {document.name || t("workbench.experiment.unnamed")}
          </span>
          {mode === "import" && importCurrent && (
            <span id={noticeId}>
              {t(
                canSave
                  ? "workbench.experiment.replaceNotice"
                  : "workbench.experiment.readOnly",
              )}
            </span>
          )}
        </p>
        {mode === "export" ? (
          exportPreview && exportCurrent ? (
            <div tabIndex={-1} ref={previewRegion}>
              <ExperimentPreview
                value={exportPreview.value}
                packages={packages}
                recordings={references}
              />
            </div>
          ) : (
            <div className="workbench-experiment-columns">
              <section>
                <h3>{t("workbench.experiment.evidence")}</h3>

                <EvidenceOptions
                  title={t("workbench.experiment.parsers")}
                  options={
                    packages?.map((item) => ({
                      value: item.id,
                      label: item.displayName ?? item.id,
                    })) ?? []
                  }
                  hint={
                    packagesError ??
                    (packages
                      ? undefined
                      : t("workbench.experiment.loadingParsers"))
                  }
                  selected={parsers}
                  onChange={setParsers}
                  disabled={locked}
                />
                <EvidenceOptions
                  title={t("workbench.experiment.recordings")}
                  options={Array.from(references, ([value, item]) => ({
                    value,
                    label: item.name,
                  }))}
                  selected={recordings}
                  onChange={setRecordings}
                  disabled={locked}
                >
                  {pickRecording && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={chooseRecording}
                      disabled={locked || recordings.length >= maxSelection}
                    >
                      <FolderOpen aria-hidden="true" />
                      {t("workbench.experiment.chooseRecording")}
                    </Button>
                  )}
                </EvidenceOptions>
                <EvidenceOptions
                  title={t("workbench.experiment.runs")}
                  options={settledRuns.map((item) => ({
                    value: item.operationId,
                    label: (
                      <>
                        <code>{item.actionId}</code> {stateText[item.state]}
                      </>
                    ),
                  }))}
                  selected={operations}
                  onChange={setOperations}
                  disabled={locked}
                />
              </section>
              <section>
                <h3>{t("workbench.experiment.configuration")}</h3>
                {document.bindings.length === 0 ? (
                  <p className="text-muted-foreground">
                    {t("workbench.experiment.none")}
                  </p>
                ) : (
                  <div className="workbench-experiment-firmware">
                    <div
                      className="workbench-experiment-firmware-heading"
                      aria-hidden="true"
                    >
                      <span>{t("workbench.experiment.binding")}</span>
                      <span>{t("workbench.experiment.firmware")}</span>
                    </div>
                    <ul aria-label={t("workbench.experiment.binding")}>
                      {document.bindings.map((binding, index) => {
                        const issueId = invalidVersions[index]
                          ? firmwareId + "-" + index
                          : undefined;
                        const line = `${t("workbench.experiment.binding")} ${index + 1}`;
                        return (
                          <li key={binding.bindingId}>
                            <div className="workbench-experiment-line">
                              <span>{line}</span>
                              {binding.portName && (
                                <span>{binding.portName}</span>
                              )}
                              <code>
                                {formatSerialLine(binding.configuration)}
                              </code>
                            </div>
                            <Input
                              aria-label={`${t("workbench.experiment.firmware")} · ${line}`}
                              disabled={locked}
                              value={firmware.get(binding.bindingId) ?? ""}
                              placeholder="—"
                              spellCheck={false}
                              aria-invalid={!!issueId}
                              aria-describedby={issueId}
                              onPaste={(event) =>
                                pasteSeparatedLines(event, (version) =>
                                  changeVersion(binding.bindingId, version),
                                )
                              }
                              onChange={(event) =>
                                changeVersion(
                                  binding.bindingId,
                                  event.currentTarget.value,
                                )
                              }
                            />
                            {issueId && (
                              <p
                                role="alert"
                                id={issueId}
                                className="col-span-full text-sm text-destructive"
                              >
                                {t("workbench.experiment.invalidFirmware")}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>
            </div>
          )
        ) : (
          <div className="workbench-experiment-import">
            <WorkbenchFileField
              buttonRef={chooseFile}
              label={t("workbench.experiment.packageFile")}
              actionLabel={t("workbench.experiment.chooseFile")}
              filename={file?.name}
              placeholder={t("workbench.experiment.noFile")}
              disabled={locked}
              onChoose={() => fileControl.current?.click()}
            />
            <input
              ref={fileControl}
              hidden
              type="file"
              accept=".json,application/json"
              disabled={locked}
              onChange={(event) => {
                const selected = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (selected) previewImport(selected);
              }}
            />
            {importPreview && (
              <div tabIndex={-1} ref={previewRegion}>
                <ExperimentPreview
                  value={importPreview.result.experiment}
                  inspection={importPreview.result}
                  packages={packages}
                  recordings={references}
                />
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="workbench-error">
            {error}
          </p>
        )}
        {status && <p role="status">{status}</p>}
        {((importPreview && !importCurrent && mode === "import") ||
          (exportPreview && !exportCurrent && mode === "export")) && (
          <p role="status">{t("workbench.experiment.revisionChanged")}</p>
        )}
      </div>
      <footer className="workbench-workspace-actions">
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onBack}
        >
          {t("workbench.experiment.back")}
        </Button>
        <div className="workbench-workspace-draft-actions">
          {mode === "export" &&
            (exportPreview && exportCurrent ? (
              <>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  disabled={locked}
                  onClick={() => setExportPreview(undefined)}
                >
                  {t("workbench.experiment.editSelection")}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  disabled={locked}
                  onClick={saveExport}
                >
                  {t("workbench.experiment.save")}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                type="button"
                disabled={locked || firmwareInvalid}
                onClick={previewExport}
              >
                {t("workbench.experiment.preview")}
              </Button>
            ))}
          {mode === "import" &&
            (importCurrent ? (
              <Button
                size="sm"
                type="button"
                disabled={locked || !canSave}
                key="confirm-import"
                aria-describedby={noticeId}
                onClick={confirmImport}
              >
                {t("workbench.experiment.confirmImport")}
              </Button>
            ) : (
              <Button
                size="sm"
                type="button"
                key="preview-import"
                disabled={locked || !file}
                onClick={() => {
                  if (file) previewImport(file);
                }}
              >
                {t("workbench.experiment.inspect")}
              </Button>
            ))}
        </div>
      </footer>
    </section>
  );
}

function EvidenceOptions<T extends string>({
  title,
  options,
  hint,
  selected,
  onChange,
  disabled,
  children,
}: {
  title: string;
  options: readonly { value: T; label: ReactNode }[];
  hint?: string;
  selected: readonly T[];
  onChange: (next: T[]) => void;
  disabled: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const { t } = useI18n();
  return (
    <fieldset disabled={disabled} className="workbench-experiment-picks">
      <legend>{title}</legend>
      {hint && <p role="status">{hint}</p>}
      {options.length === 0 && !hint && (
        <p className="text-muted-foreground">
          {t("workbench.experiment.none")}
        </p>
      )}
      {options.map(({ value, label }, index) => {
        const control = id + "-" + index;
        const checked = selected.includes(value);
        return (
          <div className="workbench-experiment-option" key={value}>
            <Checkbox
              id={control}
              checked={checked}
              disabled={
                disabled || (selected.length >= maxSelection && !checked)
              }
              onCheckedChange={() => onChange(toggle(selected, value))}
            />
            <label htmlFor={control}>{label}</label>
          </div>
        );
      })}
      {children}
    </fieldset>
  );
}

function ExperimentPreview({
  value,
  inspection,
  packages,
  recordings,
}: {
  value: ExperimentPackage;
  inspection?: ExperimentInspection;
  packages?: readonly NodePackageSummary[];
  recordings: ReadonlyMap<string, { name: string }>;
}) {
  const { t } = useI18n();
  const stateText = operationStateText(t);
  return (
    <div className="workbench-experiment-columns">
      <section>
        <h3>{t("workbench.experiment.configuration")}</h3>
        <p>
          {t("workbench.experiment.views")}{" "}
          <code>{value.workspace.views.length}</code>
        </p>
        <ul>
          {value.workspace.bindings.map((binding, index) => (
            <li key={binding.bindingId}>
              {t("workbench.experiment.binding")} {index + 1}{" "}
              <code>{formatSerialLine(binding.configuration)}</code>
              {inspection && <span> {t("workbench.experiment.rebind")}</span>}
            </li>
          ))}
        </ul>
        {value.firmware.length > 0 && (
          <>
            <h3>{t("workbench.experiment.firmware")}</h3>
            <ul>
              {value.firmware.map((item) => (
                <li key={item.binding}>
                  {t("workbench.experiment.binding")} {item.binding}{" "}
                  <code>{item.version}</code>
                  {inspection && (
                    <span> {t("workbench.experiment.verifyFirmware")}</span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section>
        <h3>
          {t(
            inspection
              ? "workbench.experiment.dependencies"
              : "workbench.experiment.evidence",
          )}
        </h3>
        <ul>
          {value.parsers.map((item, index) => (
            <li key={item.id}>
              <span>
                {packages?.find((entry) => entry.id === item.id)?.displayName ??
                  item.id}{" "}
                {item.version}
              </span>
              {inspection && (
                <span>
                  {" "}
                  {t(dependencyLabels[inspection.parserStatus[index]!])}
                </span>
              )}
            </li>
          ))}
          {value.recordings.map((item, index) => (
            <li key={recordingKey(item.reference)}>
              <span>
                {recordings.get(recordingKey(item.reference))?.name ??
                  t("workbench.experiment.recordingNumber", {
                    number: index + 1,
                  })}
              </span>
              {inspection && (
                <span>
                  {" "}
                  {t(dependencyLabels[inspection.recordingStatus[index]!])}
                </span>
              )}
            </li>
          ))}
          {value.runs.map((item, index) => (
            <li key={index}>
              <code>{item.actionId}</code> {stateText[item.state]}{" "}
              <time dateTime={item.settledAt}>{item.settledAt}</time>
            </li>
          ))}
        </ul>
        {value.parsers.length + value.recordings.length + value.runs.length ===
          0 && <p>{t("workbench.experiment.none")}</p>}
        {!inspection && <p>{t("workbench.experiment.redactions")}</p>}
      </section>
    </div>
  );
}
