import { RuleTaskObservationsContext } from "./rule-task-observations";
import { readNextEventSeq } from "@/lib/host-stream-cursor";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router-dom";
import {
  ContractValidationError,
  defaults,
  type SerialConfiguration,
} from "@serial-workbench/contracts";
import type {
  CaptureRedactionPreviewParams,
  Operation,
  WorkspaceDocument,
  WorkspaceDocumentResult,
  Target,
} from "@serial-workbench/contracts";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import {
  RecordedReply,
  atStateAction,
  scpiIdentityAction,
  scpiMeasurementAction,
} from "./instrument-identity";
import { LogDiagnoses } from "./log-diagnoses";
import { useI18n } from "@/providers/i18n";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { isRecord } from "@/lib/settings-model";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { streamSourceKey } from "@/lib/stream-source";
import { stateScopeKey } from "@/lib/host-scope";
import { connectionSummary, hasSerialSettings } from "./connection-transport";
import { SerialConfigurationFields } from "./serial-configuration-fields";
import { validSerialConfiguration } from "./serial-configuration";
import { Button } from "@/components/ui/button";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { baudTrialAction } from "./baud-trial";
import { SessionIdentity } from "./session-identity";
import { SessionControls } from "./session-controls";
import { MissingPortGuide } from "./missing-port-guide";
import { DeviceLibrary } from "./device-library";
import { VirtualSerialPairsPanel } from "./virtual-serial-pairs-panel";
import { WorkspacePicker } from "./workspace-picker";
import { WorkspaceStartup } from "./workspace-startup";
import {
  addDeviceView,
  enrichWorkspacePorts,
  sameWorkspace,
} from "./workspace-model";
import { resolveViewDevice } from "./view-device";
import { connectionKey } from "@/lib/client-connection-defaults";
import {
  sessionToolKey,
  useToolDevice,
  useWorkbenchToolAccess,
} from "./use-workbench-tool-access";
import { UartWaveformTool } from "./uart-waveform-tool";
import { baudSyncAction, waveformActions } from "./uart-waveform-model";
import type { CommandSequenceDraft } from "./command-sequence-tool";
import {
  builtinCommandSequenceAction,
  commandSequenceAction,
  readWritableAutomationSession,
  readAutomationSession,
  verifyAutomationSession,
} from "./sequence-workbench-model";
import { canWriteSession } from "./session-write";
import { isScheduledTool } from "./use-schedule-admission";
import { RepeatSendTool } from "./repeat-send-tool";
import { CalendarScheduleTool } from "./calendar-schedule-tool";
import { calendarActionIds } from "./calendar-tool-model";
import { CalendarTaskMemoryContext } from "./calendar-task-memory";
import { builtinRepeatSendAction, repeatSendAction } from "./repeat-send-model";
import { ProtocolFieldsTool } from "./protocol-fields-tool";
import {
  frameCodecsFor,
  protocolLearningActionFor,
  supportsModbusSlave,
} from "./framing-action";
import {
  modbusStartEventSeq,
  modbusTimelineAction,
} from "./modbus-timeline-model";
import { workbenchToolLabels } from "./tool-labels";
import { WorkbenchNotice } from "./workbench-notice";

import { ruleActionIds } from "./rule-trigger-model";
import { loopbackAction, LoopbackTool } from "./loopback-tool";
import { CharacterRemapTool } from "./character-remap-tool";
import type { WorkbenchTool, WorkbenchToolContext } from "./workspace-layout";

const CaptureTools = lazy(async () => ({
  default: (await import("./capture-tools")).CaptureTools,
}));
const DiagnosticPanel = lazy(async () => ({
  default: (await import("./diagnostic-panel")).DiagnosticPanel,
}));
const FramingTool = lazy(async () => ({
  default: (await import("./framing-tool")).FramingTool,
}));
const WorkspaceEditor = lazy(async () => ({
  default: (await import("./workspace-editor")).WorkspaceEditor,
}));
const CommandSequenceTool = lazy(async () => ({
  default: (await import("./command-sequence-tool")).CommandSequenceTool,
}));
const TestSuiteTool = lazy(async () => ({
  default: (await import("./test-suite-tool")).TestSuiteTool,
}));
const RuleTriggerTool = lazy(async () => ({
  default: (await import("./rule-trigger-tool")).RuleTriggerTool,
}));
const TrustedScriptTool = lazy(() => import("./trusted-script-tool"));
const SessionTemplateTool = lazy(() => import("./session-template-tool"));
const ConnectionSequenceTool = lazy(() => import("./connection-sequence-tool"));
const SerialBridgeTool = lazy(() => import("./serial-bridge-tool"));
const BroadcastSendTool = lazy(() => import("./broadcast-send-tool"));
const ReplayTransmitTool = lazy(() => import("./replay-transmit-tool"));
const OfflineFixtureTool = lazy(() => import("./offline-fixture-tool"));
const ExperimentPackageTool = lazy(async () => ({
  default: (await import("./experiment-package-tool")).ExperimentPackageTool,
}));

/** Owns no Host projection: tool components keep their drafts and Host owns receipts. */
export function WorkbenchTools({
  tool,
  context,
  host,
  base,
  draft,
  onChange,
  onAcknowledged,
  onLoaded,
  onCancelOperation,
}: {
  tool: Exclude<WorkbenchTool, "transfer">;
  context: WorkbenchToolContext;
  host: HostContextValue;
  base?: WorkspaceDocumentResult;
  draft?: WorkspaceDocument;
  onChange: (value: WorkspaceDocument, expected?: WorkspaceDocument) => void;
  onAcknowledged: (result: WorkspaceDocumentResult) => void;
  onLoaded: (result: WorkspaceDocumentResult) => void;
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<void>;
}) {
  const { t } = useI18n();
  const labels = useMemo(() => workbenchToolLabels(t), [t]);
  const calendarTasks = useContext(CalendarTaskMemoryContext);
  const ruleTasks = useContext(RuleTaskObservationsContext);
  const writeWaitLabels = {
    title: t("workbench.tools.writeWaitMode"),
    automatic: t("workbench.tools.writeWaitAutomatic"),
    fixed: t("workbench.tools.writeWaitFixed"),
  };
  const {
    value: recent,
    loading: recentLoading,
    error: recentError,
    attempt: recentReload,
    retry: retryRecent,
  } = context.recentConnections;
  const [busy, setBusy] = useState(false);
  const [sequenceDraft, setSequenceDraft] = useState<CommandSequenceDraft>({
    definition:
      tool === "commandSequence"
        ? (context.sequenceRecording?.definition ?? "")
        : "",
    saved: "",
  });
  const ready = host.state.status === "ready";
  const { hostId, kind, id, sessionId, sessionEpoch } = context.target ?? {};
  const captureEligible = Boolean(
    context.target &&
    context.session?.state === "open" &&
    !context.session.readOnly &&
    !context.isReplay,
  );
  // Sibling authorization invalidation rerenders the parent; equal session values keep this observation mounted.
  const captureSessionRefs = useMemo<Target[]>(() => {
    if (
      !captureEligible ||
      hostId === undefined ||
      kind === undefined ||
      id === undefined
    )
      return [];
    return [
      {
        hostId,
        kind,
        id,
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(sessionEpoch === undefined ? {} : { sessionEpoch }),
      },
    ];
  }, [captureEligible, hostId, kind, id, sessionId, sessionEpoch]);
  const { attachmentKey, requireAllowed, invoke, watchActions } =
    useWorkbenchToolAccess(host);
  const idleDevice =
    tool === "parameters" && !context.session
      ? context.connectionDevice
      : undefined;
  const { device: sourceDevice, label: sourceName } = useToolDevice(
    host,
    idleDevice?.hostId ?? hostId,
    idleDevice?.deviceId ?? context.session?.deviceId,
  );
  const documentKey = JSON.stringify([
    attachmentKey,
    stateScopeKey(base?.scope),
  ]);
  const [experimentKey, setExperimentKey] = useState<string>();
  const workspaceFileActionsButton = useRef<HTMLButtonElement>(null);
  const returnFromExperiment = useRef(false);
  useEffect(() => {
    if (experimentKey === undefined && returnFromExperiment.current) {
      returnFromExperiment.current = false;
      workspaceFileActionsButton.current?.focus();
    }
  }, [experimentKey]);
  const materialized = useRef<string | undefined>(undefined);
  const workingSnapshot = useRef<
    { key: string; value: WorkspaceDocument } | undefined
  >(undefined);
  if (
    tool === "workspace" &&
    base &&
    materialized.current !== documentKey &&
    workingSnapshot.current?.key !== documentKey
  ) {
    const current = context.snapshotWorkspace?.(true);
    if (current) workingSnapshot.current = { key: documentKey, value: current };
  }
  const editorDocument =
    materialized.current !== documentKey &&
    workingSnapshot.current?.key === documentKey
      ? workingSnapshot.current.value
      : draft;
  useEffect(() => {
    if (tool !== "workspace" || !base || materialized.current === documentKey)
      return;
    const current =
      workingSnapshot.current?.key === documentKey
        ? workingSnapshot.current.value
        : context.snapshotWorkspace?.(true);
    if (!current) return;
    materialized.current = documentKey;
    if (!sameWorkspace(current, draft ?? base.document.value))
      onChange(current);
  }, [tool, base, documentKey, context, draft, onChange]);
  const call = (
    actionId: string,
    target: Target,
    params: HostInvocation["params"],
    signal?: AbortSignal,
  ) =>
    invoke({ actionId, target, params, executionMode: "independent" }, signal);
  const refTarget = (ref: {
    hostId: string;
    kind: string;
    id: string;
  }): Target => ({ hostId: ref.hostId, kind: ref.kind, id: ref.id });
  const catalog = host.state.catalog;
  const connection = host.connection;
  const readQueue = useCallback(
    async (target: Target, signal: AbortSignal) => {
      if (!connection || connection.attachment.hostId !== target.hostId)
        throw new Error("HOST_UNAVAILABLE");
      const result = await connection.client.query(
        connection.buildQuery("tx.queueStatus", target, {}),
        signal,
      );
      signal.throwIfAborted();
      if (result.kind !== "queue") throw new ContractValidationError();
      return result.value;
    },
    [connection],
  );
  const previewRedaction = useCallback(
    async (params: CaptureRedactionPreviewParams, signal: AbortSignal) => {
      if (!connection) throw new Error("HOST_UNAVAILABLE");
      const result = await connection.client.query(
        connection.buildQuery(
          "capture.redactionPreview",
          connection.hostTarget,
          params,
        ),
        signal,
      );
      signal.throwIfAborted();
      if (result.kind !== "capture_redaction_preview")
        throw new ContractValidationError();
      return result.value;
    },
    [connection],
  );
  const hasModbusSlave = supportsModbusSlave(catalog);
  function protocolSessionAccess(allowReadOnly = false) {
    const target = context.target;
    if (
      !ready ||
      !target?.sessionId ||
      !target.sessionEpoch ||
      context.isReplay ||
      context.session?.state !== "open" ||
      (!allowReadOnly && context.session.readOnly)
    )
      return undefined;
    return {
      target,
      configurationRevision: context.session.configurationRevision,
      startEventSeq: modbusStartEventSeq(context.items, target),
      invoke,
      waitForOperation: host.waitForOperation,
      readFile: host.readFile,
    };
  }
  function slaveAccess(session: ReturnType<typeof protocolSessionAccess>) {
    if (!session || context.session?.readOnly) return;
    return {
      ...session,
      sourceName: sourceName ?? context.session?.deviceId,
      invoke: host.invoke,
      requireAllowed,
      available: hasModbusSlave,
      onReport: context.slaveSummary?.publish,
      cancel: onCancelOperation,
    };
  }
  if (tool === "characterRemap" && context.characterRemap) {
    return <CharacterRemapTool {...context.characterRemap} />;
  }
  if (tool === "broadcastSend" && context.broadcastMemory) {
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <BroadcastSendTool
          key={attachmentKey}
          host={host}
          scope={attachmentKey}
          memory={context.broadcastMemory}
          revoked={context.broadcastReadDenied ? context.target : undefined}
          draftBytes={context.draftBytes}
        />
      </Suspense>
    );
  }
  if (tool === "connectionSequence" && context.connectionSequence) {
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <ConnectionSequenceTool
          key={JSON.stringify([
            attachmentKey,
            context.configurationKey,
            context.revealedOperationId,
          ])}
          host={host}
          configuration={context.configuration}
          revealedOperationId={context.revealedOperationId}
          returnToActivity={context.returnToActivity}
          device={context.connectionSequence.device}
          canOpen={context.connectionSequence.canOpen}
          beforeInspect={context.beforeReplace}
          inspectSession={context.connectionSequence.inspectSession}
        />
      </Suspense>
    );
  }
  if (tool === "serialBridge") {
    const target = context.target;
    const manage = host.manageSerialBridge;
    if (!target || !manage || context.session?.state !== "open") {
      return <p role="status">{t("serialBridge.closedPort")}</p>;
    }
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <SerialBridgeTool
          key={JSON.stringify([attachmentKey, target.id, target.sessionEpoch])}
          target={target}
          port={sourceName}
          sessions={host.state.sessions}
          devices={host.state.devices}
          manage={manage}
          takeover={host.takeover}
        />
      </Suspense>
    );
  }
  if (tool === "sessionTemplates" && context.templateConnection) {
    const sessionAccess = protocolSessionAccess();
    return (
      <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
        <SessionTemplateTool
          key={JSON.stringify([attachmentKey, context.configurationKey])}
          connection={context.templateConnection}
          configuration={context.configuration}
          session={context.session}
          error={
            context.openError?.deviceId ===
            context.templateConnection.device?.deviceId
              ? context.openError?.message
              : undefined
          }
          modbusAvailable={hasModbusSlave}
          modbusAccess={slaveAccess(sessionAccess)}
          beforeReplace={context.beforeReplace}
        />
      </Suspense>
    );
  }
  if (tool === "controls" && !context.session) return null;
  if (tool === "parameters" || tool === "controls") {
    const portName = sourceName;
    const summaryDevice = context.session ? sourceDevice : idleDevice;
    return (
      <>
        {(context.session || context.connectionDevice) && (
          <div className="mb-2 max-h-[24dvh] shrink-0 overflow-y-auto text-xs wrap-anywhere">
            {idleDevice && (
              <bdi className="font-medium select-text">
                {portName || idleDevice.deviceId}
              </bdi>
            )}
            {context.session && (
              <div className="flex flex-wrap items-baseline gap-x-3">
                <bdi className="font-medium select-text">
                  {portName || context.session.deviceId}
                </bdi>
                {context.target?.sessionId === context.session.sessionId &&
                  context.target.sessionEpoch ===
                    context.session.sessionEpoch && (
                    <SessionIdentity target={context.target} />
                  )}
              </div>
            )}
            {summaryDevice && (!context.session || tool === "controls") && (
              <p className="text-muted-foreground">
                {connectionSummary(
                  summaryDevice,
                  context.session,
                  context.configuration,
                  t,
                )}
              </p>
            )}
          </div>
        )}
        {context.session ? (
          <SessionControls
            portName={portName}
            baudTrial={
              tool === "parameters" &&
              connection &&
              !context.isReplay &&
              hasSerialSettings(sourceDevice) &&
              catalog.some(
                (spec) =>
                  spec.actionId === baudTrialAction &&
                  spec.targetKinds.includes("session"),
              )
                ? {
                    checkAction: host.checkAction,
                    invoke: host.invoke,
                    requireAllowed,
                    waitForOperation: host.waitForOperation,
                    readFile: host.readFile,
                    async readSession(target, signal) {
                      if (connection.attachment.hostId !== target.hostId)
                        throw new ContractValidationError();
                      const result = await connection.client.query(
                        connection.buildQuery("session.get", target, {}),
                        signal,
                      );
                      if (result.kind !== "session")
                        throw new ContractValidationError();
                      return result.value;
                    },
                  }
                : undefined
            }
            mode={tool}
            writeWaitLabels={writeWaitLabels}
            writeWaitMode={context.writeWaitMode}
            onWriteWaitModeChange={context.onWriteWaitModeChange}
            contextKey={attachmentKey}
            readInputs={host.sessionInputs}
            readQueue={connection ? readQueue : undefined}
            session={context.session}
            target={context.target}
            operations={host.state.operations}
            disabled={!ready || context.isReplay}
            labels={labels.parameters}
            invoke={invoke}
            waitForOperation={host.waitForOperation}
            watchActions={watchActions}
            onCancelOperation={onCancelOperation}
            onConfigurationApplied={context.onConfigurationChange}
          />
        ) : (
          <>
            <ConnectionOptions
              serialSettings={hasSerialSettings(context.connectionDevice)}
              writeWaitLabels={writeWaitLabels}
              writeWaitMode={context.writeWaitMode}
              onWriteWaitModeChange={context.onWriteWaitModeChange}
              key={context.configurationKey}
              value={context.configuration}
              onApply={context.onConfigurationChange}
              labels={labels.parameters}
              disabled={context.configurationDisabled}
            />
            {context.openConnectionSequence && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => {
                  void context.beforeReplace().then((allowed) => {
                    if (allowed) context.openConnectionSequence?.();
                  });
                }}
              >
                {t("connectionSequence.title")}
              </Button>
            )}
          </>
        )}
      </>
    );
  }
  if (tool === "devices")
    return (
      <>
        <WorkbenchNotice
          noticeKey={`recent:${recentReload}`}
          log={{
            module: "connection",
            level: "error",
            code: recentError,
            message: recentError
              ? nativeErrorText({ code: recentError }, t)
              : "",
          }}
        >
          {recentError ? (
            <span role="alert">
              {nativeErrorText({ code: recentError }, t)}
            </span>
          ) : null}
        </WorkbenchNotice>
        <DeviceLibrary
          devices={host.state.devices}
          hostId={host.connection?.attachment.hostId}
          devicesStale={host.state.devicesStale}
          onRefreshDevices={() => host.refresh({ enumerateDevices: true })}
          refreshError={
            host.state.errorSource === "deviceRefresh" && host.state.error
              ? nativeErrorText({ code: nativeErrorCode(host.state.error) }, t)
              : undefined
          }
          reviewBindingId={context.reviewDeviceBindingId}
          initialBindingId={
            base?.document.value.views.find(
              (view) => view.id === context.selectedViewId,
            )?.bindingId
          }
          onRebound={context.onDeviceRebound}
          workspace={base}
          recent={recent}
          labels={labels.devices}
          disabled={!ready}
          onSaveFavorites={host.saveFavorites}
          onRebindDevice={
            host.state.devicesStale ? undefined : host.rebindDevice
          }
          onAcknowledged={onAcknowledged}
          recentLoading={recentLoading}
          recentError={recentError}
          onRetryRecent={retryRecent}
          portGuide={(inspect) => (
            <MissingPortGuide
              onInspect={inspect}
              key={attachmentKey}
              platform={connection?.localHostPlatform}
              disabled={!ready}
              stale={host.state.devicesStale}
              ports={host.state.devices.filter(
                (device) =>
                  device.hostId === connection?.attachment.hostId &&
                  device.fingerprint.transport === "serial",
              )}
              onRefresh={() => host.refresh({ enumerateDevices: true })}
            />
          )}
          virtualPairs={
            isTauri() &&
            host.connection &&
            !host.connection.browser &&
            !host.connection.lanRoute
              ? {
                  label: t("virtualPairs.title"),
                  content: (
                    <VirtualSerialPairsPanel
                      refreshOperation={host.refreshOperation}
                      refreshDevices={() =>
                        host.refresh({ enumerateDevices: true })
                      }
                      onChoose={context.onChooseVirtualEndpoint}
                      beforeChoose={context.beforeReplace}
                      key={attachmentKey}
                      platform={host.connection.localHostPlatform}
                      generation={host.connection.generation}
                    />
                  ),
                }
              : undefined
          }
        />
      </>
    );
  if (tool === "offlineFixture")
    return (
      <Suspense>
        <OfflineFixtureTool />
      </Suspense>
    );
  if (tool === "replayTransmit")
    return (
      <Suspense>
        <ReplayTransmitTool
          returnToActivity={context.returnToActivity}
          key={JSON.stringify([attachmentKey, context.revealedOperationId])}
          host={host}
          revealedOperationId={context.revealedOperationId}
        />
      </Suspense>
    );
  if (tool === "workspace") {
    const available =
      catalog.some(
        (entry) => entry.actionId === "workspace.experiment.export",
      ) &&
      catalog.some(
        (entry) => entry.actionId === "workspace.experiment.inspect",
      );
    if (base && host.connection && available && experimentKey === documentKey)
      return (
        <div className="workbench-workspace-tool">
          <Suspense fallback={null}>
            <ExperimentPackageTool
              key={documentKey}
              base={base}
              connection={host.connection}
              summaries={host.state.operationSummaries}
              sessions={host.state.sessions}
              disabled={!ready}
              canSave={catalog.some(
                (entry) => entry.actionId === "workspace.save",
              )}
              onSave={host.saveWorkspace}
              onAcknowledged={onAcknowledged}
              pickRecording={
                isTauri()
                  ? (signal) => host.pickFile("captureSource", signal)
                  : undefined
              }
              onBack={() => {
                void context.beforeReplace().then((allowed) => {
                  if (!allowed) return;
                  returnFromExperiment.current = true;
                  setExperimentKey(undefined);
                });
              }}
            />
          </Suspense>
        </div>
      );
    return (
      <div className="workbench-workspace-tool">
        <WorkspacePicker
          key={`picker:${documentKey}`}
          host={host}
          base={base}
          value={editorDocument ?? base?.document.value}
          beforeReplace={context.beforeReplace}
          onLoaded={onLoaded}
          onBusyChange={setBusy}
          onCopySaved={() => {
            if (base) onChange(base.document.value);
          }}
          startup={
            base &&
            !base.document.value.archived &&
            context.startupConnections ? (
              <WorkspaceStartup
                key={JSON.stringify([documentKey, base.document.revision])}
                base={base}
                host={host}
                connections={context.startupConnections}
              />
            ) : undefined
          }
          renderEditor={(saveAs) =>
            base && (
              <WorkspaceEditor
                saveAs={saveAs}
                key={documentKey}
                base={base}
                value={editorDocument}
                initialFileActionsOpen={context.openWorkspaceFiles}
                initialSelectedViewId={context.selectedViewId}
                devices={host.state.devices}
                devicesStale={host.state.devicesStale}
                onAddDevice={(document, device) => {
                  if (!ready || host.state.devicesStale) return;
                  const { deviceId } = device;
                  const configuration =
                    document.bindings.find(
                      (binding) =>
                        binding.deviceId === deviceId &&
                        binding.hostId === device.hostId,
                    )?.configuration ??
                    host.state.sessions.find(
                      (session) => session.deviceId === deviceId,
                    )?.configuration ??
                    (context.configurationKey ===
                    connectionKey(device.hostId, deviceId)
                      ? context.configuration
                      : defaults.serialConfiguration);
                  return addDeviceView(
                    document,
                    device,
                    configuration,
                    context.newViewDefaults?.terminal ??
                      defaults.settings.terminal,
                    context.newViewDefaults?.color ??
                      defaults.settings.customAccent,
                  );
                }}
                labels={labels.workspace}
                bindingNames={Object.fromEntries(
                  (editorDocument ?? base.document.value).bindings.map(
                    (binding, index) => {
                      const alias = (
                        editorDocument ?? base.document.value
                      ).views.find(
                        (view) => view.bindingId === binding.bindingId,
                      )?.name;
                      const device = resolveViewDevice(
                        binding,
                        host.state.devices,
                        host.state.devicesStale,
                        alias,
                      );
                      const name =
                        (device &&
                        alias &&
                        alias !== device.systemName &&
                        (editorDocument ?? base.document.value).bindings.some(
                          (other) =>
                            other.bindingId !== binding.bindingId &&
                            other.hostId === binding.hostId &&
                            other.deviceId === binding.deviceId,
                        )
                          ? `${alias} · ${device.systemName}`
                          : device?.systemName) ??
                        `${alias || binding.portName || `${labels.workspace.binding} ${index + 1}`} · ${t("workbench.bindingUnmatched")}`;
                      return [binding.bindingId, name];
                    },
                  ),
                )}
                disabled={!ready || busy}
                maxImportBytes={
                  host.connection?.attachment.limits.maxRequestBytes
                }
                onChange={onChange}
                onAcknowledged={onAcknowledged}
                experimentEntry={
                  available && host.connection
                    ? {
                        label: t("workbench.experiment.title"),
                        ref: workspaceFileActionsButton,
                        open: () => {
                          void context.beforeReplace().then((allowed) => {
                            if (allowed) setExperimentKey(documentKey);
                          });
                        },
                      }
                    : undefined
                }
                onSave={(current, value, signal) =>
                  host.saveWorkspace(
                    current,
                    enrichWorkspacePorts(
                      value,
                      host.state.devices,
                      host.state.devicesStale,
                      current.document.value,
                    ),
                    signal,
                  )
                }
                onReload={(signal) =>
                  host.loadWorkspace(base.scope.target.id, signal, {
                    select: false,
                  })
                }
                onPreviewImport={(json, signal, kind) => {
                  return kind === "configuration"
                    ? host.inspectWorkspaceConfiguration(
                        base.scope.target.id,
                        json,
                        signal,
                      )
                    : host.previewWorkspaceImport(
                        base.scope.target.id,
                        json,
                        signal,
                      );
                }}
                onApplyConfiguration={host.importWorkspaceConfiguration}
                configurationExport={catalog.some(
                  (entry) =>
                    entry.actionId === "workspace.configuration.export",
                )}
                onExport={async (current, signal) => {
                  const result = await host.exportWorkspace(
                    current.scope.target.id,
                    signal,
                  );
                  signal?.throwIfAborted();
                  await saveTextExport(
                    t("workbench.tools.configurationFileName"),
                    result.json,
                  );
                }}
              />
            )
          }
        />
      </div>
    );
  }

  if (
    isScheduledTool(tool) ||
    tool === "trustedScript" ||
    tool === "loopback"
  ) {
    const target = context.target;
    const session = context.session;
    // 权限检查可能晚于会话变更，先核权再核对 Host 当前快照。
    const verify = async (
      input: HostInvocation,
      signal?: AbortSignal,
      expected = session,
    ) => {
      if (!connection || !expected)
        throw { code: "AUTOMATION_SESSION_CHANGED" };
      await requireAllowed(input, signal);
      await verifyAutomationSession(connection, input.target, expected, signal);
    };
    const access =
      ready &&
      target?.sessionId &&
      target.sessionEpoch &&
      !context.isReplay &&
      session?.state === "open" &&
      (!session.readOnly || isScheduledTool(tool))
        ? {
            target,
            port: sourceName ?? session.deviceId,
            async invoke(input: HostInvocation, signal?: AbortSignal) {
              await verify(input, signal);
              signal?.throwIfAborted();
              return host.invoke(input, signal);
            },
            waitForOperation: host.waitForOperation,
            readFile: host.readFile,
            cancel: onCancelOperation,
          }
        : undefined;
    const key = sessionToolKey(attachmentKey, target);
    const registered = (id: string) =>
      catalog.some(
        (spec) => spec.actionId === id && spec.targetKinds.includes("session"),
      );
    if (tool === "trustedScript") {
      const attachment = host.connection?.attachment;
      const run = host.runConfirmedScript;
      const debuggerRegistered = catalog.some(
        (spec) =>
          spec.actionId === "swb.builtin.automation.script" &&
          spec.targetKinds.includes("session") &&
          isRecord(spec.inputSchema.properties) &&
          Object.hasOwn(spec.inputSchema.properties, "debugBreakpoints"),
      );
      return (
        <Suspense fallback={null}>
          <TrustedScriptTool
            scriptFrame={context.framingSummary?.value?.scriptFrame}
            key={JSON.stringify([
              attachmentKey,
              attachment?.actorId,
              target?.hostId,
              target?.id,
              target?.sessionId,
              session?.deviceId,
              context.revealedOperationId,
            ])}
            access={
              access &&
              session &&
              canWriteSession(session) &&
              run &&
              registered("swb.builtin.automation.script")
                ? {
                    target: access.target,
                    port: access.port,
                    sessionRevision: session.revision,
                    configurationRevision: session.configurationRevision,
                    run,
                  }
                : undefined
            }
            target={target}
            hostId={attachment?.hostId}
            actorId={attachment?.actorId}
            operations={host.state.operations}
            revealedOperationId={context.revealedOperationId}
            wait={host.waitForOperation}
            read={host.readFile}
            cancel={host.stopScript}
            stops={host.state.scriptStops}
            returnToActivity={context.returnToActivity}
            scriptDebug={
              ready && debuggerRegistered ? host.scriptDebug : undefined
            }
          />
        </Suspense>
      );
    }
    if (tool === "loopback") {
      const connection = host.connection;
      const device = host.state.devices.find(
        (item) => item.deviceId === session?.deviceId,
      );
      const transport = device?.fingerprint.transport;
      const source =
        transport === "virtual" && device?.deviceId === "virtual:echo"
          ? "virtual_echo"
          : transport === "serial"
            ? "serial_loopback"
            : undefined;
      return (
        <LoopbackTool
          key={key}
          sourceItems={context.sourceItems}
          operations={host.state.operations}
          access={
            access &&
            connection &&
            session &&
            source &&
            registered(loopbackAction)
              ? {
                  ...access,
                  source,
                  invoke: host.invoke,
                  metrics: catalog.some(
                    ({ actionId }) => actionId === "host.metrics",
                  )
                    ? host.metrics
                    : undefined,
                  origin: {
                    hostId: access.target.hostId,
                    instanceEpoch: connection.attachment.instanceEpoch,
                    sessionId: session.sessionId,
                    sessionEpoch: session.sessionEpoch,
                    configurationRevision: session.configurationRevision,
                  },
                  async prepare(params, signal, continuing) {
                    // 每轮取得、释放事务租约都会更新会话版本。只在同一虚拟设备与配置内续测。
                    const snapshot =
                      continuing && source === "virtual_echo"
                        ? await readWritableAutomationSession(
                            connection,
                            access.target,
                            session,
                            signal,
                          )
                        : session;
                    const startEventSeq = await readNextEventSeq(
                      connection,
                      access.target,
                      signal,
                    );
                    const input: HostInvocation = {
                      actionId: loopbackAction,
                      target: access.target,
                      executionMode: "independent",
                      params: {
                        ...params,
                        source,
                        startEventSeq,
                        sessionRevision: snapshot.revision,
                        configurationRevision: session.configurationRevision,
                      },
                    };
                    await verify(input, signal, snapshot);
                    return input;
                  },
                }
              : undefined
          }
        />
      );
    }
    if (tool === "calendarSchedule") {
      const connection = host.connection;
      const actionId = calendarActionIds.find(registered);
      const calendarKey = JSON.stringify([
        key,
        connection?.attachment.instanceEpoch,
      ]);
      return (
        <CalendarScheduleTool
          key={calendarKey}
          actionId={actionId}
          remembered={calendarTasks?.get(calendarKey)}
          remember={(operation) => {
            if (!calendarTasks) return;
            calendarTasks.delete(calendarKey);
            calendarTasks.set(calendarKey, operation);
            const oldest = calendarTasks.keys().next().value;
            if (oldest !== undefined && calendarTasks.size > 64)
              calendarTasks.delete(oldest);
          }}
          operations={host.state.operations}
          draftBytes={context.draftBytes}
          access={
            access && connection && session && actionId
              ? {
                  ...access,
                  session,
                  permission: context.schedulePermission,
                  invoke: host.invoke,
                  async prepare(params, signal) {
                    const input: HostInvocation = {
                      actionId,
                      target: access.target,
                      params: { ...params, sessionRevision: session.revision },
                      executionMode: "independent",
                    };
                    await verify(input, signal);
                    return input;
                  },
                }
              : undefined
          }
        />
      );
    }
    if (tool === "ruleTrigger") {
      const connection = host.connection;
      const hasRule = ruleActionIds.some(registered);
      const monitorAction = [
        "swb.builtin.automation.monitor",
        "swb.reference.automation.monitor",
      ].find(registered);
      return (
        <RuleTriggerTool
          key={JSON.stringify([
            key,
            context.revealedOperationId,
            context.monitorPosition,
          ])}
          monitorPosition={context.monitorPosition}
          revealedOperationId={context.revealedOperationId}
          sourceItems={context.sourceItems}
          onRevealSource={context.onRevealChartSource}
          chart={context.workspaceChart}
          monitor={
            ready &&
            connection &&
            target?.sessionId &&
            target.sessionEpoch &&
            session?.state === "open" &&
            !context.isReplay &&
            onCancelOperation
              ? {
                  scope: key,
                  actionId: monitorAction,
                  readDenied: context.schedulePermission === "revoked",
                  connection,
                  target,
                  port: sourceName ?? session.deviceId,
                  configurationRevision: session.configurationRevision,
                  async check(input, signal) {
                    await requireAllowed(input, signal);
                    await readAutomationSession(
                      connection,
                      input.target,
                      session,
                      signal,
                    );
                  },
                  invoke: host.invoke,
                  watchActions: host.watchActions,
                  refreshOperation: host.refreshOperation,
                  readFile: host.readFile,
                  cancel: onCancelOperation,
                }
              : undefined
          }
          catalog={catalog}
          operations={host.state.operations}
          access={
            access && connection && session && hasRule
              ? {
                  ...access,
                  session,
                  permission: context.schedulePermission,
                  scope: key,
                  sourceKey: streamSourceKey({
                    hostId: access.target.hostId,
                    instanceEpoch: connection.attachment.instanceEpoch,
                    sessionId: session.sessionId,
                    sessionEpoch: session.sessionEpoch,
                  }),
                  invoke: host.invoke,
                  checkAction: host.checkAction,
                  async prepare(definition, signal, actionId) {
                    const startEventSeq = await readNextEventSeq(
                      connection,
                      access.target,
                      signal,
                    );
                    const input: HostInvocation = {
                      actionId,
                      target: access.target,
                      executionMode: "independent",
                      params: { definition, startEventSeq },
                    };
                    await verify(input, signal);
                    return input;
                  },
                }
              : undefined
          }
        />
      );
    }
    if (tool === "commandSequence" || tool === "testSuite") {
      const connection = host.connection;
      const cursorAccess =
        access && connection && session
          ? {
              ...access,
              async readCursor(signal: AbortSignal, mode?: "upload") {
                const cursor = await readNextEventSeq(
                  connection,
                  access.target,
                  signal,
                );
                // 浏览器文件封存后直接提交，不经过普通动作的 invoke。
                if (mode === "upload")
                  await verifyAutomationSession(
                    connection,
                    access.target,
                    session,
                    signal,
                  );
                return cursor;
              },
            }
          : undefined;
      const actionId = (
        [builtinCommandSequenceAction, commandSequenceAction] as const
      ).find(registered);
      if (tool === "testSuite") {
        if (!context.testSuiteWorkspace) return null;
        const scopeKey = JSON.stringify([key, session?.configurationRevision]);
        return (
          <TestSuiteTool
            {...context.testSuiteWorkspace}
            key={key}
            scopeKey={scopeKey}
            sessionKey={JSON.stringify([
              connection?.attachment.hostId,
              connection?.attachment.instanceEpoch,
              target?.sessionId,
              target?.sessionEpoch,
            ])}
            access={
              cursorAccess?.cancel && connection && session && actionId
                ? {
                    ...cursorAccess,
                    session,
                    permission: context.schedulePermission,
                    invoke: host.invoke,
                    cancel: cursorAccess.cancel,
                    async prepareCase(definition, signal) {
                      const startEventSeq = await readNextEventSeq(
                        connection,
                        cursorAccess.target,
                        signal,
                      );
                      await verify(
                        {
                          actionId,
                          target: cursorAccess.target,
                          params: { definition, startEventSeq },
                          executionMode: "independent",
                        },
                        signal,
                      );
                      return startEventSeq;
                    },
                  }
                : undefined
            }
            actionId={actionId}
            beforeReplace={context.beforeReplace}
          />
        );
      }
      const fileBindingsSupported =
        actionId === builtinCommandSequenceAction &&
        catalog.some(
          (spec) =>
            spec.actionId === actionId &&
            isRecord(spec.inputSchema.properties) &&
            Object.hasOwn(spec.inputSchema.properties, "fileBindings"),
        );
      const credentialSupport =
        fileBindingsSupported &&
        catalog.some(
          (spec) =>
            spec.actionId === actionId &&
            isRecord(spec.inputSchema.properties) &&
            Object.hasOwn(
              spec.inputSchema.properties,
              "credentialBindingDigest",
            ),
        );
      return (
        <CommandSequenceTool
          key={key}
          access={
            cursorAccess &&
            session && {
              ...cursorAccess,
              session,
              permission: context.schedulePermission,
              verify,
              invoke: host.invoke,
              pickSequenceFile:
                fileBindingsSupported && isTauri() && !host.browserSequence
                  ? (signal) => host.pickFile("source", signal)
                  : undefined,
              browserSequence: fileBindingsSupported
                ? host.browserSequence
                : undefined,
              credentials:
                credentialSupport && session && host.credentialSequence
                  ? {
                      sessionRevision: session.revision,
                      configurationRevision: session.configurationRevision,
                      ...host.credentialSequence,
                    }
                  : undefined,
            }
          }
          actionId={actionId}
          operations={host.state.operations}
          beforeReplace={context.beforeReplace}
          onDraftRegistered={context.sequenceRecording?.onRegistered}
          draft={sequenceDraft}
          onDraftChange={setSequenceDraft}
        />
      );
    }
    return (
      <RepeatSendTool
        key={key}
        pending={context.pendingRepeat}
        access={
          access &&
          session && {
            ...access,
            session,
            permission: context.schedulePermission,
            requireAllowed: verify,
            invoke: host.invoke,
            startEventSeq: modbusStartEventSeq(
              context.sourceItems ?? context.items,
              access.target,
            ),
          }
        }
        actionId={([builtinRepeatSendAction, repeatSendAction] as const).find(
          registered,
        )}
        operations={host.state.operations}
        draftBytes={context.draftBytes}
      />
    );
  }
  if (tool === "uartWaveform") {
    if (!isTauri() || !ready || !connection)
      return <p>{t("workbench.uart.localUnavailable")}</p>;
    const actions = waveformActions.find((pair) =>
      Object.values(pair).every((id) =>
        catalog.some(
          (spec) => spec.actionId === id && spec.targetKinds.includes("file"),
        ),
      ),
    );
    if (!actions)
      return (
        <div className="space-y-2">
          <p>{t("workbench.uart.actionUnavailable")}</p>
          <Link className="underline underline-offset-4" to="/plugins">
            {t("workbench.framing.openPlugins")}
          </Link>
        </div>
      );
    const markerTarget = context.target;
    return (
      <UartWaveformTool
        markerSource={
          markerTarget?.sessionId &&
          markerTarget.sessionEpoch &&
          !context.isReplay &&
          context.sourceItems
            ? {
                target: markerTarget,
                instanceEpoch: connection.attachment.instanceEpoch,
                items: context.sourceItems,
                readMatch: () =>
                  ruleTasks?.latestMatch(
                    sessionToolKey(attachmentKey, markerTarget),
                    markerTarget,
                  )?.source,
              }
            : undefined
        }
        key={JSON.stringify([attachmentKey, actions.inspect])}
        measureAction={
          catalog.find(
            (spec) =>
              spec.actionId === baudSyncAction &&
              spec.targetKinds.includes("file"),
          )?.actionId
        }
        actions={actions}
        target={connection.hostTarget}
        access={{ ...host, invoke }}
      />
    );
  }
  if (tool === "framing") {
    const target = context.target;
    const definitionFileAccess = ready && isTauri() ? host : undefined;
    const draftProps = {
      draftOperationId: context.revealedOperationId,
      readOperationInput: host.operationInput,
    };
    if (!ready || !target?.sessionId || context.isReplay)
      return (
        <div className="space-y-3">
          <p>{t("workbench.framing.selectSession")}</p>
          <ProtocolFieldsTool
            frames={[]}
            workspaceChart={context.workspaceChart}
            fileAccess={definitionFileAccess}
          />
        </div>
      );
    const key = JSON.stringify([
      target.hostId,
      target.sessionId,
      target.sessionEpoch,
      attachmentKey,
    ]);
    const sessionAccess = protocolSessionAccess(true);
    const followOnly = context.session?.readOnly === true;
    const modbusTimeline = sessionAccess && {
      deviceId: context.session?.deviceId,
      sourceName: sourceName ?? context.session?.deviceId,
      followOnly,
      feed: connection
        ? {
            sourceKey: context.sourceItems ? context.rawSourceKey : undefined,
            items: context.sourceItems ?? context.items,
            operations: host.state.operations,
            instanceEpoch: connection.attachment.instanceEpoch,
          }
        : undefined,
      ...sessionAccess,
      invoke: host.invoke,
      requireAllowed,
      available:
        !followOnly &&
        catalog.some(
          (spec) =>
            spec.actionId === modbusTimelineAction &&
            spec.targetKinds.includes("session") &&
            isRecord(spec.inputSchema.properties) &&
            "includeTrace" in spec.inputSchema.properties,
        ),
    };
    const modbusSlave = slaveAccess(sessionAccess);
    const learningAction = protocolLearningActionFor(catalog);
    const learningAccess =
      learningAction && connection?.hostTarget.hostId === target.hostId
        ? {
            actionId: learningAction,
            target,
            invoke,
            readFile: host.readFile,
            waitForOperation: host.waitForOperation,
          }
        : undefined;
    return (
      <FramingTool
        {...draftProps}
        key={key}
        scanner={context.framingScanner}
        codecs={frameCodecsFor(catalog)}
        onReport={context.framingSummary?.publish}
        scriptFrame={context.framingSummary?.value?.scriptFrame}
        target={target}
        sourceName={sourceName}
        items={context.sourceItems ?? context.items}
        rawSourceKey={context.sourceItems ? context.rawSourceKey : undefined}
        connection={
          connection?.attachment.hostId === target.hostId
            ? connection
            : undefined
        }
        invoke={invoke}
        waitForOperation={host.waitForOperation}
        readFile={host.readFile}
        workspaceChart={context.workspaceChart}
        definitionFileAccess={definitionFileAccess}
        modbusTimeline={modbusTimeline}
        modbusSlave={modbusSlave}
        learningAccess={learningAccess}
        sourceSelection={context.chartSelection}
        onRevealSource={context.onRevealChartSource}
      />
    );
  }
  if (tool === "captureTools")
    return (
      <CaptureTools
        watchActions={watchActions}
        contextKey={String(attachmentKey)}
        openPlayback={context.openPlayback}
        labels={labels.captureTools}
        catalog={catalog}
        sessionRefs={captureSessionRefs}
        recordingDeviceId={context.session?.deviceId}
        recordingSource={
          !ready
            ? t("workbench.disconnected")
            : captureSessionRefs.length && context.session
              ? t("workbench.tools.recordingSource", {
                  device: sourceName ?? context.session.deviceId,
                  session: context.session.sessionId,
                  epoch: context.session.sessionEpoch,
                })
              : context.session?.state === "open" &&
                  context.session.readOnly &&
                  !context.isReplay
                ? t("workbench.tools.recordingReadOnly")
                : t("workbench.tools.recordingUnavailable")
        }
        disabled={!ready}
        operations={host.state.operations}
        pickFile={(role, signal) =>
          role === "captureTarget"
            ? host.pickFile(role, signal, context.session?.sessionId)
            : host.pickFile(role, signal)
        }
        readMetadata={host.fileMetadata}
        onRedactionPreview={
          catalog.some(
            ({ actionId }) => actionId === "capture.redactionPreview",
          )
            ? previewRedaction
            : undefined
        }
        onStart={(params, signal) =>
          context
            .trackCapture(
              (waiting) =>
                call(
                  "capture.start",
                  refTarget(params.targetRef),
                  params,
                  waiting,
                ),
              signal,
            )
            .then((operation) => {
              if (!operation) throw new Error("HOST_UNAVAILABLE");
              return operation;
            })
        }
        onVerify={(params, signal) =>
          call("capture.verify", refTarget(params.captureRef), params, signal)
        }
        onRecover={(params, signal) =>
          call("capture.recover", refTarget(params.targetRef), params, signal)
        }
        onExport={(params, signal) =>
          call("capture.export", refTarget(params.captureRef), params, signal)
        }
        onPluginExport={(actionId, params, signal) =>
          call(actionId, refTarget(params.captureRef), params, signal)
        }
        onReplay={(params, signal) =>
          call("replay.open", refTarget(params.captureRef), params, signal)
        }
      />
    );
  const diagnosticStream = context.session
    ? host.state.streams.get(context.session.sessionId)
    : undefined;
  const activeStream =
    host.connection?.attachment.hostId === context.target?.hostId &&
    diagnosticStream?.sourceSubscriptionId
      ? diagnosticStream
      : undefined;
  const replyActions = (
    [scpiIdentityAction, scpiMeasurementAction, atStateAction] as const
  ).filter((id) =>
    catalog.some(
      (spec) => spec.actionId === id && spec.targetKinds.includes("session"),
    ),
  );
  const identityAccess =
    activeStream && !activeStream.error && replyActions.length
      ? protocolSessionAccess(true)
      : undefined;
  return (
    <DiagnosticPanel
      {...context.diagnostic}
      catalog={
        host.connection && {
          hostId: host.connection.attachment.hostId,
          devices: host.state.devices,
          labels: labels.devices,
          stale: !ready || host.state.devicesStale,
        }
      }
      framing={context.framingSummary?.value}
      slave={context.slaveSummary?.value}
      sourceHostId={context.target?.hostId}
      sourceInstanceEpoch={host.connection?.attachment.instanceEpoch}
      latestReaderGap={activeStream?.latestReaderGap}
      latestSourceGap={activeStream?.latestSourceGap}
      device={host.state.devices.find(
        (device) =>
          device.hostId === host.connection?.attachment.hostId &&
          (!context.target || context.target.hostId === device.hostId) &&
          device.deviceId ===
            (context.session?.deviceId ?? context.openError?.deviceId),
      )}
      labels={labels.diagnostics}
      items={context.sourceItems ?? context.items}
      session={context.session}
      openError={context.openError}
      streamError={diagnosticStream?.error}
      onInspectMetrics={context.onInspectMetrics}
      onReconnect={context.onReconnect}
      onInspectBytes={context.onInspectBytes}
    >
      {identityAccess &&
        connection &&
        !context.openError &&
        replyActions.map((actionId) => (
          <RecordedReply
            actionId={actionId}
            key={JSON.stringify([
              attachmentKey,
              sessionId,
              sessionEpoch,
              actionId,
              identityAccess.configurationRevision,
              activeStream?.sourceSubscriptionId,
            ])}
            target={identityAccess.target}
            instanceEpoch={connection.attachment.instanceEpoch}
            configurationRevision={identityAccess.configurationRevision}
            items={context.sourceItems ?? []}
            access={{ ...identityAccess, watchActions }}
          />
        ))}
      {ready &&
        !context.isReplay &&
        activeStream &&
        !activeStream.error &&
        host.connection &&
        context.target &&
        context.session?.state === "open" &&
        sessionId === context.session.sessionId &&
        sessionEpoch === context.session.sessionEpoch &&
        host.sessionAnnotations && (
          <LogDiagnoses
            key={JSON.stringify([
              attachmentKey,
              hostId,
              sessionId,
              sessionEpoch,
              activeStream.sourceSubscriptionId,
            ])}
            read={host.sessionAnnotations}
            target={context.target}
            instanceEpoch={host.connection.attachment.instanceEpoch}
            items={context.sourceItems ?? context.items}
          />
        )}
    </DiagnosticPanel>
  );
}

function ConnectionOptions({
  serialSettings,
  value,
  onApply,
  labels,
  disabled,
  writeWaitMode,
  onWriteWaitModeChange,
  writeWaitLabels,
}: {
  serialSettings: boolean;
  value: SerialConfiguration;
  onApply: (value: SerialConfiguration) => void;
  labels: import("./session-controls").SessionControlsLabels;
  disabled?: boolean;
  writeWaitMode: WorkbenchToolContext["writeWaitMode"];
  onWriteWaitModeChange: WorkbenchToolContext["onWriteWaitModeChange"];
  writeWaitLabels: import("./serial-configuration-fields").SerialConfigurationFieldsProps["writeWaitLabels"];
}) {
  const [draft, setDraft] = useState(value);
  const dirty = JSON.stringify(value) !== JSON.stringify(draft);
  const valid = validSerialConfiguration(draft);
  const id = useId();
  useUnsavedWork({
    id: "workbench-connection-options",
    label: labels.configuration,
    dirty: dirty && !valid,
    discard: () => setDraft(value),
  });
  return (
    <div className="workbench-connection-options">
      <fieldset disabled={disabled}>
        <legend className="sr-only">{labels.configuration}</legend>
        <SerialConfigurationFields
          mode={serialSettings ? "all" : "timing"}
          writeWaitLabels={writeWaitLabels}
          writeWaitMode={writeWaitMode}
          onWriteWaitModeChange={onWriteWaitModeChange}
          value={draft}
          onChange={(value) => {
            setDraft(value);
            if (validSerialConfiguration(value)) onApply(value);
          }}
          labels={labels}
          id={id}
        />
      </fieldset>
      <p
        role={!valid ? "alert" : undefined}
        className="workbench-configuration-validation"
      >
        {!valid ? labels.invalidConfiguration : ""}
      </p>
    </div>
  );
}
