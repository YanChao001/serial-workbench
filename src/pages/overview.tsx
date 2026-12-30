import {
  lazy,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ContractValidationError,
  defaults,
  type ActionSpec,
  type WorkspaceDocumentResult,
  type WorkspaceDocument,
  type ReplayControlParams,
  type Operation,
} from "@serial-workbench/contracts";
import { useI18n } from "@/providers/i18n";
import { LanWorkbenchContext } from "@/features/lan/lan-workbench-context";
import { useHost } from "@/providers/host-context";
import { FieldColumnsContext } from "@/features/workbench/field-columns";
import { WorkspaceLayout } from "@/features/workbench/workspace-layout";
import {
  sameWorkspace,
  workspaceSidebarWidth,
  withSidebarDock,
  withPanelLayout,
  type PanelLayout,
} from "@/features/workbench/workspace-model";
import { SettingsContext } from "@/providers/settings-context";
import { WorkspaceSidebarContext } from "@/layouts/workspace-sidebar-context";
import {
  CLIENT_DRAFT_MAX_COUNT,
  CLIENT_DRAFT_MAX_BYTES,
  sidebarWidthFields,
} from "@/lib/client-settings";
import { workbenchLayoutLabels } from "@/features/workbench/layout-labels";
import { MAX_ANSI_SEARCH_QUERY } from "@/features/workbench/ansi-search";
import type { WorkbenchLabels } from "@/features/workbench/labels";
import { operationText } from "@/features/workbench/operation-text";
import { captureProvenanceLabels } from "@/features/workbench/capture-provenance-labels";
import type { ClientDraftStore } from "@/features/workbench/client-drafts";
import { useClientDraftStore } from "@/providers/client-drafts-context";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { isTauri } from "@/lib/tauri";
import { requestOperationCancel } from "@/lib/operation-cancel";
import { rpcJsonObject } from "@/lib/rpc-json";
import { stateScopeKey } from "@/lib/host-scope";
import { createWorkbenchFileActions } from "@/features/workbench/file-actions";
import { connectionKey } from "@/lib/client-connection-defaults";
import { HostConnectionNotice } from "@/features/workbench/host-connection-notice";
import { WorkbenchNotice } from "@/features/workbench/workbench-notice";
import { protocolLearningActionFor } from "@/features/workbench/framing-action";
import type { ReplayProtocolLearningAccess } from "@/features/workbench/protocol-learning-model";
import { HostRequestError } from "@serial-workbench/host-client";
import { useFirmwareTask } from "@/features/workbench/use-firmware-task";

// 串口基本收发不依赖工具面板。首次打开面板时加载，保留工作台和已连接会话。
const TransferPanel = lazy(() => import("@/features/workbench/transfer-panel"));
const WorkbenchTools = lazy(async () => ({
  default: (await import("@/features/workbench/workbench-tools"))
    .WorkbenchTools,
}));

function advertisesReplayParam(
  catalog: readonly ActionSpec[],
  actionId: string,
  param: string,
) {
  const fields = catalog.find((entry) => entry.actionId === actionId)
    ?.inputSchema.properties;
  return (
    fields !== null &&
    typeof fields === "object" &&
    Object.hasOwn(fields, param)
  );
}

export default function Overview({
  draftStore: suppliedDraftStore,
}: { draftStore?: ClientDraftStore } = {}) {
  const draftStore = useClientDraftStore(suppliedDraftStore);
  const { t } = useI18n();
  const host = useHost();
  const settings = useContext(SettingsContext);
  const workspaceSidebar = useContext(WorkspaceSidebarContext);
  const toolLabels = useMemo(() => workbenchLayoutLabels(t), [t]);
  const [savedWorkspace, setSavedWorkspace] = useState<{
    attachment: string;
    observedHostScope: string;
    result: WorkspaceDocumentResult;
  }>();
  const [workspaceDrafts, setWorkspaceDrafts] = useState<
    Record<string, WorkspaceDocument>
  >({});
  const hostWorkspace = host.state.workspace;
  const scopeOf = (value: WorkspaceDocumentResult | undefined) =>
    stateScopeKey(value?.scope);
  const attachmentKey = JSON.stringify([
    host.connection?.attachment.hostId ?? hostWorkspace?.scope.target.hostId,
    host.connection?.attachment.instanceEpoch,
    host.connection?.generation,
  ]);
  const firmwareTask = useFirmwareTask(
    host.connection?.generation,
    attachmentKey,
    host.refresh,
  );
  const hostScope = scopeOf(hostWorkspace);
  const savedResult =
    savedWorkspace?.attachment === attachmentKey &&
    (hostScope === savedWorkspace.observedHostScope ||
      hostScope === scopeOf(savedWorkspace.result))
      ? savedWorkspace.result
      : undefined;
  const workspaceBase =
    savedResult &&
    hostWorkspace &&
    scopeOf(savedResult) === scopeOf(hostWorkspace) &&
    BigInt(hostWorkspace.document.revision) >
      BigInt(savedResult.document.revision)
      ? hostWorkspace
      : (savedResult ?? hostWorkspace);
  const identityKey = JSON.stringify([attachmentKey, scopeOf(workspaceBase)]);
  const activeIdentity = useRef({
    key: identityKey,
    generation: 0,
    request: 0,
  });
  if (activeIdentity.current.key !== identityKey)
    activeIdentity.current = {
      key: identityKey,
      generation: activeIdentity.current.generation + 1,
      request: 0,
    };
  const renderIdentity = { ...activeIdentity.current };
  const savedSidebarWidth =
    workspaceBase &&
    workspaceBase.document.revision !== "0" &&
    !workspaceBase.document.value.archived
      ? workspaceSidebarWidth(workspaceBase.document.value.layout)
      : undefined;
  // 宽度随本次工作区选择保留。保存等待期间的下一次调整不属于旧回执。
  const [widthEdit, setWidthEdit] = useState<{
    selection: number;
    width: number;
  }>();
  const workspaceWidth =
    savedSidebarWidth !== undefined &&
    widthEdit?.selection === renderIdentity.generation
      ? widthEdit.width
      : savedSidebarWidth;
  function acknowledge(
    result: WorkspaceDocumentResult,
    expected: { key: string; generation: number; request?: number } = {
      key: renderIdentity.key,
      generation: renderIdentity.generation,
    },
    select = false,
  ) {
    const current = activeIdentity.current;
    if (
      current.key !== expected.key ||
      current.generation !== expected.generation ||
      (expected.request !== undefined && current.request !== expected.request)
    )
      return false;
    if (!select && scopeOf(result) !== scopeOf(workspaceBase)) return false;
    if (select)
      activeIdentity.current = {
        key: JSON.stringify([attachmentKey, scopeOf(result)]),
        generation: current.generation + 1,
        request: 0,
      };
    setSavedWorkspace({
      attachment: attachmentKey,
      observedHostScope: hostScope,
      result,
    });
    return true;
  }
  const workspaceScope = JSON.stringify([
    attachmentKey,
    scopeOf(workspaceBase),
  ]);
  const workspaceDraft = workspaceDrafts[workspaceScope];
  // 拖动只覆盖当前窗口的停靠边，继续接收其他窗口提交的新布局。
  const [dockEdit, setDockEdit] = useState<{
    selection: number;
    right?: boolean;
    panels?: PanelLayout;
  }>();
  const selection = renderIdentity.generation;
  const localDock = dockEdit?.selection === selection ? dockEdit : undefined;
  const documentSource = workspaceDraft ?? workspaceBase?.document.value;
  const activeDocument = useMemo(() => {
    if (!documentSource || !localDock) return documentSource;
    const sided =
      localDock.right === undefined
        ? documentSource
        : withSidebarDock(documentSource, localDock.right);
    return localDock.panels ? withPanelLayout(sided, localDock.panels) : sided;
  }, [documentSource, localDock]);
  const changePanels = useCallback(
    (panels: PanelLayout) => setDockEdit({ ...localDock, selection, panels }),
    [localDock, selection],
  );
  const setWorkspaceDraft = useCallback(
    (value: WorkspaceDocument, expected?: WorkspaceDocument) => {
      setDockEdit((current) => (current === dockEdit ? undefined : current));
      setWorkspaceDrafts((current) => {
        if (expected && current[workspaceScope] !== expected) return current;
        if (sameWorkspace(value, workspaceBase?.document.value)) {
          const next = { ...current };
          delete next[workspaceScope];
          return next;
        }
        return { ...current, [workspaceScope]: value };
      });
    },
    [workspaceScope, workspaceBase?.document.value, dockEdit],
  );
  const setDock = workspaceSidebar?.setDock;
  useLayoutEffect(() => {
    if (!setDock || !activeDocument || activeDocument.archived) return;
    const right = activeDocument.layout.sidebarRight === true;
    setDock({
      right,
      move: () => setDockEdit({ ...localDock, selection, right: !right }),
      width: workspaceWidth,
      resize:
        workspaceWidth === undefined
          ? undefined
          : (width) => setWidthEdit({ selection, width }),
    });
    return () => setDock(undefined);
  }, [activeDocument, setDock, selection, localDock, workspaceWidth]);
  const terminal = settings?.settings.terminal ?? defaults.settings.terminal;
  const currentHost = useRef(host);
  currentHost.current = host;
  const currentWaitModes = useRef(settings?.connections?.waitModes);
  currentWaitModes.current = settings?.connections?.waitModes;
  const files = useMemo(
    () =>
      createWorkbenchFileActions(
        () => currentHost.current,
        (hostId, deviceId) =>
          currentWaitModes.current?.[connectionKey(hostId, deviceId)] ??
          "automatic",
      ),
    [],
  );
  const replayConnection = host.connection;
  const learningAction = protocolLearningActionFor(host.state.catalog);
  const replayLearning = useMemo<
    ReplayProtocolLearningAccess | undefined
  >(() => {
    if (!replayConnection || !learningAction) return;
    function replayOwner() {
      const owner = currentHost.current;
      if (
        owner.connection !== replayConnection ||
        protocolLearningActionFor(owner.state.catalog) !== learningAction
      )
        throw new DOMException("Replay learning scope changed", "AbortError");
      return owner;
    }
    return {
      actionId: learningAction,
      target: replayConnection.hostTarget,
      checkAction: (input, signal) => replayOwner().checkAction(input, signal),
      watchActions: currentHost.current.watchActions,
      invoke: async (input, signal) => {
        const { actionId, target, params } = input;
        const check = await replayOwner().checkAction(
          { actionId, target, params },
          signal,
        );
        signal?.throwIfAborted();
        if (!check.allowed) throw { code: "PERMISSION_DENIED" };
        return replayOwner().invoke(input, signal);
      },
      waitForOperation: (operation, signal) =>
        replayOwner().waitForOperation(operation, signal),
      readFile: (params, signal) => replayOwner().readFile(params, signal),
    };
  }, [replayConnection, learningAction]);
  const replayPlaybackSupported =
    advertisesReplayParam(host.state.catalog, "replay.read", "singleStep") &&
    advertisesReplayParam(
      host.state.catalog,
      "replay.read",
      "inspectPlayback",
    ) &&
    advertisesReplayParam(host.state.catalog, "replay.control", "playback");
  const replayControl = useCallback(
    async (params: ReplayControlParams, signal?: AbortSignal) => {
      const owner = currentHost.current;
      if (!replayConnection || owner.connection !== replayConnection)
        throw new HostRequestError({
          code: "NOT_FOUND",
          message: "Replay session is unavailable",
          retryable: false,
        });
      const accepted = await owner.invoke(
        {
          actionId: "replay.control",
          target: {
            hostId: replayConnection.attachment.hostId,
            kind: "session",
            id: params.sessionId,
            sessionId: params.sessionId,
            sessionEpoch: params.sessionEpoch,
          },
          params: rpcJsonObject(params),
          executionMode: "interactive",
        },
        signal,
      );
      const completed = await owner.waitForOperation(accepted, signal);
      signal?.throwIfAborted();
      if (currentHost.current.connection !== replayConnection)
        throw new DOMException("Replay connection changed", "AbortError");
      if (completed.result?.kind !== "replay_position")
        throw new ContractValidationError("Replay control result changed");
      return completed.result.value;
    },
    [replayConnection],
  );
  const [draftLoad, setDraftLoad] = useState<{
    drafts?: Record<string, string>;
    error?: unknown;
  }>(() => ({ drafts: draftStore.getSnapshot() }));
  const [draftAttempt, setDraftAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void draftStore
      .read(controller.signal)
      .then((drafts) => {
        if (!controller.signal.aborted) setDraftLoad({ drafts });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setDraftLoad({ error });
      });
    return () => controller.abort();
  }, [draftStore, draftAttempt]);
  const lan = useContext(LanWorkbenchContext);
  const shared = !!lan?.route;
  const hostErrorCode = nativeErrorCode(host.state.error);
  async function retryHostConnection() {
    if (retrying || host.state.status === "connecting") return;
    setRetrying(true);
    try {
      await host.refresh();
    } catch {
      // Provider 保留真实连接错误；这里只控制当前重试按钮的忙状态。
    } finally {
      setRetrying(false);
    }
  }
  const connectionRecovery =
    retrying ||
    host.state.status === "connecting" ||
    host.state.status === "error"
      ? {
          label: retrying
            ? t(shared ? "lanConnection.retrying" : "workbench.hostRetrying")
            : host.state.status === "connecting"
              ? t(
                  shared
                    ? "lanConnection.connecting"
                    : "workbench.hostConnecting",
                )
              : t(shared ? "lanConnection.retry" : "workbench.retryHost"),
          busy: retrying || host.state.status === "connecting",
          onRetry: () => {
            void retryHostConnection();
          },
        }
      : undefined;
  const deviceRefreshFailed =
    host.state.status === "ready" &&
    host.state.errorSource === "deviceRefresh" &&
    !!host.state.error;
  const connectionTitle = connectionRecovery
    ? connectionRecovery.busy
      ? connectionRecovery.label
      : t(shared ? "lanConnection.failed" : "workbench.hostUnavailable")
    : deviceRefreshFailed
      ? t("workbench.deviceRefreshFailed")
      : host.state.error
        ? t("workbench.refreshFailed")
        : undefined;
  const connectionStatus = connectionTitle ? (
    <HostConnectionNotice
      title={connectionTitle}
      source={lan?.description}
      description={
        connectionRecovery?.busy
          ? draftLoad.drafts === undefined && draftLoad.error === undefined
            ? t("workbench.draftLoading")
            : t(shared ? "lanConnection.waiting" : "workbench.hostWaiting")
          : shared && hostErrorCode === "UNAUTHENTICATED"
            ? t("lanConnection.authenticationFailed")
            : nativeErrorText({ code: hostErrorCode }, t)
      }
    />
  ) : undefined;
  const labels = useMemo<WorkbenchLabels>(
    () => ({
      operationText: operationText(t, (code) => nativeErrorText({ code }, t)),
      logs: t("workbench.logs"),
      captureProvenance: captureProvenanceLabels(t),
      captureFirstRecord: t("workbench.captureFirstRecord"),
      captureDiagnosis: t("workbench.captureDiagnosis"),
      captureTail: t("workbench.captureTail"),
      captureRedacted: t("workbench.captureRedacted"),
      captureRedactedGap: t("workbench.captureRedactedGap"),
      captureRedactedEvents: t("workbench.captureRedactedEvents"),
      captureRedactionTxAttempt: t("workbench.captureRedactionTxAttempt"),
      captureRedactionOmitted: {
        boundary: t("workbench.captureRedactionOmitted.boundary"),
        invalid_text: t("workbench.captureRedactionOmitted.invalid_text"),
        line_too_long: t("workbench.captureRedactionOmitted.line_too_long"),
        incomplete: t("workbench.captureRedactionOmitted.incomplete"),
      },
      capturePartial: t("workbench.capturePartial"),
      captureUnsyncedTail: t("workbench.captureUnsyncedTail"),
      captureVerifyRecovery: t("workbench.captureVerifyRecovery"),
      captureEmpty: t("workbench.captureEmpty"),
      captureLoading: t("workbench.captureLoading"),
      captureLargeRecord: t("workbench.captureLargeRecord"),
      captureActive: t("workbench.captureActive"),
      captureBusy: t("workbench.captureBusy"),
      captureChanged: t("workbench.captureChanged"),
      captureRevision: t("workbench.captureRevision"),
      captureDenied: t("workbench.captureDenied"),
      captureYes: t("workbench.captureYes"),
      captureNo: t("workbench.captureNo"),
      captureStorage: {
        exact: t("workbench.captureStorage.exact"),
        available: t("workbench.captureStorage.available"),
        capacity: t("workbench.captureStorage.capacity"),
        lowSpace: t("workbench.captureStorage.lowSpace"),
        reserve: t("workbench.captureStorage.reserve"),
        stopped: t("workbench.captureStorage.stopped"),
        volumes: t("workbench.captureStorage.volumes"),
        stopReasons: {
          record_limit: t("workbench.captureStorage.reasonRecord"),
          capacity_limit: t("workbench.captureStorage.reasonCapacity"),
          disk_reserve: t("workbench.captureStorage.reasonReserve"),
        },
      },
      captureStatusUnavailable: t("workbench.captureStatusUnavailable"),
      captureLastKnown: t("workbench.captureLastKnown"),
      stopRequested: t("workbench.stopRequested"),
      retry: t("common.retry"),
      captureStates: {
        recording: t("workbench.captureState.recording"),
        finalizing: t("workbench.captureState.finalizing"),
        complete: t("workbench.captureState.complete"),
        incomplete: t("workbench.captureState.incomplete"),
        failed: t("workbench.captureState.failed"),
      },
      closeView: t("workbench.closeView"),
      pluginTransportParameters: t("workbench.pluginTransportParameters"),
      pluginTransportHint: t("workbench.pluginTransportHint"),
      pluginTransportInvalid: t("workbench.pluginTransportInvalid"),
      closeOtherViews: t("workbench.closeOtherViews"),
      closeAllViews: t("workbench.closeAllViews"),
      closeSession: t("workbench.closeSession"),
      disconnect: t("workbench.disconnect"),
      displayedTxBytes: t("workbench.displayedTxBytes"),
      displayedRxBytes: t("workbench.displayedRxBytes"),
      restoreAccess: t("workbench.restoreAccess"),
      restoringAccess: t("workbench.restoringAccess"),
      operationInput: t("workbench.operationInput"),
      redactedInput: t("workbench.redactedInput"),
      replay: t("workbench.replay"),
      openReplay: t("workbench.openReplay"),
      pauseReplay: t("workbench.pauseReplay"),
      resumeReplay: t("workbench.resumeReplay"),
      readReplay: t("workbench.readReplay"),
      seekRecord: t("workbench.seekRecord"),
      replayRecordInvalid: t("workbench.replayRecordInvalid"),
      replayRecordRange: (total) => t("workbench.replayRecordRange", { total }),
      browseReplay: t("workbench.browseReplay"),
      previousReplayPage: t("workbench.previousReplayPage"),
      nextReplayPage: t("workbench.nextReplayPage"),
      replayArchiveRange: (first, last, total) =>
        t("workbench.replayArchiveRange", { first, last, total }),
      stepReplay: t("workbench.stepReplay"),
      replayPlayback: t("workbench.replayPlayback"),
      replayFieldChart: t("workbench.fieldChart.replayTitle"),
      replayComparison: (count: number) =>
        t("workbench.comparison.open", { count }),
      replayRate: t("workbench.replayRate"),
      replayFastest: t("workbench.replayFastest"),
      replayBreakpoint: t("workbench.replayBreakpoint"),
      setReplayBreakpoint: t("workbench.setReplayBreakpoint"),
      clearReplayBreakpoint: t("workbench.clearReplayBreakpoint"),
      replayBreakpointHit: t("workbench.replayBreakpointHit"),
      replayPaused: t("workbench.replayPaused"),
      replayNextRecord: t("workbench.replayNextRecord"),
      atEnd: t("workbench.atEnd"),
      hostMetrics: t("workbench.hostMetrics"),
      metricWaiting: t("workbench.metricWaiting"),
      metricDenied: t("workbench.metricDenied"),
      metricRetry: t("workbench.metricRetry"),
      sessionMetrics: t("workbench.sessionMetrics"),
      lineSettings: t("workbench.lineSettings"),
      connectionDuration: t("workbench.connectionDuration"),
      rxBytes: t("workbench.rxBytes"),
      txAcceptedBytes: t("workbench.txAcceptedBytes"),
      txUnknownBytes: t("workbench.txUnknownBytes"),
      rxReadErrors: t("workbench.rxReadErrors"),
      txWriteErrors: t("workbench.txWriteErrors"),
      rxBytesPerSecond: t("workbench.rxBytesPerSecond"),
      txAcceptedBytesPerSecond: t("workbench.txAcceptedBytesPerSecond"),
      metricUnavailable: t("workbench.metricUnavailable"),
      lineErrors: t("workbench.lineErrors"),
      lineReportScope: t("workbench.lineReportScope"),
      lineFraming: t("workbench.lineFraming"),
      lineParity: t("workbench.lineParity"),
      lineOverrun: t("workbench.lineOverrun"),
      lineRxOverflow: t("workbench.lineRxOverflow"),
      lineBreakSignal: t("workbench.lineBreakSignal"),
      frameCounts: t("workbench.frameCounts"),
      metrics: t("workbench.metrics"),
      observedAt: t("workbench.observedAt"),
      rss: t("workbench.rss"),
      rssPeak: t("workbench.rssPeak"),
      sourceMemory: t("workbench.sourceMemory"),
      readerMemory: t("workbench.readerMemory"),
      captureMemory: t("workbench.captureMemory"),
      peak: t("workbench.peak"),
      written: t("workbench.written"),
      flushed: t("workbench.flushed"),
      synced: t("workbench.synced"),
      verified: t("workbench.verified"),
      containerComplete: t("workbench.containerComplete"),
      sourceContinuous: t("workbench.sourceContinuous"),
      title: t("workbench.title"),
      devices: t("workbench.devices"),
      refresh: t("workbench.refresh"),
      open: t("workbench.open"),
      opening: t("workbench.opening"),
      noDevices: t("workbench.noDevices"),
      sessions: t("workbench.sessions"),
      sessionLabel: t("workbench.sessionLabel"),
      duplicateView: t("workbench.duplicateView"),
      noSession: t("workbench.noSession"),
      bindingUnavailable: t("workbench.bindingUnavailable"),
      bindingUnmatched: t("workbench.bindingUnmatched"),
      pinned: t("workbench.pinned"),
      readOnly: t("workbench.readOnly"),
      takeover: t("workbench.takeover"),
      takeoverEffect: (client) => t("workbench.takeoverEffect", { client }),
      browserTakeoverEffect: (client) =>
        t("workbench.browserTakeoverEffect", { client }),
      emptyActivity: t("workbench.emptyActivity"),
      emptyClientActivity: t("workbench.emptyClientActivity"),
      chooseActivityClient: t("workbench.chooseActivityClient"),
      hiddenBackgroundActivity: t("workbench.hiddenBackgroundActivity"),
      takeoverPort: (port) => t("workbench.takeoverPort", { port }),
      takeoverPending: t("workbench.takeoverPending"),
      browserTakeoverPending: t("workbench.browserTakeoverPending"),
      requestTakeoverPort: (port) =>
        t("workbench.requestTakeoverPort", { port }),
      takeoverDone: t("workbench.takeoverDone"),
      takeoverDetail: (client, port, count) =>
        t("workbench.takeoverDetail", { client, port, count }),
      terminal: t("workbench.terminal"),
      text: t("workbench.text"),
      binary: t("websocketConnection.binary"),
      hex: t("workbench.hex"),
      split: t("workbench.split"),
      freeze: t("workbench.freeze"),
      resume: t("workbench.resume"),
      displayPaused: t("workbench.displayPaused"),
      pendingUpdates: t("workbench.pendingUpdates"),
      newUpdates: t("workbench.newUpdates"),
      returnToLatest: t("workbench.returnToLatest"),
      clearDraft: t("workbench.clearDraft"),
      search: t("workbench.search"),
      searchCase: t("workbench.searchCase"),
      searchWord: t("workbench.searchWord"),
      searchRegex: t("workbench.searchRegex"),
      searchPrevious: t("workbench.searchPrevious"),
      searchClose: t("workbench.searchClose"),
      searchInvalid: t("workbench.searchInvalid"),
      searchFailed: t("workbench.searchFailed"),
      searchTimeout: t("workbench.searchTimeout"),
      searchEncoding: t("workbench.searchEncoding"),
      receiveEncoding: t("workbench.receiveEncoding"),
      sendEncoding: t("workbench.sendEncoding"),
      encodingAuto: t("workbench.encodingAuto"),
      encodingAutoShort: t("workbench.encodingAutoShort"),
      encodingFallback: t("workbench.encodingFallback"),
      encodingPending: t("workbench.encodingPending"),
      encodingGuessHelp: t("workbench.encodingGuessHelp"),
      encodingCandidates: t("workbench.encodingCandidates"),
      encodingSampleBytes: t("workbench.encodingSampleBytes"),
      encodingEvidencePending: t("workbench.encodingEvidencePending"),
      encodingEvidenceBom: t("workbench.encodingEvidenceBom"),
      encodingEvidenceUtf8: t("workbench.encodingEvidenceUtf8"),
      encodingEvidenceGuess: t("workbench.encodingEvidenceGuess"),
      invalidEncoding: t("workbench.invalidEncoding"),
      unrepresentableEncoding: t("workbench.unrepresentableEncoding"),
      encodingLoading: t("workbench.encodingLoading"),
      encodingLoadFailed: t("workbench.encodingLoadFailed"),
      searchLimit: t("workbench.searchLimit"),
      searchFilters: t("workbench.searchFilters"),
      searchDirection: t("workbench.searchDirection"),
      searchAllDirections: t("workbench.searchAllDirections"),
      searchMatchVisibility: t("workbench.searchMatchVisibility"),
      searchShowAll: t("workbench.searchShowAll"),
      searchOnlyMatches: t("workbench.searchOnlyMatches"),
      searchHideMatches: t("workbench.searchHideMatches"),
      searchHiddenCount: t("workbench.searchHiddenCount"),
      searchPartial: t("workbench.searchPartial"),
      searchMode: t("workbench.searchMode"),
      find: t("workbench.find"),
      noMatches: t("workbench.noMatches"),
      offset: t("workbench.offset"),
      gap: t("workbench.gap"),
      configurationApplied: t("workbench.configurationApplied"),
      configurationUncertain: t("workbench.configurationUncertain"),
      controlEvent: t("workbench.controlEvent"),
      emptyMessage: t("workbench.emptyMessage"),
      emptyStream: t("workbench.emptyStream"),
      send: t("workbench.send"),
      draft: t("workbench.draft"),
      unconnectedDraft: t("workbench.unconnectedDraft"),
      sendMode: t("workbench.sendMode"),
      expandSendEscapes: t("workbench.expandSendEscapes"),
      mixedSendInput: t("workbench.mixedSendInput"),
      draftIndent: t("workbench.draftIndent"),
      draftOutdent: t("workbench.draftOutdent"),
      draftBlockComment: t("workbench.draftBlockComment"),
      draftCommentRange: t("workbench.draftCommentRange"),
      mixedSendSyntax: t("workbench.mixedSendSyntax"),
      mixedSendPreview: t("workbench.mixedSendPreview"),
      mixedSendSourceLimit: t("workbench.mixedSendSourceLimit"),
      mixedSendInvalidAt: t("workbench.mixedSendInvalidAt"),
      mixedSendUseHex: t("workbench.mixedSendUseHex"),
      mixedSendDraftChanged: t("workbench.mixedSendDraftChanged"),
      invalidSendEscape: t("workbench.invalidSendEscape"),
      escapedDraftTooLong: t("workbench.escapedDraftTooLong"),
      lineEnding: t("workbench.lineEnding"),
      finalBytes: t("workbench.finalBytes"),
      sendChecksum: t("workbench.sendChecksum"),
      preprocess: {
        title: t("workbench.preprocessTitle"),
        enabled: t("workbench.preprocessEnabled"),
        example: t("workbench.preprocessExample"),
        restoreDefinition: t("workbench.preprocessRestoreDefinition"),
        definition: t("workbench.preprocessDefinition"),
        definitionLimit: (max: number) =>
          t("workbench.preprocessDefinitionLimit", { max }),
        preview: t("workbench.preprocessPreview"),
        running: t("workbench.preprocessRunning"),
        pending: t("workbench.preprocessPending"),
        final: (count: number) =>
          t("workbench.preprocessFinal", { count: String(count) }),
        stepError: (step: number, reason: string) =>
          t("workbench.preprocessStepError", { step: String(step), reason }),
        errors: {
          definition: t("workbench.preprocessError.definition"),
          encoding: t("workbench.preprocessError.encoding"),
          empty: t("workbench.preprocessError.empty"),
          limit: t("workbench.preprocessError.limit"),
          query: t("workbench.preprocessError.query"),
          output: t("workbench.preprocessError.output"),
        },
      },
      checksumAlgorithm: t("workbench.checksumAlgorithm"),
      checksumOrder: t("workbench.checksumOrder"),
      checksumLittleEndian: t("workbench.checksumLittleEndian"),
      checksumBigEndian: t("workbench.checksumBigEndian"),
      checksumStart: t("workbench.checksumStart"),
      checksumEnd: t("workbench.checksumEnd"),
      checksumIncludeEnding: t("workbench.checksumIncludeEnding"),
      checksumRangeBounds: t("workbench.checksumRangeBounds"),
      checksumOffsetSyntax: t("workbench.checksumOffsetSyntax"),
      checksumRangeHint: t("workbench.checksumRangeHint"),
      checksumInvalidRange: t("workbench.checksumInvalidRange"),
      checksumAuto: t("workbench.checksumAuto"),
      checksumRange: t("workbench.checksumRange"),
      checksumBytes: t("workbench.checksumBytes"),
      none: t("workbench.none"),
      draftByteCount: t("workbench.draftByteCount"),
      invalidHex: t("workbench.invalidHex"),
      invalidHexDraftAt: t("workbench.invalidHexDraftAt"),
      invalidHexEndingAt: t("workbench.invalidHexEndingAt"),
      invalidUtf8: t("workbench.invalidUtf8"),
      sending: t("workbench.sending"),
      holdSendHint: t("workbench.holdSendHint"),
      finishComposition: t("workbench.finishComposition"),
      holdingSend: t("workbench.holdingSend"),
      sendPressInterrupted: t("workbench.sendPressInterrupted"),
      sendWaitFailed: t("workbench.sendWaitFailed"),
      transferUnknownHint: t("workbench.transferUnknownHint"),
      receipt: t("workbench.receipt"),
      previousReceipt: t("workbench.previousReceipt"),
      noReceipt: t("workbench.noReceipt"),
      awaitingReceipt: t("workbench.awaitingReceipt"),
      previousPage: t("common.previous"),
      nextPage: t("common.next"),
      sendFile: t("workbench.sendFile"),
      fileUnavailable: t("workbench.fileUnavailable"),
      capture: t("workbench.capture"),
      startCapture: t("workbench.startCapture"),
      stopCapture: t("workbench.stopCapture"),
      tasks: t("workbench.tasks"),
      sendHistory: t("sendHistory.title"),
      activity: t("workbench.activity"),
      mcpClient: t("workbench.mcpClient"),
      mcpUnbound: t("workbench.mcpUnbound"),
      emptyTasks: t("workbench.emptyTasks"),
      locate: t("workbench.locate"),
      follow: t("workbench.follow"),
      pauseFollow: t("workbench.pauseFollow"),
      expand: t("workbench.expand"),
      saveDrafts: t("workbench.saveDrafts"),
      draftSaveSize: t("workbench.draftSaveSize", {
        max: CLIENT_DRAFT_MAX_BYTES,
      }),
      draftSaveNul: t("workbench.draftSaveNul"),
      draftReview: t("workbench.draftReview"),
      draftSaveCount: t("workbench.draftSaveCount", {
        max: CLIENT_DRAFT_MAX_COUNT,
      }),
      draftSaveCapacity: t("workbench.draftSaveCapacity"),
      draftSaveOther: t("workbench.draftSaveOther"),
      disconnected: t("workbench.disconnected"),
      encodingHelp: t("workbench.encodingHelp"),
      wrapReceiveText: t("workbench.wrapReceiveText"),
      highlightRules: t("workbench.highlightRules"),
      loading: t("common.loading"),
      highlightLoadFailed: t("workbench.highlightLoadFailed"),
      highlightHelp: t("workbench.highlightHelp"),
      highlightSample: t("workbench.highlightSample"),
      highlightPreview: t("workbench.highlightPreview"),
      highlightRule: t("workbench.highlightRule"),
      highlightEnabled: t("workbench.highlightEnabled"),
      highlightUp: t("workbench.highlightUp"),
      highlightDown: t("workbench.highlightDown"),
      highlightRemove: t("workbench.highlightRemove"),
      highlightMode: t("workbench.highlightMode"),
      highlightKeyword: t("workbench.highlightKeyword"),
      highlightRegex: t("workbench.highlightRegex"),
      highlightPattern: t("workbench.highlightPattern"),
      highlightForeground: t("workbench.highlightForeground"),
      highlightBackground: t("workbench.highlightBackground"),
      highlightBold: t("workbench.highlightBold"),
      highlightTooLong: t("workbench.highlightTooLong"),
      highlightNoStyle: t("workbench.highlightNoStyle"),
      highlightAdd: t("workbench.highlightAdd"),
      highlightInvalid: t("workbench.highlightInvalid"),
      highlightLimit: t("workbench.highlightLimit"),
      highlightTimeout: t("workbench.highlightTimeout"),
      highlightFailed: t("workbench.highlightFailed"),
      receiveIdleGap: t("workbench.receiveIdleGap"),
      receiveIdleHelp: t("workbench.receiveIdleHelp"),
      receiveTimeHostRead: t("workbench.receiveTimeHostRead"),
      receiveTimeDevice: t("workbench.receiveTimeDevice"),
      receiveTimeLineCapture: t("workbench.receiveTimeLineCapture"),
      receiveTimeSampleClock: t("workbench.receiveTimeSampleClock"),
      showTransmitEcho: t("workbench.showTransmitEcho"),
      transmitHidden: t("workbench.transmitHidden"),
      transmitSource: t("workbench.transmitSource"),
      hexColumns: t("workbench.hexColumns"),
      hexGroup: t("workbench.hexGroup"),
      hexFitHint: t("workbench.hexFitHint"),
      hexLowerCase: t("workbench.hexLowerCase"),
      hexAddresses: t("workbench.hexAddresses"),
      hexAscii: t("workbench.hexAscii"),
      inspectNumber: t("workbench.inspectNumber"),
      chartReceiveSelection: t("workbench.fieldChart.fromReceive"),
      chartReceiveSelectionHint: t("workbench.fieldChart.selectReceiveHint"),
      chartReceiveBytes: t("workbench.fieldChart.receiveBytes"),
      chartReceiveUnavailable: t("workbench.fieldChart.receiveUnavailable"),
      numberSelection: t("workbench.numberSelection"),
      numberWidth: t("workbench.numberWidth"),
      numberSourceBytes: t("workbench.numberSourceBytes"),
      numberUnused: t("workbench.numberUnused"),
      numberSigned: t("workbench.numberSigned"),
      numberUnsigned: t("workbench.numberUnsigned"),
      numberFloat: t("workbench.numberFloat"),
      copySelection: t("workbench.copySelection"),
      copySelectionHint: t("workbench.copySelectionHint"),
      copyFormat: t("workbench.copyFormat"),
      selectionTheme: t("workbench.selectionTheme"),
      selectionLight: t("workbench.selectionLight"),
      selectionDark: t("workbench.selectionDark"),
      selectionPage: t("workbench.selectionPage"),
      selectionCurrentPage: t("workbench.selectionCurrentPage"),
      selectionAllPages: t("workbench.selectionAllPages"),
      selectionPreviewLimit: t("workbench.selectionPreviewLimit"),
      selectionPrevious: t("workbench.selectionPrevious"),
      selectionCancelled: t("workbench.selectionCancelled"),
      selectionDownload: t("workbench.selectionDownload"),
      selectionPreview: t("workbench.selectionPreview"),
      selectionSave: t("workbench.selectionSave"),
      selectionWorking: t("workbench.selectionWorking"),
      selectionSaved: t("workbench.selectionSaved"),
      selectionSaveFailed: t("workbench.selectionSaveFailed"),
      selectionUnavailable: t("workbench.selectionUnavailable"),
      copyFormatText: t("workbench.copyFormatText"),
      copyFormatTimed: t("workbench.copyFormatTimed"),
      copyFormatC: t("workbench.copyFormatC"),
      copyEncoding: t("workbench.copyEncoding"),
      copyTimestamp: t("workbench.copyTimestamp"),
      copySourceTime: t("workbench.copySourceTime"),
      copyReceivedTime: t("workbench.copyReceivedTime"),
      copyButton: t("workbench.copyButton"),
      copyWorking: t("workbench.copyWorking"),
      copyDone: t("workbench.copyDone"),
      streamLocation: t("workbench.streamLocation"),
      receiveNavigation: t("workbench.receiveNavigation"),
      receiveContext: t("workbench.receiveContext"),
      messageCopyUnavailable: t("workbench.messageCopyUnavailable"),
      contextCopyMessage: t("workbench.contextCopyMessage"),
      contextCopyAs: t("workbench.contextCopyAs"),
      contextHexHint: t("workbench.contextHexHint"),
      contextWritableHint: t("workbench.replayTransmit.unwritable"),
      contextSend: t("workbench.contextSend"),
      contextSendConfirm: t("workbench.contextSendConfirm"),
      contextSending: t("workbench.contextSending"),
      contextSendUnavailable: t("workbench.contextSendUnavailable"),
      contextSendError: t("workbench.contextSendError"),
      contextBookmark: t("workbench.contextBookmark"),
      contextBookmarked: t("workbench.contextBookmarked"),
      contextBookmarks: t("workbench.contextBookmarks"),
      contextRemoveBookmark: t("workbench.contextRemoveBookmark"),
      contextRowTime: t("workbench.contextRowTime"),
      contextSplit: t("workbench.contextSplit"),
      locationShowNumbers: t("workbench.locationShowNumbers"),
      locationType: t("workbench.locationType"),
      locationReference: t("workbench.locationReference"),
      locationLine: t("workbench.locationLine"),
      locationPacket: t("workbench.locationPacket"),
      locationEvent: t("workbench.locationEvent"),
      locationCopy: t("workbench.locationCopy"),
      locationJump: t("workbench.locationJump"),
      longRecord: t("workbench.longRecord"),
      longRecordPartial: t("workbench.longRecordPartial"),
      longRecordPrevious: t("workbench.longRecordPrevious"),
      longRecordNext: t("workbench.longRecordNext"),
      locationFrozen: t("workbench.locationFrozen"),
      locationFound: t("workbench.locationFound"),
      locationInvalid: t("workbench.locationInvalid"),
      locationUnavailable: t("workbench.locationUnavailable"),
      locationAmbiguous: t("workbench.locationAmbiguous"),
      copyFailed: t("workbench.copyFailed"),
      automaticColumns: t("workbench.automaticColumns"),
      ansiScreen: t("workbench.ansiScreen"),
      ansiScreenLoading: t("workbench.ansiScreenLoading"),
      ansiScreenBusy: t("workbench.ansiScreenBusy"),
      ansiConvertLf: t("workbench.ansiConvertLf"),
      ansiKeyboard: t("workbench.ansiKeyboard"),
      ansiKeyboardShort: t("workbench.ansiKeyboardShort"),
      ansiKeyHelp: t("workbench.ansiKeyHelp"),
      ansiInputSettings: t("workbench.ansiInputSettings"),
      ansiKeyboardExit: t("workbench.ansiKeyboardExit"),
      ansiLocalEcho: t("workbench.ansiLocalEcho"),
      ansiLocalEchoHint: t("workbench.ansiLocalEchoHint"),
      ansiMouse: t("workbench.ansiMouse"),
      ansiPtyResize: t("workbench.ansiPtyResize"),
      ansiPtyWaiting: t("workbench.ansiPtyWaiting"),
      ansiPtySize: t("workbench.ansiPtySize"),
      ansiPtyError: t("workbench.ansiPtyError"),
      ansiSizeReport: t("workbench.ansiSizeReport"),
      ansiSizeOnce: t("workbench.ansiSizeOnce"),
      ansiSizeQuery: t("workbench.ansiSizeQuery"),
      ansiSizeWaiting: t("workbench.ansiSizeWaiting"),
      ansiSizeWritten: t("workbench.ansiSizeWritten"),
      ansiSizeReportHint: t("workbench.ansiSizeReportHint"),
      ansiShell: t("workbench.ansiShell"),
      ansiShellHint: t("workbench.ansiShellHint"),
      ansiShellColor: t("workbench.ansiShellColor"),
      ansiShellMono: t("workbench.ansiShellMono"),
      ansiShellBasic: t("workbench.ansiShellBasic"),
      ansiShellIndexed: t("workbench.ansiShellIndexed"),
      ansiShellTruecolor: t("workbench.ansiShellTruecolor"),
      ansiShellRows: t("workbench.ansiShellRows"),
      ansiShellColumns: t("workbench.ansiShellColumns"),
      ansiShellInsert: t("workbench.ansiShellInsert"),
      ansiShellPreview: t("workbench.ansiShellPreview"),
      ansiShellAuto: t("workbench.ansiShellAuto"),
      ansiShellQueued: t("workbench.ansiShellQueued"),
      ansiShellTermError: t("workbench.ansiShellTermError"),
      ansiShellSizeError: t("workbench.ansiShellSizeError"),
      ansiShellRetry: t("workbench.ansiShellRetry"),
      ansiLinks: t("workbench.ansiLinks"),
      ansiScrollback: t("workbench.ansiScrollback"),
      ansiScrollbackLimit: t("workbench.ansiScrollbackLimit"),
      ansiScrollbackRange: t("workbench.ansiScrollbackRange"),
      ansiScrollbackTrimmed: t("workbench.ansiScrollbackTrimmed"),
      ansiCastHint: t("workbench.ansiCastHint"),
      ansiCastExport: t("workbench.ansiCastExport"),
      ansiCastLimit: t("workbench.ansiCastLimit"),
      ansiCastFailed: t("workbench.ansiCastFailed"),
      ansiScrollbackAlternate: t("workbench.ansiScrollbackAlternate"),
      ansiScrollbackFirst: t("workbench.ansiScrollbackFirst"),
      ansiScrollbackLatest: t("workbench.ansiScrollbackLatest"),
      ansiScrollbackLine: t("workbench.ansiScrollbackLine"),
      ansiScrollbackJump: t("workbench.ansiScrollbackJump"),
      ansiScrollbackApply: t("workbench.ansiScrollbackApply"),
      ansiScrollbackBounds: t("workbench.ansiScrollbackBounds"),
      ansiScrollbackReduce: t("workbench.ansiScrollbackReduce"),
      ansiScrollbackHelp: t("workbench.ansiScrollbackHelp"),
      ansiSearch: t("workbench.ansiSearch"),
      ansiSearchNext: t("workbench.ansiSearchNext"),
      ansiSearchPending: t("workbench.ansiSearchPending"),
      ansiSearchChanged: t("workbench.ansiSearchChanged"),
      ansiSearchTooLong: t("workbench.ansiSearchTooLong", {
        limit: MAX_ANSI_SEARCH_QUERY,
      }),
      ansiSearchFailed: t("workbench.ansiSearchFailed"),
      ansiExportColors: t("workbench.ansiExportColors"),
      ansiExportColorsFailed: t("workbench.ansiExportColorsFailed"),
      ansiKeyboardError: t("workbench.ansiKeyboardError"),
      ansiKeyboardOverflow: t("workbench.ansiKeyboardOverflow"),
      ansiPasteUnavailable: t("workbench.ansiPasteUnavailable"),
      ansiPaste: t("workbench.ansiPaste"),
      ansiPasteCharacterInterval: t("workbench.ansiPasteCharacterInterval"),
      ansiPasteLineInterval: t("workbench.ansiPasteLineInterval"),
      ansiPasteAutoChunk: t("workbench.ansiPasteAutoChunk"),
      ansiPasteBracketed: t("workbench.ansiPasteBracketed"),
      ansiPasteModeChanged: t("workbench.ansiPasteModeChanged"),
      ansiPasteBytes: t("workbench.ansiPasteBytes"),
      ansiPasteLines: t("workbench.ansiPasteLines"),
      ansiPasteLastCR: t("workbench.ansiPasteLastCR"),
      ansiPasteEnter: t("workbench.ansiPasteEnter"),
      ansiPasteControls: t("workbench.ansiPasteControls"),
      ansiPasteReveal: t("workbench.ansiPasteReveal"),
      ansiPasteHide: t("workbench.ansiPasteHide"),
      ansiPasteTarget: t("workbench.ansiPasteTarget"),
      ansiPasteTooLarge: t("workbench.ansiPasteTooLarge"),
      ansiPasteInvalidBracket: t("workbench.ansiPasteInvalidBracket"),
      ansiPasteSending: t("workbench.ansiPasteSending"),
      ansiPasteCancelling: t("workbench.ansiPasteCancelling"),
      ansiPasteSent: t("workbench.ansiPasteSent"),
      ansiPasteCancelled: t("workbench.ansiPasteCancelled"),
      ansiPasteFailed: t("workbench.ansiPasteFailed"),
      ansiPasteUnconfirmed: t("workbench.ansiPasteUnconfirmed"),
      ansiPasteCancelFailed: t("workbench.ansiPasteCancelFailed"),
      ansiPasteAccepted: t("workbench.ansiPasteAccepted"),
      gapHelp: t("workbench.gapHelp"),
      historyRetention: t("workbench.historyRetention"),
      historyRecords: t("workbench.historyRecords"),
      historyCapacity: t("workbench.historyCapacity"),
      historyEviction: t("workbench.historyEviction"),
      historyKeepTail: t("workbench.historyKeepTail"),
      historyPreferWhole: t("workbench.historyPreferWhole"),
      historyWholeHint: t("workbench.historyWholeHint"),
      historyDisplayUsage: t("workbench.historyDisplayUsage"),
      historySourceUsage: t("workbench.historySourceUsage"),
      historyEvicted: t("workbench.historyEvicted"),
      historyScope: t("workbench.historyScope"),
      historyOtherSessions: (count) =>
        t("workbench.historyOtherSessions", { count }),
      historyTrimCount: (count) => t("workbench.historyTrimCount", { count }),
      historyWillTrim: t("workbench.historyWillTrim"),
      historyHint: t("workbench.historyHint"),
      historyTrimmed: t("workbench.historyTrimmed"),
      sourceTrimmed: t("workbench.sourceTrimmed"),
      sourceTrimmedHint: t("workbench.sourceTrimmedHint"),
      disconnectHelp: t("workbench.disconnectHelp"),
      cancel: t("workbench.cancel"),
      status: t("workbench.status"),
      bytes: t("workbench.bytes"),
      requestedBytes: t("workbench.requestedBytes"),
      acceptedBytes: t("workbench.acceptedBytes"),
      unknownBytes: t("workbench.unknownBytes"),
      unacceptedBytes: t("workbench.unacceptedBytes"),
      peerConfirmed: t("workbench.peerConfirmed"),
      peerUnconfirmed: t("workbench.peerUnconfirmed"),
      connected: t("workbench.connected"),
      closed: t("workbench.closed"),
      closing: t("workbench.closing"),
      ready: t("workbench.ready"),
      configurationPending: t("workbench.configurationPending"),
      controlUnknown: t("workbench.controlUnknown"),
      queued: t("workbench.queued"),
      running: t("workbench.running"),
      cancelRequested: t("workbench.cancelRequested"),
      succeeded: t("workbench.succeeded"),
      failed: t("workbench.failed"),
      cancelled: t("workbench.cancelled"),
      interrupted: t("workbench.interrupted"),
      unknown: t("workbench.unknown"),
      accepted: t("workbench.accepted"),
      partial: t("workbench.partial"),
      rejected: t("workbench.rejected"),
      lineInput: t("workbench.lineInput"),
      lineHint: t("workbench.lineHint"),
      lineBreak: t("workbench.lineBreak"),
      emptyDraft: t("workbench.emptyDraft"),
      sendLimit: t("workbench.sendLimit"),
      configurationTrial: t("nativeError.configurationTrial"),
      fileProtocolConflict: t("nativeError.fileProtocolConflict"),
      sendNotAllowed: t("workbench.sendNotAllowed"),
      accessLost: t("workbench.accessLost"),
      writeRestricted: t("workbench.writeRestricted"),
      streamDenied: t("workbench.streamDenied"),
      streamPermissionHelp: t("workbench.streamPermissionHelp"),
      streamCursorHelp: t("workbench.streamCursorHelp"),
      streamStoppedHelp: t("workbench.streamStoppedHelp"),
      streamUnavailable: t("workbench.streamUnavailable"),
      errorDetails: t("workbench.errorDetails"),
      unavailable: t("workbench.unavailable"),
    }),
    [t],
  );
  const cancelWorkbenchOperation = (
    operation: Operation,
    signal?: AbortSignal,
  ) => requestOperationCancel(host, operation, signal);
  return (
    <section
      className="studio-page workbench-page"
      data-testid="serial-workbench-shell"
      aria-label={t("shell.title")}
    >
      <WorkspaceLayout
        draftsReady={draftLoad.drafts !== undefined}
        draftRecovery={
          draftLoad.drafts === undefined && draftLoad.error !== undefined
            ? {
                label: t("workbench.retryDrafts"),
                onRetry: () => {
                  setDraftLoad({});
                  setDraftAttempt((attempt) => attempt + 1);
                },
              }
            : undefined
        }
        connectionLog={
          connectionTitle
            ? {
                module: "connection",
                level:
                  host.state.error || host.state.status === "error"
                    ? "error"
                    : "info",
                context: deviceRefreshFailed ? connectionTitle : undefined,
                message: deviceRefreshFailed
                  ? nativeErrorText({ code: hostErrorCode }, t)
                  : connectionTitle,
                code: hostErrorCode,
              }
            : undefined
        }
        connectionRecovery={connectionRecovery}
        host={host}
        connectionDefaults={settings?.connections?.values}
        connectionWaitModes={settings?.connections?.waitModes}
        connectionDefaultsLoading={settings?.connections?.status === "loading"}
        onRememberConnection={settings?.connections?.remember}
        labels={labels}
        connectionStatus={connectionStatus}
        formatError={(error) => nativeErrorText(error, t)}
        unboundDraftMessage={t("workbench.unboundDraft")}
        initialWorkspace={activeDocument}
        onPanelLayoutChange={
          activeDocument && !activeDocument.archived ? changePanels : undefined
        }
        savedWorkspace={workspaceBase?.document.value}
        preserveWorkspacePresets={workspaceDraft !== undefined}
        workspaceKey={workspaceScope}
        workspaceId={workspaceBase?.scope.target.id}
        commandLibrary={
          workspaceBase && host.commandLibrary
            ? {
                access: host.commandLibrary,
                workspaceId: workspaceBase.scope.target.id,
                scope: JSON.stringify([identityKey, host.commandLibrary.owner]),
              }
            : undefined
        }
        draftScopeKey={
          workspaceBase ? stateScopeKey(workspaceBase.scope) : undefined
        }
        workspaceRevision={workspaceBase?.document.revision}
        workspaceSelection={renderIdentity.generation}
        readCaptureTail={host.readCaptureTail}
        terminalSettings={terminal}
        receiveHistory={settings?.settings.receiveHistory}
        onReceiveHistoryChange={
          settings
            ? (value) => settings.update({ receiveHistory: value })
            : undefined
        }
        onSaveWindowLayout={
          workspaceBase
            ? async (value, signal) => {
                const expected = {
                  ...activeIdentity.current,
                  request: activeIdentity.current.request + 1,
                };
                activeIdentity.current = expected;
                const width = workspaceWidth ?? settings?.settings.sidebarWidth;
                const { sidebarWidthCustom: _custom, ...layout } = value.layout;
                const result = await host.saveWorkspace(
                  workspaceBase,
                  width === undefined
                    ? value
                    : {
                        ...value,
                        layout: { ...layout, ...sidebarWidthFields(width) },
                      },
                  signal,
                );
                if (signal?.aborted) return;
                if (!acknowledge(result, expected)) return;
                setWidthEdit((current) =>
                  current === widthEdit ? undefined : current,
                );
                setDockEdit((current) =>
                  current === dockEdit ? undefined : current,
                );
                if (!workspaceDraft) return;
                // 只结清本次提交的草稿。已保存内容由工作区最新修订提供。
                setWorkspaceDrafts((current) => {
                  if (current[workspaceScope] !== workspaceDraft)
                    return current;
                  const next = { ...current };
                  delete next[workspaceScope];
                  return next;
                });
              }
            : undefined
        }
        presentationLabels={toolLabels.presentation}
        toolLabels={toolLabels.layout}
        renderTool={(tool, context) =>
          tool === "transfer" ? (
            <TransferPanel
              host={host}
              context={context}
              onCancelOperation={cancelWorkbenchOperation}
              firmwareTask={firmwareTask}
            />
          ) : (
            <FieldColumnsContext value={activeDocument?.layout.fieldColumns}>
              <WorkbenchTools
                key={context.sequenceRecording?.revision}
                tool={tool}
                context={context}
                host={host}
                base={workspaceBase}
                draft={activeDocument}
                onChange={setWorkspaceDraft}
                onCancelOperation={cancelWorkbenchOperation}
                onAcknowledged={(result) => {
                  if (!acknowledge(result)) return;
                  setDockEdit((current) =>
                    current === dockEdit ? undefined : current,
                  );
                  setWorkspaceDrafts((current) => {
                    if (
                      !sameWorkspace(
                        current[workspaceScope],
                        result.document.value,
                      )
                    )
                      return current;
                    const next = { ...current };
                    delete next[workspaceScope];
                    return next;
                  });
                }}
                onLoaded={(result) => {
                  acknowledge(
                    result,
                    {
                      key: renderIdentity.key,
                      generation: renderIdentity.generation,
                    },
                    true,
                  );
                }}
              />
            </FieldColumnsContext>
          )
        }
        onCloseSession={async (sessionId, sessionEpoch, signal) => {
          const session = host.state.sessions.find(
            (value) =>
              value.sessionId === sessionId &&
              value.sessionEpoch === sessionEpoch,
          );
          const hostId =
            host.state.devices.find(
              (value) => value.deviceId === session?.deviceId,
            )?.hostId ?? host.connection?.attachment.hostId;
          if (!session || !hostId) throw new Error("SESSION_NOT_FOUND");
          const accepted = await host.invoke(
            {
              actionId:
                host.state.replaySessionEpochs?.get(sessionId) ===
                session.sessionEpoch
                  ? sessionId.startsWith("replay-peer-")
                    ? "replay.peer.close"
                    : host.connection?.lanRoute
                      ? "replay.close"
                      : "session.close"
                  : "session.close",
              target: {
                hostId,
                kind: "session",
                id: sessionId,
                sessionId,
                sessionEpoch: session.sessionEpoch,
              },
              params: {},
              executionMode: "interactive",
            },
            signal,
          );
          return host.waitForOperation(accepted, signal, "succeeded", 20);
        }}
        onCancelOperation={cancelWorkbenchOperation}
        initialDrafts={draftLoad.drafts}
        onSaveDrafts={draftStore.save}
        readMetrics={host.metrics}
        readSessionMetrics={host.sessionMetrics}
        readFileReceipts={host.readFileReceipts}
        readTransferProgress={
          host.state.catalog.some(
            (entry) => entry.actionId === "transfer.readProgress",
          )
            ? host.readTransferProgress
            : undefined
        }
        readCaptureStatus={host.captureStatus}
        readOperationInput={host.operationInput}
        onSendFile={files.send}
        onStartCapture={files.capture}
        onOpenReplay={
          host.state.catalog.some(({ actionId }) => actionId === "replay.open")
            ? files.replay
            : undefined
        }
        onOpenLanReplay={async (reference, signal) => {
          const owner = currentHost.current;
          const name = t("lanRecording.name", { id: reference.id });
          const accepted = await files.replayReference(reference, name, signal);
          const operation = await owner.waitForOperation(accepted, signal);
          signal?.throwIfAborted();
          if (currentHost.current.connection !== owner.connection)
            throw new DOMException("Replay connection changed", "AbortError");
          return { ...operation, recordingName: name };
        }}
        onOpenReplayPeer={
          host.readReplayPeer &&
          host.state.catalog.some(
            ({ actionId }) => actionId === "replay.peer.open",
          )
            ? files.replayPeer
            : undefined
        }
        canReplayTransmit={
          isTauri() &&
          !!host.previewReplayTransmit &&
          host.state.catalog.some(
            ({ actionId }) => actionId === "replay.transmit",
          )
        }
        replayPeer={
          host.readReplayPeer
            ? {
                read: host.readReplayPeer,
                watchActions: host.watchActions,
                invoke: host.invoke,
                waitForOperation: host.waitForOperation,
              }
            : undefined
        }
        replay={{
          read: host.readReplay,
          readRecord: host.readReplayRecord,
          control: replayControl,
          playbackSupported: replayPlaybackSupported,
          learning: replayLearning,
          archiveAccess:
            host.connection &&
            advertisesReplayParam(host.state.catalog, "replay.read", "archive")
              ? {
                  hostId: host.connection.attachment.hostId,
                  watchActions: host.watchActions,
                }
              : undefined,
          search:
            host.connection &&
            host.state.catalog.some(
              (entry) => entry.actionId === "replay.search",
            )
              ? {
                  run: host.searchReplay,
                  t,
                  hostId: host.connection.attachment.hostId,
                  watchActions: host.watchActions,
                }
              : undefined,
        }}
        onStopCapture={async (captureRef, signal) => {
          signal?.throwIfAborted();
          const target = {
            hostId: captureRef.hostId,
            kind: captureRef.kind,
            id: captureRef.id,
          };
          const matches = (operation: Operation) =>
            operation.actionId === "capture.stop" &&
            operation.executionHostId === target.hostId &&
            operation.target.hostId === target.hostId &&
            operation.target.kind === target.kind &&
            operation.target.id === target.id &&
            operation.target.sessionId === undefined &&
            operation.target.sessionEpoch === undefined;
          const accepted = await host.invoke(
            {
              actionId: "capture.stop",
              target,
              params: { captureRef },
              executionMode: "independent",
            },
            signal,
          );
          signal?.throwIfAborted();
          if (!matches(accepted)) throw { code: "CONTRACT_MISMATCH" };
          const receipt = await host.waitForOperation(accepted, signal);
          signal?.throwIfAborted();
          if (receipt.operationId !== accepted.operationId || !matches(receipt))
            throw { code: "CONTRACT_MISMATCH" };
          if (receipt.state !== "succeeded" || receipt.error)
            throw {
              code: receipt.error?.code ?? "OPERATION_ABORTED",
              executionHostId: receipt.executionHostId,
              operationId: receipt.operationId,
            };
        }}
      />
      <WorkbenchNotice
        noticeKey={`drafts:${draftLoad.error === undefined ? "loading" : nativeErrorCode(draftLoad.error)}`}
        level={draftLoad.error === undefined ? "info" : "error"}
        duration={Infinity}
      >
        {draftLoad.drafts === undefined &&
          (draftLoad.error !== undefined ? (
            <>
              <p>{t("workbench.draftLoadFailed")}</p>
              <p role="alert">
                {nativeErrorText({ code: nativeErrorCode(draftLoad.error) }, t)}
              </p>
            </>
          ) : !connectionRecovery?.busy ? (
            <p role="status">{t("workbench.draftLoading")}</p>
          ) : null)}
      </WorkbenchNotice>
    </section>
  );
}
