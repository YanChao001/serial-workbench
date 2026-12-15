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
import { useI18n } from "@/providers/i18n";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { isRecord } from "@/lib/settings-model";
import { nativeErrorText } from "@/lib/native-error";
import { stateScopeKey } from "@/lib/host-scope";
import { SerialConfigurationFields } from "./serial-configuration-fields";
import { validSerialConfiguration } from "./serial-configuration";
import { sendWaitMs } from "./send-wait";
import { Button } from "@/components/ui/button";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { SessionControls } from "./session-controls";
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
import { TransferOptions } from "./transfer-options";
import {
  asciiSend,
  kermitReceive,
  kermitSend,
  verifyReadback,
  verifyReadbackRetry,
  type FileProtocolProps,
  xmodemReceive,
  xmodemSend,
  ymodemReceive,
  ymodemSend,
  zmodemReceive,
  zmodemSend,
  zmodemArmReceive,
} from "./file-protocol-actions";
import { AsciiTransfer } from "./ascii-transfer";
import { TransferReadback } from "./transfer-readback";
import { DeviceFilesTool } from "./device-files-tool";
import type { FirmwareTask } from "./use-firmware-task";
import {
  deviceFileActions,
  deviceFilesCreate,
  deviceFilesDelete,
  deviceFilesList,
  deviceFilesRead,
} from "./device-files-model";
import { FileTransferModes, XmodemTransfer } from "./xmodem-transfer";
import { YmodemTransfer } from "./ymodem-transfer";
import { KermitTransfer, ZmodemTransfer } from "./zmodem-transfer";
import { UartWaveformTool } from "./uart-waveform-tool";
import { waveformActions } from "./uart-waveform-model";
import type { CommandSequenceDraft } from "./command-sequence-tool";
import {
  builtinCommandSequenceAction,
  commandSequenceAction,
  readSequenceCursor,
  readSuiteCaseCursor,
} from "./sequence-workbench-model";
import { RepeatSendTool } from "./repeat-send-tool";
import { CalendarScheduleTool } from "./calendar-schedule-tool";
import { calendarActionIds } from "./calendar-tool-model";
import { CalendarTaskMemoryContext } from "./calendar-task-memory";
import { builtinRepeatSendAction, repeatSendAction } from "./repeat-send-model";
import { ProtocolFieldsTool } from "./protocol-fields-tool";
import {
  protocolLearningActionFor,
  supportsFraming,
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
const FirmwareTool = lazy(async () => ({
  default: (await import("./firmware-tool")).FirmwareTool,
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
  firmwareTask,
}: {
  tool: WorkbenchTool;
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
  firmwareTask?: FirmwareTask;
}) {
  const { t } = useI18n();
  const labels = useMemo(() => workbenchToolLabels(t), [t]);
  const calendarTasks = useContext(CalendarTaskMemoryContext);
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
  const attachmentKey = JSON.stringify([
    host.connection?.attachment.hostId,
    host.connection?.attachment.instanceEpoch,
    host.connection?.generation,
  ]);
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
  const requireAllowed = async (
    input: HostInvocation,
    signal?: AbortSignal,
  ) => {
    if (
      !host.state.catalog.some(
        (spec) =>
          spec.actionId === input.actionId &&
          spec.targetKinds.includes(input.target.kind),
      )
    )
      throw new Error("ACTION_UNAVAILABLE");
    const check = await host.checkAction(
      { actionId: input.actionId, target: input.target, params: input.params },
      signal,
    );
    signal?.throwIfAborted();
    if (!check.allowed) throw { code: "PERMISSION_DENIED" };
  };
  const invoke: HostContextValue["invoke"] = async (input, signal) => {
    await requireAllowed(input, signal);
    return host.invoke(input, signal);
  };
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
  const watchHostActions = host.watchActions;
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
  const watchActions = useCallback<HostContextValue["watchActions"]>(
    (inputs, listener) =>
      watchHostActions(inputs, (values) =>
        listener(
          values.map((value) =>
            catalog.some(
              (spec) =>
                spec.actionId === value.input.actionId &&
                spec.targetKinds.includes(value.input.target.kind),
            )
              ? value
              : {
                  ...value,
                  result: {
                    actionId: value.input.actionId,
                    target: value.input.target,
                    allowed: false,
                  },
                },
          ),
        ),
      ),
    [watchHostActions, catalog],
  );
  const hasModbusSlave = supportsModbusSlave(catalog);
  function protocolSessionAccess() {
    const target = context.target;
    if (
      !ready ||
      !target?.sessionId ||
      !target.sessionEpoch ||
      context.isReplay ||
      context.session?.state !== "open" ||
      context.session.readOnly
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
          port={
            host.state.devices.find(
              (device) => device.deviceId === context.session?.deviceId,
            )?.systemName
          }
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
          modbusAccess={
            sessionAccess && {
              ...sessionAccess,
              available: hasModbusSlave,
              onReport: context.slaveSummary?.publish,
              cancel: onCancelOperation,
            }
          }
          beforeReplace={context.beforeReplace}
        />
      </Suspense>
    );
  }
  if (tool === "controls" && !context.session) return null;
  if (tool === "parameters" || tool === "controls")
    return context.session ? (
      <SessionControls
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
    );
  if (tool === "devices")
    return (
      <>
        <WorkbenchNotice
          noticeKey={`device-list:${host.state.devicesStale}`}
          log={{
            module: "connection",
            level: "warning",
            message: t("workbench.tools.deviceListStale"),
          }}
        >
          {host.state.devicesStale ? (
            <span role="status">{t("workbench.tools.deviceListStale")}</span>
          ) : null}
        </WorkbenchNotice>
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
          virtualPairs={
            isTauri() &&
            host.connection &&
            !host.connection.browser &&
            !host.connection.lanRoute
              ? {
                  label: t("virtualPairs.title"),
                  content: (
                    <VirtualSerialPairsPanel
                      key={attachmentKey}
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
                initialSelectedViewId={context.selectedViewId}
                devices={host.state.devices.map((device) => ({
                  value: device.deviceId,
                  label: device.systemName,
                }))}
                onAddDevice={(document, deviceId) => {
                  const device = host.state.devices.find(
                    (item) => item.deviceId === deviceId,
                  );
                  if (!device) return;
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
  if (tool === "transfer") {
    const target = context.target;
    const session = context.session;
    const key = `${attachmentKey}:${target?.hostId}:${session?.sessionId}:${session?.sessionEpoch}`;
    const nativeProtocol: FileProtocolProps | undefined =
      connection && !host.browserFile
        ? {
            t,
            host,
            operations: host.state.operations,
            target,
            disabled:
              !ready ||
              !target ||
              context.isReplay ||
              session?.state !== "open" ||
              session.readOnly ||
              session.capabilities.semantics !== "stream",
            revision: session?.revision,
            operationText: labels.transfer.operationText,
            readCursor: (signal) =>
              target
                ? readSequenceCursor(connection, target, signal)
                : Promise.reject(new Error("SESSION_NOT_OPEN")),
            cancel: onCancelOperation,
          }
        : undefined;
    const available = (actions: readonly string[]) =>
      actions.every((id) => catalog.some((entry) => entry.actionId === id));
    const device =
      session &&
      host.state.devices.find(
        (item) =>
          item.deviceId === session.deviceId && item.hostId === target?.hostId,
      );
    const revealedDeviceFile =
      context.revealedOperationId &&
      [...host.state.operations, ...host.state.operationSummaries].find(
        (entry) =>
          entry.operationId === context.revealedOperationId &&
          Object.values(deviceFileActions).some(
            (action) => action === entry.actionId,
          ),
      );
    const revealCreate =
      revealedDeviceFile && revealedDeviceFile.actionId === deviceFilesCreate;
    return (
      <FileTransferModes
        t={t}
        initialMode={
          revealedDeviceFile
            ? "deviceFiles"
            : firmwareTask?.job
              ? "firmware"
              : "raw"
        }
        firmware={
          firmwareTask &&
          connection?.generation &&
          isTauri() &&
          !connection.browser &&
          !connection.lanRoute ? (
            <Suspense
              fallback={<p role="status">{t("workbench.firmware.loading")}</p>}
            >
              <FirmwareTool
                t={t}
                generation={connection.generation}
                hostId={connection.attachment.hostId}
                ready={ready}
                target={target}
                deviceName={device?.systemName ?? session?.deviceId ?? ""}
                eligible={
                  ready &&
                  !!target &&
                  !context.isReplay &&
                  session?.state === "open" &&
                  !session.readOnly &&
                  device?.fingerprint.transport === "serial"
                }
                task={firmwareTask}
              />
            </Suspense>
          ) : undefined
        }
        deviceFiles={
          connection && available([deviceFilesList, deviceFilesRead]) ? (
            <DeviceFilesTool
              key={key}
              t={t}
              host={host}
              operations={host.state.operations}
              target={target}
              disabled={
                !ready ||
                !target ||
                context.isReplay ||
                session?.state !== "open" ||
                session.readOnly ||
                session.capabilities.semantics !== "stream"
              }
              deviceName={device?.systemName ?? session?.deviceId ?? ""}
              initialMode={revealCreate ? "create" : undefined}
              deleteAvailable={available([deviceFilesDelete])}
              createSource={
                available([deviceFilesCreate])
                  ? host.browserFile
                    ? { kind: "browser" }
                    : { kind: "native", readMetadata: host.fileMetadata }
                  : undefined
              }
              revision={session?.revision}
              operationText={labels.transfer.operationText}
              readCursor={(signal) =>
                target
                  ? readSequenceCursor(connection, target, signal)
                  : Promise.reject(new Error("SESSION_NOT_OPEN"))
              }
              cancel={onCancelOperation}
            />
          ) : undefined
        }
        protocol={
          nativeProtocol && available([xmodemSend, xmodemReceive]) ? (
            <XmodemTransfer key={key} {...nativeProtocol} />
          ) : undefined
        }
        batch={
          nativeProtocol && available([ymodemSend, ymodemReceive]) ? (
            <YmodemTransfer key={key} {...nativeProtocol} />
          ) : undefined
        }
        resumable={
          nativeProtocol && available([zmodemSend, zmodemReceive]) ? (
            <ZmodemTransfer
              key={key}
              {...nativeProtocol}
              canArmReceive={available([zmodemArmReceive])}
            />
          ) : undefined
        }
        textFile={
          nativeProtocol && available([asciiSend]) ? (
            <AsciiTransfer key={key} {...nativeProtocol} />
          ) : undefined
        }
        kermit={
          nativeProtocol && available([kermitSend, kermitReceive]) ? (
            <KermitTransfer key={key} {...nativeProtocol} />
          ) : undefined
        }
        readback={
          nativeProtocol && available([verifyReadback]) ? (
            <TransferReadback
              key={key}
              {...nativeProtocol}
              canRetry={
                !nativeProtocol.disabled && available([verifyReadbackRetry])
              }
              disabled={
                !ready ||
                !target ||
                context.isReplay ||
                session?.state !== "open" ||
                session.capabilities.semantics !== "stream"
              }
            />
          ) : undefined
        }
      >
        <TransferOptions
          operations={host.state.operations}
          onCancel={onCancelOperation}
          readTransferProgress={
            catalog.some((entry) => entry.actionId === "transfer.readProgress")
              ? host.readTransferProgress
              : undefined
          }
          watchActions={watchActions}
          target={context.target}
          contextKey={`${attachmentKey}:${context.session?.sessionId}:${context.session?.sessionEpoch}`}
          labels={labels.transfer}
          writeWaitMs={sendWaitMs(
            context.session?.configuration ?? defaults.serialConfiguration,
            4096,
            context.writeWaitMode,
          )}
          disabled={
            !ready ||
            !context.target ||
            context.isReplay ||
            context.session?.state !== "open" ||
            context.session.readOnly
          }
          browserFile={host.browserFile}
          lanFileTransfer={host.lanFileTransfer}
          observeTransfer={context.observeFileTransfer}
          sessionRevision={context.session?.revision}
          browserTransferAvailable={catalog.some(
            (entry) =>
              entry.actionId === "transfer.file" &&
              entry.targetKinds.includes("session"),
          )}
          pickSource={
            host.browserFile || host.lanFileTransfer
              ? undefined
              : (signal) => host.pickFile("source", signal)
          }
          pickDroppedSource={host.pickDroppedFile}
          readSource={host.readFile}
          onTransfer={
            context.target && !host.browserFile && !host.lanFileTransfer
              ? (params, signal, expectedRevision) =>
                  invoke(
                    {
                      actionId: "transfer.file",
                      target: context.target!,
                      params,
                      executionMode: "independent",
                      expectedRevision,
                    },
                    signal,
                  )
              : undefined
          }
        />
      </FileTransferModes>
    );
  }
  if (
    tool === "repeatSend" ||
    tool === "calendarSchedule" ||
    tool === "commandSequence" ||
    tool === "testSuite" ||
    tool === "trustedScript" ||
    tool === "loopback" ||
    tool === "ruleTrigger"
  ) {
    const target = context.target;
    const session = context.session;
    const access =
      ready &&
      target?.sessionId &&
      target.sessionEpoch &&
      !context.isReplay &&
      session?.state === "open" &&
      !session.readOnly
        ? {
            target,
            port:
              host.state.devices.find(
                (device) => device.deviceId === session.deviceId,
              )?.systemName ?? session.deviceId,
            invoke,
            waitForOperation: host.waitForOperation,
            readFile: host.readFile,
            cancel: onCancelOperation,
          }
        : undefined;
    const key = JSON.stringify([
      attachmentKey,
      target?.hostId,
      target?.id,
      target?.sessionEpoch,
    ]);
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
            key={JSON.stringify([key, context.revealedOperationId])}
            access={
              access &&
              session?.txGate === "ready" &&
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
            cancel={onCancelOperation}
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
                  instanceEpoch: connection.attachment.instanceEpoch,
                  async prepare(params, signal) {
                    const startEventSeq = await readSequenceCursor(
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
                        sessionRevision: session.revision,
                        configurationRevision: session.configurationRevision,
                      },
                    };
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
                  invoke: host.invoke,
                  async prepare(params, signal) {
                    const input: HostInvocation = {
                      actionId,
                      target: access.target,
                      params: { ...params, sessionRevision: session.revision },
                      executionMode: "independent",
                    };
                    const [current] = await Promise.all([
                      connection.client.query(
                        connection.buildQuery("session.get", access.target),
                        signal,
                      ),
                      requireAllowed(input, signal),
                    ]);
                    signal.throwIfAborted();
                    if (
                      connection.attachment.hostId !== access.target.hostId ||
                      current.kind !== "session" ||
                      current.value.sessionId !== access.target.sessionId ||
                      current.value.sessionEpoch !==
                        access.target.sessionEpoch ||
                      current.value.state !== "open" ||
                      current.value.readOnly ||
                      current.value.txGate !== "ready" ||
                      current.value.revision !== session.revision
                    )
                      throw { code: "REVISION_CONFLICT" };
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
      const actionId = ruleActionIds.find(registered);
      return (
        <RuleTriggerTool
          key={key}
          actionId={actionId}
          catalog={catalog}
          operations={host.state.operations}
          access={
            access && connection && session && actionId
              ? {
                  ...access,
                  scope: key,
                  invoke: host.invoke,
                  checkAction: host.checkAction,
                  async prepare(definition, signal) {
                    const startEventSeq = await readSuiteCaseCursor(
                      connection,
                      access.target,
                      session.configurationRevision,
                      signal,
                    );
                    const input: HostInvocation = {
                      actionId,
                      target: access.target,
                      executionMode: "independent",
                      params: { definition, startEventSeq },
                    };
                    await requireAllowed(input, signal);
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
        access && connection
          ? {
              ...access,
              readCursor: (signal: AbortSignal) =>
                readSequenceCursor(connection, access.target, signal),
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
            key={scopeKey}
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
                    invoke: host.invoke,
                    cancel: cursorAccess.cancel,
                    async prepareCase(definition, signal) {
                      const startEventSeq = await readSuiteCaseCursor(
                        connection,
                        cursorAccess.target,
                        session.configurationRevision,
                        signal,
                      );
                      await requireAllowed(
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
            cursorAccess && {
              ...cursorAccess,
              pickSequenceFile:
                fileBindingsSupported && isTauri() && !host.browserSequence
                  ? (signal) => host.pickFile("source", signal)
                  : undefined,
              browserSequence: fileBindingsSupported
                ? host.browserSequence
                : undefined,
              credentials:
                credentialSupport &&
                session &&
                host.runConfirmedCredentialSequence
                  ? {
                      sessionRevision: session.revision,
                      configurationRevision: session.configurationRevision,
                      run: host.runConfirmedCredentialSequence,
                    }
                  : undefined,
            }
          }
          actionId={actionId}
          operations={host.state.operations}
          beforeReplace={context.beforeReplace}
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
          access && {
            ...access,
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
    return (
      <UartWaveformTool
        key={JSON.stringify([attachmentKey, actions.inspect])}
        actions={actions}
        target={connection.hostTarget}
        access={{ ...host, invoke }}
      />
    );
  }
  if (tool === "framing") {
    const target = context.target;
    const definitionFileAccess = ready && isTauri() ? host : undefined;
    if (!ready || !target?.sessionId || context.isReplay)
      return (
        <div className="space-y-3">
          <p>{t("workbench.framing.selectSession")}</p>
          <ProtocolFieldsTool frames={[]} fileAccess={definitionFileAccess} />
        </div>
      );
    const key = JSON.stringify([
      target.hostId,
      target.sessionId,
      target.sessionEpoch,
      attachmentKey,
    ]);
    const sessionAccess = protocolSessionAccess();
    const modbusTimeline = sessionAccess && {
      ...sessionAccess,
      invoke: host.invoke,
      requireAllowed,
      available: catalog.some(
        (spec) =>
          spec.actionId === modbusTimelineAction &&
          spec.targetKinds.includes("session") &&
          isRecord(spec.inputSchema.properties) &&
          "includeTrace" in spec.inputSchema.properties,
      ),
    };
    const modbusSlave = sessionAccess && {
      ...sessionAccess,
      available: hasModbusSlave,
      onReport: context.slaveSummary?.publish,
      cancel: onCancelOperation,
    };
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
    if (!supportsFraming(catalog))
      return (
        <div className="space-y-2">
          <p>{t("workbench.framing.unavailable")}</p>
          <Link className="underline underline-offset-4" to="/plugins">
            {t("workbench.framing.openPlugins")}
          </Link>
          <ProtocolFieldsTool
            key={key}
            frames={[]}
            fileAccess={definitionFileAccess}
            modbusTimeline={modbusTimeline}
            modbusSlave={modbusSlave}
          />
        </div>
      );
    return (
      <FramingTool
        key={key}
        onReport={context.framingSummary?.publish}
        target={target}
        sourceName={
          host.state.devices.find(
            (device) =>
              device.hostId === target.hostId &&
              device.deviceId === context.session?.deviceId,
          )?.systemName
        }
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
  return (
    <div className="space-y-3">
      <DiagnosticPanel
        {...context.diagnostic}
        framing={context.framingSummary?.value}
        slave={context.slaveSummary?.value}
        sourceHostId={context.target?.hostId}
        sourceInstanceEpoch={host.connection?.attachment.instanceEpoch}
        latestReaderGap={
          host.connection?.attachment.hostId === context.target?.hostId &&
          diagnosticStream?.sourceSubscriptionId
            ? diagnosticStream.latestReaderGap
            : undefined
        }
        device={host.state.devices.find(
          (device) =>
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
      />
    </div>
  );
}

function ConnectionOptions({
  value,
  onApply,
  labels,
  disabled,
  writeWaitMode,
  onWriteWaitModeChange,
  writeWaitLabels,
}: {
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
