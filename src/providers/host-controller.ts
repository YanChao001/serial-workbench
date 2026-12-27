import {
  ContractValidationError,
  defaults,
  parseActivitySnapshot,
  parseReply,
  parseOperationsSnapshot,
} from "@serial-workbench/contracts";
import type {
  ActionSpec,
  ActivitySummary,
  CommandLibraryChange,
  CommandLibraryReadParams,
  StateScopeRef,
  FavoritesSaveParams,
  RebindParams,
  FileReadParams,
  FileMetadataParams,
  FileTransferReceiptsParams,
  FileTransferReadProgressParams,
  ObjectRef,
  OpenParams,
  Operation,
  OperationSummary,
  Query,
  ReplayReadParams,
  ReplaySearchParams,
  ReplayTransmitSelection,
  ReplayRecord,
  SerialBridgeParams,
  SerialConfiguration,
  SessionSnapshot,
  Target,
  WorkspaceDocument,
  WorkspaceDocumentResult,
  WorkspaceConfigurationExportParams,
  WorkspaceConfigurationInspection,
  WorkspaceStartupPlan,
} from "@serial-workbench/contracts";
import {
  delayWithSignal,
  hostAbortError,
  HostRequestError,
  waitForHost,
} from "@serial-workbench/host-client";
import {
  sessionWriteProbe,
  matchesOperationUpdate,
  sameTarget,
} from "@/lib/host-target";
import { requestOperationCancel } from "@/lib/operation-cancel";
import { isOperationTerminal, operationSummary } from "@/lib/operation-state";
import { bytesToBase64 } from "@/lib/base64";
import type { SendSourceMetadata, SendTurnaround } from "./host-context";
import {
  hasPendingBrowserFile,
  hasPendingBrowserSequence,
  recoverBrowserFile,
  sendBrowserFile,
  sendBrowserSequence,
} from "@/lib/browser-file-transfer";
import type { HostConnection } from "@/lib/host-client";
import { confirmProjectionHost, HostProjectionError } from "@/lib/host-client";
import { reportClientError } from "@/lib/report-error";
import { rpcJsonObject } from "@/lib/rpc-json";
import { createSessionReaders } from "@/lib/host-session-readers";
import { createHostActionObserver } from "./host-action-observer";
import { readReplayRecord as readRecord } from "@/lib/host-reader";
import {
  hostConnectDevice,
  hostConnectionSequenceIntent,
  hostRunConfirmedScript,
  hostRunConfirmedCredentialSequence,
  type LocalCredentialIntent,
  type LocalCredentialSequenceIntent,
  hostSaveSerialCredential,
  hostSendConfirmedCredential,
  hostScriptDebug,
  chooseFileResource,
  chooseLanTransferSource,
  readLanTransferSample,
  releaseLanTransferSource,
  sendLanTransferSource,
  claimTransferDrop,
  hostApplyDocumentIntent,
  hostOpenCommandLibrary,
  hostTakeoverSession,
  hostManageSerialBridge,
  hostDecideBrowserTakeover,
} from "@/lib/tauri";
import type { FileResourceRole } from "@/lib/tauri";
import type {
  CommandLibraryAccess,
  HostContextValue,
  HostInvocation,
  HostState,
  HostStreamView,
  HostActionCheckInput,
} from "./host-context";
function failure(code: string, message: string) {
  return new HostRequestError({ code, message, retryable: false });
}
function asQueryResult(value: unknown) {
  const reply = parseReply({ ok: true, result: value });
  if (!reply.ok || !("kind" in reply.result))
    throw new ContractValidationError();
  return reply.result;
}
const rawNotificationDelayMs = 32;
const operationNotificationDelayMs = 16;

function summaryChange(
  previous: readonly OperationSummary[],
  next: readonly OperationSummary[],
) {
  if (previous.length !== next.length) return "immediate";
  let progress = false;
  for (const [index, item] of next.entries()) {
    const old = previous[index]!;
    if (old.operationId !== item.operationId) return "immediate";
    if (old.revision === item.revision) {
      if (JSON.stringify(old) !== JSON.stringify(item)) return "immediate";
      continue;
    }
    // 只合并同一运行中操作的进度。顺序、归属、状态和错误变化立即发布。
    if (
      item.state !== "running" ||
      BigInt(item.revision) < BigInt(old.revision) ||
      JSON.stringify({
        ...old,
        revision: item.revision,
        progress: item.progress,
      }) !== JSON.stringify(item)
    )
      return "immediate";
    progress = true;
  }
  return progress ? "progress" : "unchanged";
}

type HostUserActions = {
  connectDevice: typeof hostConnectDevice;
  connectionSequenceIntent?: typeof hostConnectionSequenceIntent;
  runConfirmedScript?: typeof hostRunConfirmedScript;
  runConfirmedCredentialSequence?: typeof hostRunConfirmedCredentialSequence;
  saveSerialCredential?: typeof hostSaveSerialCredential;
  sendConfirmedCredential?: typeof hostSendConfirmedCredential;
  scriptDebug?: typeof hostScriptDebug;
  chooseFile: typeof chooseFileResource;
  lanFileTransfer?: {
    choose: typeof chooseLanTransferSource;
    readSample: typeof readLanTransferSample;
    release: typeof releaseLanTransferSource;
    send: typeof sendLanTransferSource;
  };
  claimDrop?: typeof claimTransferDrop;
  applyDocumentIntent: typeof hostApplyDocumentIntent;
  openCommandLibrary?: typeof hostOpenCommandLibrary;
  takeoverSession?: typeof hostTakeoverSession;
  manageSerialBridge?: typeof hostManageSerialBridge;
  decideBrowserTakeover?: typeof hostDecideBrowserTakeover;
};
function isSessionActivity({ scopeId, target }: StateScopeRef) {
  return (
    target.kind === "session" && scopeId === "session-activity:" + target.id
  );
}
export function createHostWorkspace(
  connection: HostConnection,
  nativeUserActions: HostUserActions | null = {
    connectDevice: hostConnectDevice,
    connectionSequenceIntent: hostConnectionSequenceIntent,
    runConfirmedScript: hostRunConfirmedScript,
    runConfirmedCredentialSequence: hostRunConfirmedCredentialSequence,
    saveSerialCredential: hostSaveSerialCredential,
    sendConfirmedCredential: hostSendConfirmedCredential,
    scriptDebug: hostScriptDebug,
    chooseFile: chooseFileResource,
    lanFileTransfer: {
      choose: chooseLanTransferSource,
      readSample: readLanTransferSample,
      release: releaseLanTransferSource,
      send: sendLanTransferSource,
    },
    claimDrop: claimTransferDrop,
    applyDocumentIntent: hostApplyDocumentIntent,
    openCommandLibrary: hostOpenCommandLibrary,
    takeoverSession: hostTakeoverSession,
    manageSerialBridge: hostManageSerialBridge,
    decideBrowserTakeover: hostDecideBrowserTakeover,
  },
) {
  const userActions =
    connection.browser || connection.lanRoute ? null : nativeUserActions;
  const serialBridgeRequest = userActions?.manageSerialBridge;
  const lifetime = new AbortController();
  const listeners = new Set<(streamOnly: boolean) => void>();
  // 接纳未明的请求只归本窗口的当前连接所有，关闭工具不等于撤销交接。
  type CredentialAttempt<I> = {
    intent: I;
    operationId?: string;
    missing?: boolean;
  };
  const sequenceRequests = new Map<
    string,
    CredentialAttempt<LocalCredentialSequenceIntent>
  >();
  const directRequests = new Map<
    string,
    CredentialAttempt<LocalCredentialIntent>
  >();
  const pendingOpens = new Map<string, Promise<SessionSnapshot>>();
  const pendingTrustedConnections = new Map<string, Promise<SessionSnapshot>>();
  const replaySessionsLoading = new Set<string>();
  const projections = new Map<
    string,
    { target: Target; close: () => void; controller: AbortController }
  >();
  const sessionActivities = new Map<string, readonly ActivitySummary[]>();
  let projectionsPending: Promise<void> | undefined;
  let projectionsRequested = false;
  let projectionEpochError: HostProjectionError | undefined;
  let projectionFailures = 0;
  const failedProjectionScopes = new Set<string>();
  let state: HostState = {
    status: "connecting",
    error: null,
    devices: [],
    devicesStale: false,
    catalog: [],
    sessions: [],
    operations: [],
    operationSummaries: [],
    operationSummariesReady: false,
    streams: new Map(),
  };
  let refreshPending: Promise<void> | undefined;
  let catalogPending: Promise<void> | undefined;
  let catalogDirty = false;
  let publishedCatalogVersion: string | undefined;
  let refreshEnumerating = false;
  let enumerationPending: Promise<void> | undefined;
  let deviceDirectoryDirty = false;
  let deviceDirectoryUpdating = false;
  let operationsRefreshing = false;
  let resumeOperationHistory: (() => void) | undefined;
  let operationRefresh:
    { summaries: HostState["operationSummaries"]; all: boolean } | undefined;
  const shouldRestartOperations = (all: boolean) =>
    operationRefresh !== undefined && (!all || operationRefresh.all);
  let workspaceSelection = 0;
  let snapshot: HostContextValue | undefined;
  const pendingStreamViews = new Map<string, () => HostStreamView>();
  let commandLibrary: HostContextValue["commandLibrary"];
  let deferredNotification: ReturnType<typeof setTimeout> | undefined;
  let deferredStreamOnly = true;
  let updatingSession = false;
  const actionObserver = createHostActionObserver(checkAction, lifetime.signal);
  const watchActions = actionObserver.watch;
  const invalidateActions = actionObserver.invalidate;
  const notify = (streamOnly = false) => {
    clearTimeout(deferredNotification);
    deferredNotification = undefined;
    deferredStreamOnly = true;
    if (!lifetime.signal.aborted)
      for (const listener of listeners) listener(streamOnly);
  };
  const change = (
    patch: Partial<HostState>,
    notificationDelayMs?: number,
    streamOnly = false,
  ) => {
    if (lifetime.signal.aborted) return;
    state = { ...state, ...patch };
    if (patch.sessions) {
      for (const requests of [sequenceRequests, directRequests]) {
        for (const [id, { intent }] of requests) {
          if (
            !patch.sessions.some(
              (session) =>
                session.sessionId === id &&
                session.sessionEpoch === intent.target.sessionEpoch &&
                session.state !== "closed",
            )
          )
            requests.delete(id);
        }
      }
    }
    if (patch.operations && state.scriptStops?.size) {
      const stops = new Map(state.scriptStops);
      for (const id of stops.keys()) {
        const operation = patch.operations.find(
          (item) => item.operationId === id,
        );
        if (
          !operation ||
          isOperationTerminal(operation.state) ||
          operation.state === "cancel_requested"
        )
          stops.delete(id);
      }
      if (stops.size !== state.scriptStops.size)
        state = { ...state, scriptStops: stops };
    }
    if (patch.catalog !== undefined || patch.status !== undefined)
      commandLibrary = commandLibraryForState();
    snapshot = undefined;
    if (updatingSession) return;
    // 快照即时推进；连续的小读块和后台历史详情共用一次界面通知。
    if (notificationDelayMs !== undefined && notificationDelayMs > 0) {
      deferredStreamOnly &&= streamOnly;
      deferredNotification ??= setTimeout(
        () => notify(deferredStreamOnly),
        notificationDelayMs,
      );
    } else notify(streamOnly && deferredStreamOnly);
  };
  const readers = createSessionReaders(
    connection,
    (sessionId, view, immediateReceive, readView) => {
      if (lifetime.signal.aborted) return;
      const previous = state.streams.get(sessionId);
      const rawDataUpdate =
        previous?.error === null &&
        view?.error === null &&
        view.sourceSubscriptionId === previous.sourceSubscriptionId;
      // 连续批次只登记最新读取器，取快照时再统一复制会话表。
      let streams = state.streams;
      if (readView) pendingStreamViews.set(sessionId, readView);
      else {
        pendingStreamViews.delete(sessionId);
        const next = new Map(streams);
        if (view) next.set(sessionId, view);
        else next.delete(sessionId);
        streams = next;
      }
      change(
        { streams },
        rawDataUpdate && !immediateReceive ? rawNotificationDelayMs : undefined,
        rawDataUpdate,
      );
    },
    (session) => pendingTrustedConnections.get(session.deviceId),
    updateSession,
  );
  const refreshStreamViews = () => {
    if (!pendingStreamViews.size) return;
    const streams = new Map(state.streams);
    for (const [sessionId, readView] of pendingStreamViews)
      streams.set(sessionId, readView());
    pendingStreamViews.clear();
    state = { ...state, streams };
  };
  const report = (error: unknown, errorSource?: HostState["errorSource"]) => {
    reportClientError(
      error instanceof HostProjectionError ? error.cause : error,
      "Host workspace",
    );
    if (error instanceof HostRequestError && error.code === "PERMISSION_DENIED")
      invalidateActions();
    if (!lifetime.signal.aborted)
      change({
        error: error instanceof Error ? error : new Error(String(error)),
        errorSource,
      });
  };
  function sessionTarget(
    session: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">,
  ): Target {
    return {
      hostId: connection.attachment.hostId,
      kind: "session",
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
  }
  function sessionById(id: string) {
    const session = state.sessions.find((value) => value.sessionId === id);
    if (!session) throw failure("NOT_FOUND", "Session is not available");
    return session;
  }
  function updateSession(session: SessionSnapshot, replay = false) {
    const previous = state.sessions.find(
      (value) => value.sessionId === session.sessionId,
    );
    if (
      previous &&
      (BigInt(previous.sessionEpoch) > BigInt(session.sessionEpoch) ||
        BigInt(previous.revision) > BigInt(session.revision))
    )
      return;
    if (previous && previous.sessionEpoch !== session.sessionEpoch)
      invalidateActions();
    else if (previous && previous.readOnly !== session.readOnly)
      // 恢复可写时，快捷键必须等待本次权限检查，不能沿用切换前的缓存或在途结果。
      invalidateActions(session.sessionId);
    let replaySessionEpochs = state.replaySessionEpochs;
    const replayEpoch = replaySessionEpochs?.get(session.sessionId);
    if (replay && session.state !== "closed") {
      replaySessionEpochs = new Map(replaySessionEpochs).set(
        session.sessionId,
        session.sessionEpoch,
      );
    } else if (
      replayEpoch !== undefined &&
      (session.state === "closed" || replayEpoch !== session.sessionEpoch)
    ) {
      const sessions = new Map(replaySessionEpochs);
      sessions.delete(session.sessionId);
      replaySessionEpochs = sessions;
    }
    // 同步订阅者只应看到同代会话和数据流，先完成旧订阅退出及延迟快照更新。
    const nested = updatingSession;
    updatingSession = true;
    try {
      change({
        replaySessionEpochs,
        sessions: [
          ...state.sessions.filter(
            (value) => value.sessionId !== session.sessionId,
          ),
          session,
        ],
      });
      readers.update(session, previous);
    } finally {
      updatingSession = nested;
      if (!nested) notify();
    }
  }
  const operationWatchers = new Map<
    string,
    Set<(value: Operation | undefined) => void>
  >();
  function watchOperation(
    id: string,
    listener: (value: Operation | undefined) => void,
  ) {
    let group = operationWatchers.get(id);
    if (!group) {
      group = new Set();
      operationWatchers.set(id, group);
    }
    group.add(listener);
    return () => {
      group.delete(listener);
      if (!group.size && operationWatchers.get(id) === group)
        operationWatchers.delete(id);
    };
  }
  function notifyOperation(id: string, value: Operation | undefined) {
    for (const listener of operationWatchers.get(id) ?? []) listener(value);
  }
  function removeOperationDetail(id: string, expired = false) {
    notifyOperation(id, undefined);
    change({
      operations: state.operations.filter((item) => item.operationId !== id),
      ...(expired && {
        operationSummaries: state.operationSummaries.filter(
          (item) => item.operationId !== id,
        ),
      }),
    });
  }
  function updateOperation(operation: Operation, deferNotification = false) {
    const previous = state.operations.find(
      (value) => value.operationId === operation.operationId,
    );
    // 查询仍逐次验权；同版本内容未变则保留引用。读取可清理 error.details，不能只比较版本。
    if (previous && BigInt(previous.revision) > BigInt(operation.revision))
      return;
    if (
      !previous ||
      previous.revision !== operation.revision ||
      JSON.stringify(previous) !== JSON.stringify(operation)
    ) {
      notifyOperation(operation.operationId, operation);
      change(
        {
          operations: [
            ...state.operations.filter(
              (value) => value.operationId !== operation.operationId,
            ),
            operation,
          ].slice(-128),
        },
        deferNotification ? operationNotificationDelayMs : undefined,
      );
    }
    if (
      (operation.actionId === "session.close" ||
        operation.actionId === "replay.close") &&
      operation.state === "succeeded" &&
      operation.result?.kind === "session"
    ) {
      const closed = operation.result.value;
      const current = state.sessions.find(
        (session) =>
          session.sessionId === closed.sessionId &&
          session.sessionEpoch === closed.sessionEpoch,
      );
      if (
        current &&
        current.state !== "closed" &&
        closed.state === "closed" &&
        sameTarget(operation.target, sessionTarget(closed)) &&
        operation.executionHostId === connection.attachment.hostId
      )
        updateSession(closed);
    }
    if (
      operation.actionId === "replay.peer.close" &&
      operation.state === "succeeded" &&
      operation.result?.kind === "replay_peer_closed"
    ) {
      const closed = operation.result.value;
      const session = state.sessions.find(
        (item) =>
          item.sessionId === closed.sessionId &&
          item.sessionEpoch === closed.sessionEpoch,
      );
      if (
        session &&
        operation.target.id === closed.sessionId &&
        operation.target.sessionEpoch === closed.sessionEpoch
      )
        updateSession({
          ...session,
          revision: closed.revision,
          state: "closed",
          txGate: "closing",
        });
    }
    if (
      (operation.actionId === "replay.open" ||
        operation.actionId === "replay.peer.open") &&
      operation.state === "succeeded" &&
      operation.result?.kind === "opened"
    ) {
      const opened = operation.result.value;
      const knownSession = state.sessions.find(
        (session) =>
          session.sessionId === opened.sessionId &&
          session.sessionEpoch === opened.sessionEpoch,
      );
      if (
        knownSession?.state !== "closed" &&
        state.replaySessionEpochs?.get(opened.sessionId) !==
          opened.sessionEpoch &&
        !replaySessionsLoading.has(opened.sessionId)
      ) {
        replaySessionsLoading.add(opened.sessionId);
        void (async () => {
          const result = await connection.client.query(
            connection.buildQuery("session.get", {
              hostId: connection.attachment.hostId,
              kind: "session",
              id: opened.sessionId,
              sessionId: opened.sessionId,
              sessionEpoch: opened.sessionEpoch,
            }),
            lifetime.signal,
          );
          if (
            result.kind !== "session" ||
            result.value.sessionId !== opened.sessionId ||
            result.value.sessionEpoch !== opened.sessionEpoch ||
            !result.value.readOnly
          )
            throw new ContractValidationError();
          updateSession(result.value, true);
          await syncProjections();
        })()
          .catch(report)
          .finally(() => replaySessionsLoading.delete(opened.sessionId));
      }
    }
  }
  async function operationMetadata(value: unknown, freshSnapshot: boolean) {
    // Host orders active operations first, newest first within each group.
    const summaries = parseOperationsSnapshot(value).items.slice(0, 128);
    // 设备先就绪；首份有效操作投影到达后，通知才能建立历史基线。
    const update = state.operationSummariesReady
      ? summaryChange(state.operationSummaries, summaries)
      : "immediate";
    if (update !== "unchanged")
      change(
        { operationSummaries: summaries, operationSummariesReady: true },
        !freshSnapshot && update === "progress"
          ? operationNotificationDelayMs
          : undefined,
      );
    // 即使摘要完全相同，新快照仍须按当前权限读取详情。
    operationRefresh = {
      summaries,
      all: freshSnapshot || operationRefresh?.all === true,
    };
    // 授权更新可以中断给连接让路的等待，及时复核已缓存的正文。
    if (freshSnapshot) resumeOperationHistory?.();
    if (operationsRefreshing) return;
    operationsRefreshing = true;
    try {
      while (operationRefresh && !lifetime.signal.aborted) {
        const refresh = operationRefresh;
        operationRefresh = undefined;
        const details = new Map(
          state.operations.map((value) => [value.operationId, value]),
        );
        const ids = refresh.summaries
          .filter((summary) => {
            const known = details.get(summary.operationId);
            return (
              refresh.all ||
              !known ||
              known.executionHostId !== summary.executionHostId ||
              BigInt(known.revision) < BigInt(summary.revision)
            );
          })
          .map((summary) => summary.operationId);
        // 视图最后一笔可能已移出共享窗口。授权刷新仍需复核，不把旧记录塞回列表。
        const outside = new Set<string>();
        if (refresh.all) {
          const projected = new Set(ids);
          for (const id of operationWatchers.keys())
            if (!projected.has(id)) outside.add(id);
          ids.unshift(...outside);
        }
        // Bound simultaneous lookups and collapse changes arriving during a refresh.
        for (let offset = 0; offset < ids.length; offset += 8) {
          // 首次补齐和普通增量给用户发起的连接让路。已有详情的授权复核立即执行。
          if (
            pendingTrustedConnections.size &&
            (!refresh.all || (!details.size && !operationWatchers.size))
          ) {
            const authorizationChanged = new Promise<void>((resolve) => {
              resumeOperationHistory = resolve;
            });
            await waitForHost(
              Promise.race([
                Promise.allSettled(pendingTrustedConnections.values()),
                authorizationChanged,
              ]),
              lifetime.signal,
            );
            resumeOperationHistory = undefined;
          }
          if (lifetime.signal.aborted) return;
          // 新授权快照必须全量复核；普通增量不能中途取消这一轮脱敏读取。
          // 其余在途轮次按最新投影合并，已开始的读取仍实际结束后再切换。
          if (shouldRestartOperations(refresh.all)) break;
          const batch = ids.slice(offset, offset + 8);
          const results = await Promise.allSettled(
            batch.map(async (id) => {
              const result = await connection.client.query(
                connection.buildQuery("operation.get", connection.hostTarget, {
                  operationId: id,
                }),
                lifetime.signal,
              );
              if (
                result.kind !== "operation" ||
                result.value.operation.operationId !== id
              )
                throw new ContractValidationError();
              if (
                outside.has(id) &&
                !state.operations.some((item) => item.operationId === id)
              ) {
                notifyOperation(id, result.value.operation);
                return;
              }
              updateOperation(
                result.value.operation,
                !refresh.all || !details.has(id),
              );
            }),
          );
          for (const [index, result] of results.entries()) {
            if (result.status !== "rejected") continue;
            const id = batch[index]!;
            const error: unknown = result.reason;
            if (error instanceof HostRequestError) {
              if (error.code === "PERMISSION_DENIED") {
                removeOperationDetail(id);
                continue;
              }
              // 历史摘要与详情分开读取，终态回执可能在两次读取之间过期。
              if (error.code === "NOT_FOUND") {
                const known =
                  refresh.summaries.find((item) => item.operationId === id) ??
                  details.get(id);
                if (
                  known ? isOperationTerminal(known.state) : outside.has(id)
                ) {
                  removeOperationDetail(id, true);
                  continue;
                }
              }
            }
            report(error);
          }
        }
      }
    } finally {
      resumeOperationHistory = undefined;
      operationsRefreshing = false;
    }
  }
  function syncProjections(): Promise<void> {
    projectionsRequested = true;
    if (projectionsPending) return projectionsPending;
    const pending = (async () => {
      while (projectionsRequested && !lifetime.signal.aborted) {
        projectionsRequested = false;
        if (projectionEpochError) {
          const error = projectionEpochError;
          projectionEpochError = undefined;
          if (error.scopeId) failedProjectionScopes.add(error.scopeId);
          if (++projectionFailures >= 3)
            throw await confirmProjectionHost(
              connection,
              error,
              lifetime.signal,
            );
        }
        try {
          await syncProjectionPass();
        } catch (error) {
          if (!(error instanceof HostProjectionError)) throw error;
          projectionEpochError = error;
        }
        if (projectionEpochError) projectionsRequested = true;
      }
      if (
        !lifetime.signal.aborted &&
        state.error instanceof HostProjectionError
      )
        change({ error: null });
    })().finally(() => {
      if (projectionsPending === pending) projectionsPending = undefined;
    });
    projectionsPending = pending;
    return pending;
  }
  function updateSessionActivities(
    scopeId: string,
    items?: readonly ActivitySummary[],
  ) {
    if (items) sessionActivities.set(scopeId, items);
    else if (!sessionActivities.delete(scopeId)) return;
    // 同一个活动更新原记录，窗口按收到新活动的顺序接续跟随。
    const visible = new Map(
      [...sessionActivities.values()].flatMap((entries) =>
        entries.map((item) => [item.activityId, item] as const),
      ),
    );
    const activities: ActivitySummary[] = [];
    for (const prior of state.activities ?? []) {
      const current = visible.get(prior.activityId);
      if (current) {
        activities.push(current);
        visible.delete(prior.activityId);
      }
    }
    activities.push(...visible.values());
    change({ activities });
  }
  function forgetActivityScope(scopeId: string) {
    if (scopeId === "host.activity")
      change({ activities: undefined, pendingTakeover: undefined });
    else updateSessionActivities(scopeId);
  }
  async function syncProjectionPass() {
    const scopes = (await connection.refreshScopes(lifetime.signal)).filter(
      (scope) => {
        if (isSessionActivity(scope)) return connection.lanRoute !== undefined;
        return (
          scope.target.kind === "session" ||
          ["host.devices", "host.operations", "host.activity"].includes(
            scope.scopeId,
          ) ||
          scope.scopeId === state.workspace?.scope.scopeId
        );
      },
    );
    if (lifetime.signal.aborted) return;
    const retained = new Set(scopes.map((scope) => scope.scopeId));
    for (const [id, entry] of projections) {
      const current = scopes.find((scope) => scope.scopeId === id);
      if (
        !retained.has(id) ||
        !current ||
        !sameTarget(current.target, entry.target)
      ) {
        entry.controller.abort();
        entry.close();
        projections.delete(id);
        forgetActivityScope(id);
      }
    }
    for (const scope of scopes) {
      if (projections.has(scope.scopeId)) continue;
      const controller = new AbortController();
      const stop = () => controller.abort();
      lifetime.signal.addEventListener("abort", stop, { once: true });
      controller.signal.addEventListener(
        "abort",
        () => lifetime.signal.removeEventListener("abort", stop),
        { once: true },
      );
      const entry = { target: scope.target, controller, close: () => {} };
      projections.set(scope.scopeId, entry);
      try {
        entry.close = await connection.client.subscribe(
          scope.scopeId,
          (event) => {
            if (
              controller.signal.aborted ||
              lifetime.signal.aborted ||
              projections.get(scope.scopeId) !== entry
            )
              return;
            if (event.type === "error") {
              controller.abort();
              entry.close();
              if (projections.get(scope.scopeId) === entry)
                projections.delete(scope.scopeId);
              forgetActivityScope(scope.scopeId);
              if (
                scope.target.kind === "session" &&
                event.error instanceof HostRequestError &&
                event.error.code === "EPOCH_MISMATCH"
              ) {
                projectionEpochError = new HostProjectionError(
                  event.error,
                  scope.scopeId,
                );
                const alreadyPending = projectionsPending !== undefined;
                const recovery = syncProjections();
                if (!alreadyPending) void recovery.catch(report);
                return;
              }
              report(event.error);
              return;
            }
            const payload =
              event.type === "snapshot"
                ? event.snapshot.state
                : event.delta.payload;
            if (scope.target.kind === "session") {
              if (isSessionActivity(scope)) {
                try {
                  const activity = parseActivitySnapshot(payload);
                  if (
                    activity.pendingTakeover ||
                    activity.items.some(
                      (item) =>
                        !item.mcpClientId ||
                        !sameTarget(item.target, scope.target),
                    )
                  )
                    throw new ContractValidationError(
                      "Activity belongs to another shared session",
                    );
                  updateSessionActivities(scope.scopeId, activity.items);
                } catch (error) {
                  forgetActivityScope(scope.scopeId);
                  report(error);
                  return;
                }
              } else {
                const parsed = asQueryResult({
                  kind: "session",
                  value: payload,
                });
                if (parsed.kind === "session") updateSession(parsed.value);
              }
              // 建立订阅不证明持续健康。有效增量归还失败 scope 的恢复预算。
              if (
                event.type === "delta" &&
                failedProjectionScopes.delete(scope.scopeId) &&
                failedProjectionScopes.size === 0
              )
                projectionFailures = 0;
            } else if (scope.target.kind === "workspace") {
              const current = state.workspace;
              if (
                current?.scope.scopeId !== scope.scopeId ||
                !sameTarget(current.scope.target, scope.target)
              )
                return;
              const parsed = asQueryResult({
                kind: "workspace",
                value: payload,
              });
              if (
                parsed.kind === "workspace" &&
                parsed.value.scope.scopeId === scope.scopeId &&
                sameTarget(parsed.value.scope.target, scope.target) &&
                BigInt(parsed.value.document.revision) >
                  BigInt(current.document.revision)
              )
                change({ workspace: parsed.value });
            } else if (scope.scopeId === "host.activity") {
              try {
                const activity = parseActivitySnapshot(payload);
                change({
                  activities: activity.items.filter(
                    (item) => item.mcpClientId !== undefined,
                  ),
                  pendingTakeover: activity.pendingTakeover,
                });
              } catch (error) {
                report(error);
              }
            } else if (scope.scopeId === "host.operations")
              void operationMetadata(payload, event.type === "snapshot").catch(
                report,
              );
            else if (scope.scopeId === "host.devices")
              void refreshChangedDeviceDirectory();
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          projections.get(scope.scopeId) !== entry
        )
          entry.close();
      } catch (error) {
        if (projections.get(scope.scopeId) === entry)
          projections.delete(scope.scopeId);
        if (!controller.signal.aborted) {
          controller.abort();
          if (
            scope.target.kind === "session" &&
            error instanceof HostRequestError &&
            error.code === "EPOCH_MISMATCH"
          )
            throw new HostProjectionError(error, scope.scopeId);
          throw error;
        }
      }
    }
  }
  async function queryCurrent(query: Query, signal?: AbortSignal) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const result = await connection.client.query(query, waiting);
    waiting.throwIfAborted();
    return result;
  }
  async function readWorkspace(
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult> {
    const target = workspaceTarget(workspaceId);
    const result = await queryCurrent(
      connection.buildQuery("workspace.read", target),
      signal,
    );
    if (result.kind !== "workspace") throw new ContractValidationError();
    return checkedWorkspace(result.value, target);
  }
  async function listWorkspaces(signal?: AbortSignal, after?: string) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    const result = await connection.client.query(
      connection.buildQuery(
        "workspace.list",
        connection.hostTarget,
        after ? { after } : {},
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "workspaces") throw new ContractValidationError();
    if (
      result.value.workspaces.some(
        ({ scope }) =>
          scope.target.hostId !== connection.attachment.hostId ||
          scope.target.kind !== "workspace" ||
          scope.target.sessionId !== undefined ||
          scope.target.sessionEpoch !== undefined,
      ) ||
      (after && result.value.nextCursor === after)
    )
      throw new ContractValidationError(
        "Workspace directory contains an invalid target or cursor",
      );
    return result.value;
  }
  // 查询、保存回执和投影可能交错。只在同一工作区比较文档版本，投影版本独立推进。
  function latestWorkspace(value: WorkspaceDocumentResult) {
    const current = state.workspace;
    return current &&
      sameTarget(current.scope.target, value.scope.target) &&
      BigInt(current.document.revision) > BigInt(value.document.revision)
      ? current
      : value;
  }
  async function loadWorkspace(
    workspaceId: string,
    signal?: AbortSignal,
    options?: { deferProjections?: boolean; select?: boolean },
  ): Promise<WorkspaceDocumentResult> {
    if (options?.select === false) return readWorkspace(workspaceId, signal);
    signal?.throwIfAborted();
    const selection = ++workspaceSelection;
    const result = latestWorkspace(await readWorkspace(workspaceId, signal));
    const selected =
      result.document.value.archived && workspaceId !== "default"
        ? latestWorkspace(await readWorkspace("default", signal))
        : result;
    if (
      selection === workspaceSelection &&
      !signal?.aborted &&
      !lifetime.signal.aborted
    ) {
      if (selected !== state.workspace) change({ workspace: selected });
      if (!options?.deferProjections) await syncProjections();
    }
    return latestWorkspace(selected);
  }
  async function saveWorkspace(
    base: WorkspaceDocumentResult,
    value: WorkspaceDocument,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult> {
    return saveDocument(
      base,
      "workspace.save",
      {
        kind: "workspaceSave",
        workspaceId: base.scope.target.id,
        expectedRevision: base.document.revision,
        params: { value },
      },
      signal,
    );
  }
  function checkedWorkspace(value: WorkspaceDocumentResult, target: Target) {
    if (!sameTarget(value.scope.target, target))
      throw new ContractValidationError("Workspace belongs to another target");
    return value;
  }
  async function saveDocument(
    base: WorkspaceDocumentResult,
    actionId: string,
    intent: Parameters<typeof hostApplyDocumentIntent>[1],
    signal?: AbortSignal,
  ) {
    const target = base.scope.target;
    if (
      target.hostId !== connection.attachment.hostId ||
      target.kind !== "workspace" ||
      target.sessionId !== undefined ||
      target.sessionEpoch !== undefined
    )
      throw new ContractValidationError("Workspace belongs to another target");
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const selection = workspaceSelection;
    const accepted = userActions
      ? userActions.applyDocumentIntent(connection.generation, intent)
      : connection.client.invoke(
          connection.buildCall(actionId, target, rpcJsonObject(intent.params), {
            expectedRevision: intent.expectedRevision,
            executionMode: "interactive",
          }),
          waiting,
        );
    // The gesture may complete after its caller stopped waiting. Only refresh UI rights then.
    void accepted
      .finally(() => {
        if (!lifetime.signal.aborted) invalidateActions();
      })
      .catch(() => {});
    const initial = await waitForHost(accepted, waiting);
    waiting.throwIfAborted();
    if (
      initial.actionId !== actionId ||
      initial.executionHostId !== target.hostId ||
      !sameTarget(initial.target, target)
    )
      throw new ContractValidationError(
        "Operation belongs to another workspace target",
      );
    updateOperation(initial);
    const operation = await waitForOperation(initial, waiting);
    waiting.throwIfAborted();
    let workspace: WorkspaceDocumentResult;
    if (intent.kind === "workspaceConfigurationImport") {
      if (operation.result?.kind !== "workspace_configuration_import")
        throw new ContractValidationError();
      const expected = intent.params.commandRevision;
      const actual = operation.result.value.commandRevision;
      if (
        expected == null
          ? actual != null
          : actual !== (BigInt(expected) + 1n).toString()
      )
        throw new ContractValidationError();
      workspace = operation.result.value.workspace;
    } else {
      if (operation.result?.kind !== "workspace")
        throw new ContractValidationError();
      workspace = operation.result.value;
    }
    const receipt = checkedWorkspace(workspace, target);
    if (BigInt(receipt.document.revision) <= BigInt(base.document.revision))
      throw new ContractValidationError(
        "Saved workspace revision did not advance",
      );
    if (
      selection === workspaceSelection &&
      state.workspace &&
      sameTarget(state.workspace.scope.target, target) &&
      BigInt(state.workspace.document.revision) <=
        BigInt(receipt.document.revision)
    )
      change({ workspace: receipt });
    invalidateActions();
    return receipt;
  }
  function saveFavorites(
    base: WorkspaceDocumentResult,
    params: FavoritesSaveParams,
    signal?: AbortSignal,
  ) {
    return saveDocument(
      base,
      "favorites.save",
      {
        kind: "favoritesSave",
        workspaceId: base.scope.target.id,
        expectedRevision: base.document.revision,
        params,
      },
      signal,
    );
  }
  function rebindDevice(
    base: WorkspaceDocumentResult,
    params: RebindParams,
    signal?: AbortSignal,
  ) {
    return saveDocument(
      base,
      "device.rebind",
      {
        kind: "deviceRebind",
        workspaceId: base.scope.target.id,
        expectedRevision: base.document.revision,
        params,
      },
      signal,
    );
  }
  async function recentConnections(signal?: AbortSignal) {
    const result = await queryCurrent(
      connection.buildQuery("recent.list", connection.hostTarget),
      signal,
    );
    if (result.kind !== "recent") throw new ContractValidationError();
    return result.value;
  }
  function workspaceTarget(workspaceId: string): Target {
    return {
      hostId: connection.attachment.hostId,
      kind: "workspace",
      id: workspaceId,
    };
  }
  async function readCommandLibrary(
    workspaceId: string,
    params: CommandLibraryReadParams,
    signal: AbortSignal,
  ) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const result = await connection.client.query(
      connection.buildQuery(
        "workspace.commands.read",
        workspaceTarget(workspaceId),
        rpcJsonObject(params),
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "command_library" ||
      result.value.records.view !== params.selection.view ||
      (params.revision != null && result.value.revision !== params.revision)
    )
      throw new ContractValidationError();
    const records = result.value.records;
    const selection = params.selection;
    if (
      (selection.view === "entry" &&
        records.view === "entry" &&
        records.command.summary.id !== selection.id) ||
      (selection.view === "commands" &&
        records.view === "commands" &&
        records.commands.some(
          (command) => command.groupId !== selection.groupId,
        )) ||
      ("nextCursor" in records &&
        records.nextCursor != null &&
        "after" in selection &&
        records.nextCursor === selection.after)
    )
      throw new ContractValidationError();
    return result.value;
  }

  async function openCommandLibrary(workspaceId: string, signal: AbortSignal) {
    if (!userActions?.openCommandLibrary)
      return readCommandLibrary(
        workspaceId,
        { selection: { view: "groups" } },
        signal,
      );
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const page = await waitForHost(
      userActions.openCommandLibrary(connection.generation, workspaceId),
      waiting,
    );
    if (page.records.view !== "groups") throw new ContractValidationError();
    return page;
  }

  async function changeCommandLibrary(
    workspaceId: string,
    revision: string,
    params: CommandLibraryChange,
    signal: AbortSignal,
  ) {
    const actionId = "workspace.commands.change";
    const target = workspaceTarget(workspaceId);
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const accepted = userActions
      ? userActions.applyDocumentIntent(connection.generation, {
          kind: "commandLibraryChange",
          workspaceId,
          expectedRevision: revision,
          params,
        })
      : connection.client.invoke(
          connection.buildCall(actionId, target, rpcJsonObject(params), {
            expectedRevision: revision,
            executionMode: "interactive",
          }),
          waiting,
        );
    const operation = await settleTargetAction(
      accepted,
      actionId,
      target,
      waiting,
    );
    return commandWriteRevision(operation, revision);
  }

  async function settleTargetAction(
    accepted: Promise<Operation>,
    actionId: string,
    target: Target,
    waiting: AbortSignal,
  ) {
    void accepted
      .finally(() => {
        if (!lifetime.signal.aborted) invalidateActions();
      })
      .catch(() => {});
    const initial = await waitForHost(accepted, waiting);
    if (
      initial.actionId !== actionId ||
      initial.executionHostId !== target.hostId ||
      !sameTarget(initial.target, target)
    )
      throw new ContractValidationError();
    updateOperation(initial);
    return waitForOperation(initial, waiting);
  }

  function commandWriteRevision(operation: Operation, revision: string) {
    const receipt = operation.result;
    if (
      receipt?.kind !== "command_library_revision" ||
      BigInt(receipt.value.revision) <= BigInt(revision)
    )
      throw new ContractValidationError();
    return receipt.value.revision;
  }

  async function importCommandArchive(
    workspaceId: string,
    revision: string,
    signal: AbortSignal,
  ) {
    if (!userActions)
      throw failure(
        "UNSUPPORTED_CAPABILITY",
        "Host file picker is unavailable",
      );
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    const file = await pickFile("commandArchiveSource", waiting);
    waiting.throwIfAborted();
    if (!file) return false;
    const operation = await settleTargetAction(
      userActions.applyDocumentIntent(connection.generation, {
        kind: "commandLibraryImport",
        workspaceId,
        expectedRevision: revision,
        params: { fileRef: file.reference },
      }),
      "workspace.commands.import",
      workspaceTarget(workspaceId),
      waiting,
    );
    commandWriteRevision(operation, revision);
    return true;
  }

  async function exportCommandArchive(
    workspaceId: string,
    revision: string,
    signal: AbortSignal,
  ) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    const file = await pickFile("commandArchiveTarget", waiting);
    waiting.throwIfAborted();
    if (!file) return false;
    const target = workspaceTarget(workspaceId);
    const actionId = "workspace.commands.export";
    const operation = await settleTargetAction(
      connection.client.invoke(
        connection.buildCall(
          actionId,
          target,
          rpcJsonObject({ fileRef: file.reference }),
          {
            expectedRevision: revision,
            executionMode: "interactive",
          },
        ),
        waiting,
      ),
      actionId,
      target,
      waiting,
    );
    const result = operation.result;
    if (
      result?.kind !== "reference" ||
      result.value.resultRef.hostId !== target.hostId ||
      result.value.resultRef.kind !== "file" ||
      result.value.resultRef.revision == null
    )
      throw new ContractValidationError();
    return true;
  }

  async function exportWorkspace(workspaceId: string, signal?: AbortSignal) {
    const result = await queryCurrent(
      connection.buildQuery("workspace.export", workspaceTarget(workspaceId)),
      signal,
    );
    if (result.kind !== "document_json") throw new ContractValidationError();
    return result.value;
  }
  async function previewWorkspaceImport(
    workspaceId: string,
    json: string,
    signal?: AbortSignal,
  ) {
    const result = await queryCurrent(
      connection.buildQuery(
        "workspace.importPreview",
        workspaceTarget(workspaceId),
        { json },
      ),
      signal,
    );
    if (result.kind !== "workspace_import_preview")
      throw new ContractValidationError();
    return result.value;
  }
  async function readWorkspaceStartupPlan(
    base: WorkspaceDocumentResult,
    signal: AbortSignal,
  ): Promise<WorkspaceStartupPlan> {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const { scope, document } = base;
    const target = workspaceTarget(scope.target.id);
    if (!sameTarget(scope.target, target)) throw new ContractValidationError();
    const result = await connection.client.query(
      connection.buildQuery("workspace.startupPlan", target, {
        workspaceRevision: document.revision,
      }),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "workspace_startup_plan" ||
      result.value.workspaceRevision !== document.revision ||
      result.value.scope.scopeId !== scope.scopeId ||
      !sameTarget(result.value.scope.target, target)
    )
      throw new ContractValidationError();
    return result.value;
  }

  async function inspectWorkspaceConfiguration(
    workspaceId: string,
    json: string,
    signal: AbortSignal,
  ) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const result = await connection.client.query(
      connection.buildQuery(
        "workspace.configuration.inspect",
        workspaceTarget(workspaceId),
        { json },
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "workspace_configuration_inspection")
      throw new ContractValidationError();
    return result.value;
  }

  async function importWorkspaceConfiguration(
    base: WorkspaceDocumentResult,
    preview: WorkspaceConfigurationInspection,
    json: string,
    signal?: AbortSignal,
  ) {
    if (preview.workspaceRevision !== base.document.revision)
      throw failure(
        "REVISION_CONFLICT",
        "Workspace changed since it was opened",
      );
    return saveDocument(
      base,
      "workspace.configuration.import",
      {
        kind: "workspaceConfigurationImport",
        workspaceId: base.scope.target.id,
        expectedRevision: preview.workspaceRevision,
        params: {
          json,
          ...(preview.commandRevision == null
            ? {}
            : { commandRevision: preview.commandRevision }),
        },
      },
      signal,
    );
  }

  async function exportWorkspaceConfiguration(
    workspaceId: string,
    params: WorkspaceConfigurationExportParams,
    signal: AbortSignal,
  ) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    const result = await connection.client.query(
      connection.buildQuery(
        "workspace.configuration.export",
        workspaceTarget(workspaceId),
        rpcJsonObject(params),
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "document_json") throw new ContractValidationError();
    return result.value;
  }

  async function checkAction(
    input: HostActionCheckInput,
    signal?: AbortSignal,
  ) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const result = await connection.client.query(
      connection.buildQuery("action.check", input.target, {
        actionId: input.actionId,
        params: input.params,
      }),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "action_check" ||
      result.value.actionId !== input.actionId ||
      result.value.target.hostId !== connection.attachment.hostId ||
      !sameTarget(result.value.target, input.target)
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readCatalog() {
    const items: ActionSpec[] = [];
    let next: { pageToken: string; catalogVersion: string } | undefined;
    for (;;) {
      const result = await connection.client.query(
        connection.buildQuery("catalog.list", connection.hostTarget, {
          pageSize: "100",
          ...next,
        }),
        lifetime.signal,
      );
      if (result.kind !== "catalog") throw new ContractValidationError();
      const { catalogVersion, nextPageToken } = result.value;
      items.push(...result.value.items);
      if (!nextPageToken) return { catalogVersion, items };
      next = { pageToken: nextPageToken, catalogVersion };
    }
  }

  function refreshCatalog(
    cause: "devices" | "refresh" | "notification",
  ): Promise<void> {
    lifetime.signal.throwIfAborted();
    if (cause === "notification") {
      // 撤权或换包时，即使动作列表未变也须重新查询安装与信任状态。
      publishedCatalogVersion = undefined;
      catalogDirty = true;
    }
    if (catalogPending) return catalogPending;
    catalogDirty = true;
    catalogPending = (async () => {
      let retries = 0;
      try {
        while (catalogDirty && !lifetime.signal.aborted) {
          catalogDirty = false;
          try {
            const { catalogVersion, items } = await readCatalog();
            // 设备上下线不应卸载无关的插件表单。授权可在同一版本内改变可见动作。
            if (
              !catalogDirty &&
              (cause !== "devices" ||
                publishedCatalogVersion !== catalogVersion ||
                state.catalog.length !== items.length ||
                items.some(
                  (action, i) => state.catalog[i]?.actionId !== action.actionId,
                ))
            ) {
              publishedCatalogVersion = catalogVersion;
              change({ catalog: items });
            }
            retries = 0;
          } catch (error) {
            if (catalogDirty) continue;
            if (
              !(error instanceof HostRequestError) ||
              error.code !== "CATALOG_CHANGED" ||
              retries >= 2
            )
              throw error;
            retries++;
            catalogDirty = true;
          }
        }
      } finally {
        catalogPending = undefined;
      }
    })();
    return catalogPending;
  }

  function startRefresh(
    enumerateDevices: boolean,
    cause: "devices" | "refresh" = "refresh",
  ) {
    // 元数据刷新是一次新的明确尝试；自动投影重建沿用 owner 的剩余预算。
    projectionFailures = 0;
    failedProjectionScopes.clear();
    let readingDevices = false;
    const pending = (async () => {
      await catalogListener;
      await refreshCatalog(cause);
      readingDevices = enumerateDevices && !connection.lanRoute;
      const devices = await connection.client.query(
        connection.buildQuery(
          readingDevices ? "device.refresh" : "device.list",
          connection.hostTarget,
        ),
        lifetime.signal,
      );
      if (devices.kind !== "devices") throw new ContractValidationError();
      readingDevices = false;
      // 远端先识别已共享的会话。仅共享会话时，打开视图不能落到新开设备。
      if (connection.lanRoute) await syncProjections();
      else if (!state.workspace)
        await loadWorkspace("default", undefined, { deferProjections: true });
      change({
        devices: devices.value.devices,
        devicesStale: devices.value.stale,
        // 已认证连接与设备目录已可用；历史投影不阻塞明确的设备连接。
        status: "ready",
      });
      if (!connection.lanRoute) await syncProjections();
      change({ status: "ready", error: null, errorSource: undefined });
    })()
      .catch((error: unknown) => {
        report(error, readingDevices ? "deviceRefresh" : undefined);
        if (error instanceof HostProjectionError) change({ status: "ready" });
        else if (state.status === "connecting") change({ status: "error" });
        throw error;
      })
      .finally(() => {
        if (refreshPending === pending) {
          refreshPending = undefined;
          refreshEnumerating = false;
        }
      });
    refreshPending = pending;
    refreshEnumerating = enumerateDevices;
    return pending;
  }
  async function refresh(options?: Parameters<HostContextValue["refresh"]>[0]) {
    lifetime.signal.throwIfAborted();
    // 跨窗定位要看到请求到达后的会话目录，不能只等先前已经发出的设备查询。
    if (options?.projectionsOnly && !options.enumerateDevices)
      return syncProjections();
    if (enumerationPending) return enumerationPending;
    if (!refreshPending)
      return startRefresh(options?.enumerateDevices === true);
    if (!options?.enumerateDevices || refreshEnumerating) return refreshPending;
    // 用户展开设备列表时需要真实枚举；不能被在途的缓存读取吞掉。
    const pending = refreshPending
      .catch(() => lifetime.signal.throwIfAborted())
      .then(() => {
        lifetime.signal.throwIfAborted();
        return startRefresh(true);
      })
      .finally(() => {
        if (enumerationPending === pending) enumerationPending = undefined;
      });
    enumerationPending = pending;
    return pending;
  }
  async function refreshChangedDeviceDirectory() {
    deviceDirectoryDirty = true;
    if (deviceDirectoryUpdating) return;
    deviceDirectoryUpdating = true;
    try {
      while (deviceDirectoryDirty && !lifetime.signal.aborted) {
        // 已发出的查询可能早于这次投影。当前轮结束后才读取有授权的最新列表。
        const active = enumerationPending ?? refreshPending;
        if (active) {
          await active.catch(() => undefined);
          continue;
        }
        deviceDirectoryDirty = false;
        await startRefresh(false, "devices").catch(() => undefined);
      }
    } finally {
      deviceDirectoryUpdating = false;
    }
  }
  async function invoke(input: HostInvocation, signal?: AbortSignal) {
    const { actionId, target, params, ...options } = input;
    try {
      const operation = await connection.client.invoke(
        connection.buildCall(actionId, target, params, options),
        signal ?? lifetime.signal,
      );
      updateOperation(operation);
      return operation;
    } catch (error) {
      if (
        error instanceof HostRequestError &&
        error.code === "PERMISSION_DENIED"
      )
        invalidateActions();
      throw error;
    }
  }
  async function rawQuery(query: Query, signal?: AbortSignal) {
    const reply = parseReply(
      await connection.transport.rawRequest(
        { method: "action.query", params: query },
        signal ?? lifetime.signal,
      ),
    );
    if (!reply.ok) throw new HostRequestError(reply.error);
    if (!("kind" in reply.result)) throw new ContractValidationError();
    return reply.result;
  }
  function referenceTarget(reference: ObjectRef): Target {
    return { hostId: reference.hostId, kind: reference.kind, id: reference.id };
  }
  async function metrics(signal?: AbortSignal) {
    const result = await queryCurrent(
      connection.buildQuery("host.metrics", connection.hostTarget),
      signal,
    );
    if (
      result.kind !== "host_metrics" ||
      result.value.hostId !== connection.attachment.hostId ||
      result.value.instanceEpoch !== connection.attachment.instanceEpoch
    )
      throw new ContractValidationError();
    return result.value;
  }
  function requireSessionTarget(target: Target) {
    if (
      target.hostId !== connection.attachment.hostId ||
      target.kind !== "session" ||
      target.id !== target.sessionId ||
      !target.sessionEpoch
    )
      throw new ContractValidationError();
  }
  async function sessionAnnotations(target: Target, signal?: AbortSignal) {
    requireSessionTarget(target);
    const result = await queryCurrent(
      connection.buildQuery("session.annotations", target, {}),
      signal,
    );
    if (result.kind !== "session_annotations")
      throw new ContractValidationError();
    return result.value.items;
  }
  async function annotateSession(
    target: Target,
    eventSeq: string,
    text: string,
  ) {
    lifetime.signal.throwIfAborted();
    requireSessionTarget(target);
    const actionId = "session.annotate";
    const call = connection.buildCall(
      actionId,
      target,
      { eventSeq, text },
      { executionMode: "independent" },
    );
    const operation = await settleTargetAction(
      connection.client.invoke(call, lifetime.signal),
      actionId,
      target,
      lifetime.signal,
    );
    if (
      operation.result?.kind !== "session_annotated" ||
      operation.result.value.eventSeq !== eventSeq
    )
      throw new ContractValidationError();
  }
  async function sessionMetrics(target: Target, signal?: AbortSignal) {
    requireSessionTarget(target);
    const result = await queryCurrent(
      connection.buildQuery("session.metrics", target, {}),
      signal,
    );
    if (
      result.kind !== "session_metrics" ||
      result.value.sessionId !== target.id ||
      result.value.sessionEpoch !== target.sessionEpoch ||
      result.value.instanceEpoch !== connection.attachment.instanceEpoch
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function sessionInputs(target: Target, signal?: AbortSignal) {
    requireSessionTarget(target);
    const result = await queryCurrent(
      connection.buildQuery("session.inputs", target, {}),
      signal,
    );
    if (
      result.kind !== "session_inputs" ||
      result.value.sessionId !== target.id ||
      result.value.sessionEpoch !== target.sessionEpoch
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readOperationSummary(
    operationId: string,
    signal?: AbortSignal,
  ): Promise<OperationSummary> {
    const waiting = signal
      ? AbortSignal.any([lifetime.signal, signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const result = await connection.client.query(
      connection.buildQuery("operation.get", connection.hostTarget, {
        operationId,
      }),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "operation") throw new ContractValidationError();
    const operation = result.value.operation;
    if (
      operation.operationId !== operationId ||
      operation.executionHostId !== connection.attachment.hostId
    )
      throw new ContractValidationError();
    return operationSummary(operation);
  }
  async function operationInput(operationId: string, signal?: AbortSignal) {
    const result = await rawQuery(
      connection.buildQuery("operation.input", connection.hostTarget, {
        operationId,
      }),
      signal,
    );
    if (result.kind !== "operation_input") throw new ContractValidationError();
    return result.value;
  }
  function pickFile(
    role: FileResourceRole,
    signal?: AbortSignal,
    selectedSessionId?: string,
  ) {
    if (!userActions)
      return Promise.reject(
        failure(
          "UNSUPPORTED_CAPABILITY",
          "This client has no Host file picker",
        ),
      );
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const session =
      role === "captureTarget"
        ? state.sessions.find(
            (value) =>
              value.sessionId === selectedSessionId &&
              value.state === "open" &&
              !value.readOnly,
          )
        : undefined;
    const device = session
      ? state.devices.find(
          (value) =>
            value.deviceId === session.deviceId &&
            value.hostId === connection.attachment.hostId,
        )
      : undefined;
    const pending =
      session && device
        ? userActions.chooseFile(role, connection.generation, {
            deviceName: device.systemName,
            baudRate: session.configuration.baudRate,
          })
        : userActions.chooseFile(role, connection.generation);
    void pending
      .finally(() => {
        if (!lifetime.signal.aborted) invalidateActions();
      })
      .catch(() => {});
    return waitForHost(pending, waiting);
  }
  const nativeLanTransfer =
    connection.lanRoute && !connection.browser
      ? nativeUserActions?.lanFileTransfer
      : undefined;
  const lanFileTransfer: HostContextValue["lanFileTransfer"] = nativeLanTransfer
    ? {
        choose(target, signal) {
          const waiting = signal
            ? AbortSignal.any([signal, lifetime.signal])
            : lifetime.signal;
          waiting.throwIfAborted();
          const pending = nativeLanTransfer
            .choose(connection.generation, target)
            .then(async (source) => {
              if (!source) return null;
              try {
                // 选择窗口可能跨过权限变化。返回时直接复查，不复用打开前的观察。
                const permission = await checkAction(
                  sessionWriteProbe(target),
                  waiting,
                );
                waiting.throwIfAborted();
                const readError = state.streams.get(target.id)?.error;
                if (
                  !permission.allowed ||
                  (readError instanceof HostRequestError &&
                    readError.code === "PERMISSION_DENIED")
                )
                  throw failure(
                    "PERMISSION_DENIED",
                    "Shared session access changed",
                  );
                return source;
              } catch (error) {
                await nativeLanTransfer
                  .release(connection.generation, source.ticket)
                  .catch(() => {});
                if (waiting.aborted) return null;
                throw error;
              }
            });
          return waitForHost(pending, waiting);
        },
        readSample(ticket, offset, length) {
          lifetime.signal.throwIfAborted();
          return waitForHost(
            nativeLanTransfer.readSample(
              connection.generation,
              ticket,
              offset,
              length,
            ),
            lifetime.signal,
          );
        },
        release(ticket) {
          return nativeLanTransfer.release(connection.generation, ticket);
        },
        send(ticket, options, signal, expectedRevision) {
          const waiting = signal
            ? AbortSignal.any([signal, lifetime.signal])
            : lifetime.signal;
          waiting.throwIfAborted();
          const pending = nativeLanTransfer
            .send(connection.generation, ticket, options, expectedRevision)
            .then(
              (operation) => {
                if (!lifetime.signal.aborted) {
                  updateOperation(operation);
                  // LAN exposes the admitted operation by ID, without Host-wide history.
                  // Keep watching after the initiating surface has stopped waiting.
                  void waitForOperation(
                    operation,
                    undefined,
                    "terminal",
                    250,
                  ).catch((error: unknown) => {
                    if (!lifetime.signal.aborted) report(error);
                  });
                }
                return operation;
              },
              (error: unknown) => {
                if (
                  !lifetime.signal.aborted &&
                  error instanceof HostRequestError &&
                  error.code === "PERMISSION_DENIED"
                )
                  invalidateActions();
                throw error;
              },
            );
          return waitForHost(pending, waiting);
        },
      }
    : undefined;
  const claimDrop = connection.lanRoute ? undefined : userActions?.claimDrop;
  const pickDroppedFile: HostContextValue["pickDroppedFile"] = claimDrop
    ? (drop, signal) => {
        if (drop.generation !== connection.generation)
          return Promise.resolve(null);
        const waiting = signal
          ? AbortSignal.any([signal, lifetime.signal])
          : lifetime.signal;
        waiting.throwIfAborted();
        const pending = claimDrop(connection.generation, drop.ticket);
        void pending
          .finally(() => {
            if (!lifetime.signal.aborted) invalidateActions();
          })
          .catch(() => {});
        return waitForHost(pending, waiting);
      }
    : undefined;

  function acceptOpenedSession(
    snapshot: SessionSnapshot,
    deviceId = snapshot.deviceId,
  ) {
    if (snapshot.deviceId !== deviceId) throw new ContractValidationError();
    const previous = state.sessions.find(
      (value) => value.sessionId === snapshot.sessionId,
    );
    if (
      previous?.sessionEpoch === snapshot.sessionEpoch &&
      previous.deviceId !== deviceId
    )
      throw new ContractValidationError();
    updateSession(snapshot);
    // 订阅可能先于打开回执推进到更新的修订，按当前状态决定能否接入。
    const current = sessionById(snapshot.sessionId);
    if (
      current.sessionEpoch !== snapshot.sessionEpoch ||
      current.deviceId !== deviceId
    )
      throw failure("EPOCH_MISMATCH", "Session changed while connecting");
    if (current.state !== "open")
      throw failure("SESSION_NOT_OPEN", "Session is no longer open");
    return current;
  }
  function trustedConnect(
    deviceId: string,
    signal?: AbortSignal,
    configuration: SerialConfiguration = defaults.serialConfiguration,
    transportParams?: OpenParams["transportParams"],
    binding?: OpenParams["binding"],
  ): Promise<SessionSnapshot> {
    if (!userActions)
      return open(deviceId, signal, configuration, transportParams, binding);
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    if (waiting.aborted) return Promise.reject(hostAbortError());
    let pending = pendingTrustedConnections.get(deviceId);
    if (pending && (transportParams !== undefined || binding !== undefined))
      return Promise.reject(
        failure("HOST_BUSY", "Device connection is pending"),
      );
    if (!pending) {
      pending = (async () => {
        const snapshot = await userActions
          .connectDevice(connection.generation, deviceId, {
            configuration,
            ...(transportParams === undefined ? {} : { transportParams }),
            ...(binding === undefined ? {} : { binding }),
          })
          .finally(() => {
            if (!lifetime.signal.aborted) invalidateActions();
          });
        if (lifetime.signal.aborted) throw hostAbortError();
        const session = acceptOpenedSession(snapshot, deviceId);
        readers.retryAuthorized(session);
        // 打开已由 Native 确认；元数据恢复的读失败不能改写这次实际操作的结果。
        void (async () => {
          try {
            await refreshPending;
          } catch {
            lifetime.signal.throwIfAborted();
          }
          if (!lifetime.signal.aborted) await refresh();
        })().catch((error: unknown) => {
          if (!lifetime.signal.aborted && state.error !== error) report(error);
        });
        return session;
      })();
      pendingTrustedConnections.set(deviceId, pending);
      void pending
        .finally(() => pendingTrustedConnections.delete(deviceId))
        .catch(() => {});
    }
    return waitForHost(pending, waiting);
  }
  const runConnectionSequenceIntent = connection.lanRoute
    ? undefined
    : userActions?.connectionSequenceIntent;
  const connectionSequenceIntent: HostContextValue["connectionSequenceIntent"] =
    runConnectionSequenceIntent &&
    ((intent, signal) => {
      const waiting = AbortSignal.any([signal, lifetime.signal]);
      waiting.throwIfAborted();
      const pending = (async () => {
        const result = await runConnectionSequenceIntent(
          connection.generation,
          intent,
        ).finally(() => {
          if (!lifetime.signal.aborted) invalidateActions();
        });
        lifetime.signal.throwIfAborted();
        if (result.kind === "accepted") {
          updateOperation(result.value);
          return result;
        }
        const session = acceptOpenedSession(result.value);
        readers.retryAuthorized(session);
        void syncProjections().catch((error: unknown) => {
          if (!lifetime.signal.aborted) report(error);
        });
        return { ...result, value: session };
      })();
      return waitForHost(pending, waiting);
    });
  const runScript = connection.lanRoute
    ? undefined
    : userActions?.runConfirmedScript;
  const runConfirmedScript: HostContextValue["runConfirmedScript"] =
    runScript &&
    ((intent, signal) => {
      const waiting = AbortSignal.any([signal, lifetime.signal]);
      waiting.throwIfAborted();
      const pending = runScript(connection.generation, intent).then(
        (operation) => {
          lifetime.signal.throwIfAborted();
          if (
            operation.requestId !== intent.requestId ||
            operation.actionId !== "swb.builtin.automation.script" ||
            operation.actorId !== connection.attachment.actorId ||
            operation.executionHostId !== intent.target.hostId ||
            !sameTarget(operation.target, intent.target)
          ) {
            throw new ContractValidationError(
              "Script admission belongs to another request",
            );
          }
          updateOperation(operation);
          return operation;
        },
      );
      return waitForHost(pending, waiting);
    });
  // A confirmed stop belongs to this Host connection, even when its tool closes.
  function stopScript(operationId: string) {
    const operation = state.operations.find(
      (item) => item.operationId === operationId,
    );
    if (
      lifetime.signal.aborted ||
      state.scriptStops?.get(operationId)?.pending ||
      !operation ||
      operation.actionId !== "swb.builtin.automation.script" ||
      operation.actorId !== connection.attachment.actorId ||
      operation.executionHostId !== connection.attachment.hostId ||
      operation.target.hostId !== connection.attachment.hostId ||
      (operation.state !== "queued" && operation.state !== "running")
    )
      return;
    const request = { pending: true } as const;
    change({
      scriptStops: new Map(state.scriptStops).set(operationId, request),
    });
    void requestOperationCancel(
      { checkAction, invoke, waitForOperation },
      operation,
      lifetime.signal,
    ).catch((failure: unknown) => {
      if (state.scriptStops?.get(operationId) !== request) return;
      change({
        scriptStops: new Map(state.scriptStops).set(operationId, {
          pending: false,
          failure,
        }),
      });
    });
  }
  function credentialRequests<
    I extends LocalCredentialIntent | LocalCredentialSequenceIntent,
  >(
    requests: Map<string, CredentialAttempt<I>>,
    actionId: "session.txCredential" | "swb.builtin.automation.sequence",
    submit: (
      generation: typeof connection.generation,
      intent: I,
    ) => Promise<Operation>,
  ) {
    const direct = actionId === "session.txCredential";
    function current(intent: I) {
      requireSessionTarget(intent.target);
      const attempt = requests.get(intent.target.id);
      if (attempt?.intent !== intent) throw new ContractValidationError();
      return attempt;
    }
    function check(intent: I, operation: Operation) {
      lifetime.signal.throwIfAborted();
      if (
        operation.requestId !== intent.requestId ||
        operation.actionId !== actionId ||
        operation.executionMode !== "independent" ||
        operation.actorId !== connection.attachment.actorId ||
        operation.executionHostId !== intent.target.hostId ||
        !sameTarget(operation.target, intent.target)
      )
        throw new ContractValidationError(
          "Credential operation belongs to another request",
        );
    }
    function accept(intent: I, operation: Operation, signal: AbortSignal) {
      check(intent, operation);
      const attempt = requests.get(intent.target.id);
      if (attempt?.intent === intent) {
        if (
          attempt.operationId &&
          attempt.operationId !== operation.operationId
        )
          throw new ContractValidationError();
        // 直发要核实终态。序列交给任务视图跟踪，面板已关闭时保留查询入口。
        if (direct) attempt.operationId = operation.operationId;
        else if (!signal.aborted) requests.delete(intent.target.id);
      }
      updateOperation(operation);
      return operation;
    }
    async function lookup(intent: I, signal: AbortSignal) {
      const attempt = current(intent);
      attempt.missing = false;
      const { actorId, requestContext } = connection.attachment;
      const result = await queryCurrent(
        connection.buildQuery(
          "operation.get",
          connection.hostTarget,
          attempt.operationId
            ? { operationId: attempt.operationId }
            : {
                actorId,
                requestContext,
                requestId: intent.requestId,
              },
        ),
        signal,
      );
      if (result.kind !== "operation" || current(intent) !== attempt)
        throw new ContractValidationError();
      return accept(intent, result.value.operation, signal);
    }
    async function run(intent: I, signal: AbortSignal, retry = false) {
      const waiting = AbortSignal.any([signal, lifetime.signal]);
      waiting.throwIfAborted();
      requireSessionTarget(intent.target);
      const id = intent.target.id;
      const previous = requests.get(id);
      if (previous && previous.intent !== intent)
        throw new ContractValidationError();
      if (
        direct &&
        (retry ? !previous?.missing || previous.operationId : !!previous)
      )
        throw new ContractValidationError();
      const attempt: CredentialAttempt<I> = { intent };
      requests.set(id, attempt);
      const pending = submit(connection.generation, intent).then(
        (operation) => accept(intent, operation, signal),
        (error: unknown) => {
          // 明确的首次拒绝允许修正。旧交接未明时，重试被拒不能排除先前已写入。
          if (
            !previous &&
            !attempt.operationId &&
            error instanceof HostRequestError &&
            [
              "NOT_FOUND",
              "INVALID_ARGUMENT",
              "PERMISSION_DENIED",
              "REVISION_CONFLICT",
              "READ_ONLY",
              "CONFIGURATION_PENDING",
              "CONTROL_UNKNOWN",
              "UNSUPPORTED_CAPABILITY",
            ].includes(error.code) &&
            requests.get(id) === attempt
          )
            requests.delete(id);
          throw error;
        },
      );
      return waitForHost(pending, waiting);
    }
    return {
      pending(target: Target) {
        const intent = requests.get(target.id)?.intent;
        return intent && sameTarget(intent.target, target) ? intent : undefined;
      },
      run,
      lookup,
      check,
      current,
    };
  }
  const saveCredential = userActions?.saveSerialCredential;
  const sendCredential = userActions?.sendConfirmedCredential;
  const direct =
    !connection.lanRoute && sendCredential
      ? credentialRequests(
          directRequests,
          "session.txCredential",
          sendCredential,
        )
      : undefined;
  const credential: HostContextValue["credential"] =
    saveCredential && direct
      ? {
          save(intent, signal) {
            const waiting = AbortSignal.any([signal, lifetime.signal]);
            waiting.throwIfAborted();
            const hostId = intent.hostId;
            const name = intent.name;
            const pending = saveCredential(connection.generation, intent).then(
              (reference) => {
                if (
                  !reference ||
                  reference.hostId !== hostId ||
                  reference.referenceId !== name ||
                  reference.slot !== name
                ) {
                  throw new ContractValidationError(
                    "Credential reply belongs to another reference",
                  );
                }
                return reference;
              },
            );
            return waitForHost(pending, waiting);
          },
          pending: direct.pending,
          send: direct.run,
          retry: (intent, signal) => direct.run(intent, signal, true),
          async lookup(intent, signal) {
            const attempt = direct.current(intent);
            try {
              return await direct.lookup(intent, signal);
            } catch (error) {
              if (
                !signal.aborted &&
                error instanceof HostRequestError &&
                error.code === "NOT_FOUND" &&
                direct.current(intent) === attempt &&
                !attempt.operationId
              ) {
                attempt.missing = true;
                return undefined;
              }
              throw error;
            }
          },
          async receipt(intent, admitted, signal) {
            const settled = await waitForOperation(
              admitted,
              signal,
              "terminal",
            );
            signal.throwIfAborted();
            direct.check(intent, settled);
            if (direct.current(intent).operationId !== settled.operationId)
              throw new ContractValidationError();
            directRequests.delete(intent.target.id);
            return settled;
          },
        }
      : undefined;
  const debugScript = connection.lanRoute
    ? undefined
    : userActions?.scriptDebug;
  const runSequence = userActions?.runConfirmedCredentialSequence;
  const sequence =
    runSequence &&
    credentialRequests(
      sequenceRequests,
      "swb.builtin.automation.sequence",
      runSequence,
    );
  const credentialSequence: HostContextValue["credentialSequence"] =
    sequence && {
      pending: sequence.pending,
      run: sequence.run,
      lookup: sequence.lookup,
    };
  const scriptDebug: HostContextValue["scriptDebug"] =
    debugScript &&
    ((operation, intent, signal) => {
      const waiting = AbortSignal.any([signal, lifetime.signal]);
      waiting.throwIfAborted();
      const { actorId, hostId } = connection.attachment;
      if (
        operation.actorId !== actorId ||
        operation.executionHostId !== hostId ||
        operation.target.hostId !== hostId ||
        operation.actionId !== "swb.builtin.automation.script"
      )
        throw new ContractValidationError(
          "Script debugger belongs to another operation",
        );
      return waitForHost(
        debugScript(connection.generation, operation.operationId, intent),
        waiting,
      );
    });
  async function fileMetadata(reference: ObjectRef, signal?: AbortSignal) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    if (
      reference.hostId !== connection.attachment.hostId ||
      reference.kind !== "file"
    )
      throw new ContractValidationError();
    const params: FileMetadataParams = { fileRef: reference };
    const result = await connection.client.query(
      connection.buildQuery(
        "file.metadata",
        referenceTarget(reference),
        params,
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "file_metadata" ||
      !sameTarget(result.value.fileRef, reference) ||
      result.value.fileRef.revision !== reference.revision
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readCaptureTail(reference: ObjectRef, signal?: AbortSignal) {
    if (reference.hostId !== connection.attachment.hostId)
      throw new ContractValidationError();
    const result = await rawQuery(
      connection.buildQuery("capture.tail", referenceTarget(reference), {
        captureRef: reference,
        maxRecords: "100",
        maxBytes: "262144",
      }),
      signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
    );
    if (
      result.kind !== "capture_tail" ||
      !sameTarget(result.value.captureRef, reference) ||
      (reference.revision !== undefined
        ? result.value.captureRef.revision !== reference.revision
        : reference.kind !== "capture" &&
          result.value.captureRef.revision !== undefined)
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function previewReplayTransmit(
    target: Target,
    selection: ReplayTransmitSelection,
    signal: AbortSignal,
  ) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    if (
      target.hostId !== connection.attachment.hostId ||
      target.kind !== "session" ||
      target.id !== target.sessionId ||
      !target.sessionEpoch
    )
      throw new ContractValidationError();
    const result = await connection.client.query(
      connection.buildQuery(
        "replay.transmit.preview",
        target,
        rpcJsonObject(selection),
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "replay_transmit_preview" ||
      result.value.target.hostId !== target.hostId ||
      result.value.target.kind !== target.kind ||
      result.value.target.id !== target.id ||
      result.value.target.sessionId !== target.sessionId ||
      result.value.target.sessionEpoch !== target.sessionEpoch ||
      result.value.captureRef.hostId !== selection.captureRef.hostId ||
      result.value.captureRef.kind !== selection.captureRef.kind ||
      result.value.captureRef.id !== selection.captureRef.id ||
      result.value.captureRef.revision !== selection.captureRef.revision ||
      result.value.bytesPerSecond !== selection.bytesPerSecond ||
      result.value.direction !== selection.direction
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readReplayPeer(target: Target, signal: AbortSignal) {
    const waiting = AbortSignal.any([signal, lifetime.signal]);
    waiting.throwIfAborted();
    if (
      target.hostId !== connection.attachment.hostId ||
      target.kind !== "session" ||
      target.id !== target.sessionId ||
      !target.sessionEpoch
    )
      throw new ContractValidationError();
    const result = await connection.client.query(
      connection.buildQuery("replay.peer.state", target),
      waiting,
    );
    waiting.throwIfAborted();
    if (
      result.kind !== "replay_peer_state" ||
      result.value.sessionId !== target.id ||
      result.value.sessionEpoch !== target.sessionEpoch
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function captureStatus(reference: ObjectRef, signal?: AbortSignal) {
    if (reference.hostId !== connection.attachment.hostId)
      throw new ContractValidationError();
    const result = await queryCurrent(
      connection.buildQuery("capture.status", referenceTarget(reference), {
        captureRef: reference,
      }),
      signal,
    );
    if (
      result.kind !== "capture_status" ||
      !sameTarget(result.value.captureRef, reference) ||
      (reference.revision !== undefined &&
        result.value.captureRef.revision !== reference.revision)
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readFile(params: FileReadParams, signal?: AbortSignal) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const result = await rawQuery(
      connection.buildQuery(
        "file.read",
        referenceTarget(params.fileRef),
        params,
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "file_read") throw new ContractValidationError();
    return result.value;
  }
  function readReplayRecord(
    reference: Extract<ReplayRecord, { kind: "reference" }>,
    signal?: AbortSignal,
  ) {
    return readRecord(
      reference,
      readFile,
      signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
    );
  }
  async function readFileReceipts(
    params: FileTransferReceiptsParams,
    signal?: AbortSignal,
  ) {
    const reference = params.receiptsRef;
    if (
      reference.hostId !== connection.attachment.hostId ||
      reference.kind !== "transfer_receipts"
    )
      throw new ContractValidationError();
    const result = await rawQuery(
      connection.buildQuery(
        "transfer.receiptsRead",
        referenceTarget(params.receiptsRef),
        params,
      ),
      signal,
    );
    if (
      result.kind !== "file_transfer_receipts" ||
      !sameTarget(result.value.receiptsRef, reference) ||
      (reference.revision !== undefined &&
        result.value.receiptsRef.revision !== reference.revision)
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readTransferProgress(
    params: FileTransferReadProgressParams,
    signal?: AbortSignal,
  ) {
    const reference = params.receiptsRef;
    if (
      reference.hostId !== connection.attachment.hostId ||
      reference.kind !== "transfer_receipts"
    )
      throw new ContractValidationError();
    const result = await rawQuery(
      connection.buildQuery(
        "transfer.readProgress",
        referenceTarget(reference),
        params,
      ),
      signal,
    );
    if (
      result.kind !== "file_transfer_read_progress" ||
      !sameTarget(result.value.receiptsRef, reference) ||
      (reference.revision !== undefined &&
        result.value.receiptsRef.revision !== reference.revision)
    )
      throw new ContractValidationError();
    return result.value;
  }
  async function readReplay(params: ReplayReadParams, signal?: AbortSignal) {
    const result = await rawQuery(
      connection.buildQuery("replay.read", sessionTarget(params), params),
      signal,
    );
    if (result.kind !== "replay_read") throw new ContractValidationError();
    return result.value;
  }
  async function searchReplay(
    params: ReplaySearchParams,
    signal?: AbortSignal,
  ) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const result = await rawQuery(
      connection.buildQuery(
        "replay.search",
        sessionTarget(params),
        rpcJsonObject(params),
      ),
      waiting,
    );
    waiting.throwIfAborted();
    if (result.kind !== "replay_search") throw new ContractValidationError();
    const { command } = params;
    const page = command.kind === "next" ? command.page : "1";
    const value = result.value;
    if (
      value.searchId !== command.searchId ||
      (command.kind === "stop"
        ? value.kind !== "stopped"
        : value.kind !== "page" || value.page !== page)
    )
      throw new ContractValidationError();
    return value;
  }
  function operationSignal(operation: Operation, signal?: AbortSignal) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    if (
      operation.executionHostId !== connection.attachment.hostId ||
      operation.target.hostId !== connection.attachment.hostId
    )
      throw new ContractValidationError("Operation belongs to another Host");

    return waiting;
  }
  function refreshOperation(operation: Operation, signal?: AbortSignal) {
    return queryOperation(operation, operationSignal(operation, signal));
  }
  async function queryOperation(operation: Operation, waiting: AbortSignal) {
    const id = operation.operationId;
    const result = await connection.client
      .query(
        connection.buildQuery("operation.get", connection.hostTarget, {
          operationId: id,
        }),
        waiting,
      )
      .catch((error: unknown) => {
        if (
          !waiting.aborted &&
          error instanceof HostRequestError &&
          error.code === "PERMISSION_DENIED"
        )
          removeOperationDetail(id);
        throw error;
      });
    waiting.throwIfAborted();
    if (
      result.kind !== "operation" ||
      !matchesOperationUpdate(result.value.operation, operation)
    )
      throw new ContractValidationError();
    updateOperation(result.value.operation);
    return result.value.operation;
  }
  async function waitForOperation(
    operation: Operation,
    signal?: AbortSignal,
    until: "running" | "succeeded" | "terminal" = "succeeded",
    pollIntervalMs = 50,
  ) {
    const waiting = operationSignal(operation, signal);
    while (
      !isOperationTerminal(operation.state) &&
      !(until === "running" && operation.state === "running")
    ) {
      await delayWithSignal(pollIntervalMs, waiting, hostAbortError);
      operation = await queryOperation(operation, waiting);
    }
    if (
      until !== "terminal" &&
      (operation.error ||
        (operation.state !== "succeeded" && operation.state !== until))
    ) {
      const error = operation.error
        ? new HostRequestError(operation.error)
        : failure("OPERATION_ABORTED", "Operation did not succeed");
      throw Object.assign(error, {
        executionHostId: operation.executionHostId,
        operationId: operation.operationId,
        operationState: operation.state,
      });
    }
    return operation;
  }
  function open(
    deviceId: string,
    signal?: AbortSignal,
    configuration: SerialConfiguration = defaults.serialConfiguration,
    transportParams?: OpenParams["transportParams"],
    binding?: OpenParams["binding"],
  ): Promise<SessionSnapshot> {
    if (signal?.aborted || lifetime.signal.aborted)
      return Promise.reject(hostAbortError());
    const current = state.sessions.find(
      (session) => session.deviceId === deviceId && session.state === "open",
    );
    if (current && transportParams === undefined && binding === undefined)
      return Promise.resolve(current);
    let pending = pendingOpens.get(deviceId);
    if (pending && (transportParams !== undefined || binding !== undefined))
      return Promise.reject(
        failure("HOST_BUSY", "Device connection is pending"),
      );
    if (!pending) {
      pending = (async () => {
        const target: Target = {
          hostId: connection.attachment.hostId,
          kind: "device",
          id: deviceId,
        };
        const operation = await waitForOperation(
          await invoke({
            actionId: "device.open",
            target,
            params: {
              configuration: { ...configuration },
              ...(transportParams === undefined ? {} : { transportParams }),
              ...(binding === undefined ? {} : { binding }),
            },
            executionMode: "interactive",
          }),
        );
        if (operation.result?.kind !== "opened")
          throw new ContractValidationError();
        const opened = operation.result.value;
        const result = await queryCurrent(
          connection.buildQuery("session.get", sessionTarget(opened)),
        );
        if (
          result.kind !== "session" ||
          result.value.sessionId !== opened.sessionId ||
          result.value.sessionEpoch !== opened.sessionEpoch ||
          BigInt(result.value.revision) < BigInt(opened.revision)
        )
          throw new ContractValidationError();
        const session = acceptOpenedSession(result.value, deviceId);
        void syncProjections().catch((error: unknown) => {
          if (!lifetime.signal.aborted) report(error);
        });
        return session;
      })();
      pendingOpens.set(deviceId, pending);
      void pending.finally(() => pendingOpens.delete(deviceId)).catch(() => {});
    }
    return waitForHost(pending, signal);
  }
  async function send(
    target: Target,
    bytes: Uint8Array,
    signal?: AbortSignal,
    writeWaitMs?: string,
    expectedRevision?: string,
    source?: SendSourceMetadata,
    rs485?: SendTurnaround,
  ) {
    const session = sessionById(target.id);
    if (
      target.hostId !== connection.attachment.hostId ||
      target.kind !== "session" ||
      target.id !== target.sessionId ||
      target.sessionEpoch !== session.sessionEpoch
    )
      throw failure(
        "EPOCH_MISMATCH",
        "Session connection changed before sending",
      );
    if (session.readOnly)
      throw failure("PERMISSION_DENIED", "Session is read only");
    return invoke(
      {
        actionId: "session.tx",
        target: { ...target },
        params: {
          bytesBase64: bytesToBase64(bytes),
          writeWaitMs: writeWaitMs ?? session.configuration.writeWaitMs,
          ...(rs485 && { rs485 }),
          ...(source && {
            sourceText: source.sourceText,
            transforms: source.transforms,
          }),
        },
        executionMode: "interactive",
        expectedRevision,
      },
      signal,
    );
  }
  async function takeover(
    target: Target,
    actorId: string,
    signal?: AbortSignal,
  ) {
    const waiting = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    waiting.throwIfAborted();
    const session = target.sessionId && sessionById(target.sessionId);
    if (
      !session ||
      !sameTarget(target, sessionTarget(session)) ||
      session.state !== "open"
    )
      throw failure(
        "EPOCH_MISMATCH",
        "Session connection changed before takeover",
      );
    if (actorId === connection.attachment.actorId)
      throw failure("PERMISSION_DENIED", "Takeover requires another actor");
    const pending = userActions?.takeoverSession
      ? userActions.takeoverSession(connection.generation, target, actorId)
      : requestBrowserTakeover(target, actorId, waiting);
    const operation = await waitForHost(pending, waiting);
    if (
      operation.actionId !== "session.takeover" ||
      !sameTarget(operation.target, target)
    )
      throw new ContractValidationError("Invalid takeover operation");
    updateOperation(operation);
    try {
      const settled = await waitForOperation(operation, waiting);
      if (settled.result?.kind !== "takeover")
        throw new ContractValidationError("Invalid takeover result");
      return settled;
    } finally {
      invalidateActions();
    }
  }
  async function requestBrowserTakeover(
    target: Target,
    actorId: string,
    waiting: AbortSignal,
  ) {
    if (!connection.browser)
      throw failure("PERMISSION_DENIED", "A paired browser is required");
    const reply = parseReply(
      await connection.transport.request(
        {
          method: "browser.takeover",
          params: { kind: "request", target, actorId },
        },
        waiting,
      ),
    );
    if (!reply.ok) throw new HostRequestError(reply.error);
    if (!("operation" in reply.result))
      throw new ContractValidationError("Invalid takeover operation");
    return reply.result.operation;
  }
  async function decideBrowserTakeover(id: string, approve: boolean) {
    if (
      !userActions?.decideBrowserTakeover ||
      id !== state.pendingTakeover?.takeoverId
    )
      throw failure(
        "NOT_FOUND",
        "Browser takeover is no longer awaiting confirmation",
      );
    lifetime.signal.throwIfAborted();
    return waitForHost(
      userActions.decideBrowserTakeover(connection.generation, id, approve),
      lifetime.signal,
    );
  }
  function watchSession(
    sessionId: string,
    listener: () => void,
    expectedEpoch?: string,
  ): () => void {
    if (expectedEpoch === undefined)
      return readers.watch(sessionById(sessionId), listener);
    const session = state.sessions.find(
      (item) =>
        item.sessionId === sessionId &&
        item.sessionEpoch === expectedEpoch &&
        item.state === "open",
    );
    return session ? readers.watch(session, listener, true) : () => {};
  }
  const readableCommandLibrary: CommandLibraryAccess = {
    owner: JSON.stringify([
      connection.attachment.hostId,
      connection.attachment.instanceEpoch,
      connection.generation,
    ]),
    open: openCommandLibrary,
    read: readCommandLibrary,
  };
  const writableCommandLibrary: CommandLibraryAccess = {
    ...readableCommandLibrary,
    change: changeCommandLibrary,
    bodyFiles: connection.browser ? { kind: "browser" } : undefined,
  };
  const desktopCommandLibrary: CommandLibraryAccess = {
    ...writableCommandLibrary,
    bodyFiles: connection.lanRoute
      ? undefined
      : {
          kind: "native",
          choose: (signal) => pickFile("source", signal),
          pickDroppedFile,
          fileMetadata,
          readFile,
        },
    files: {
      importArchive: importCommandArchive,
      exportArchive: exportCommandArchive,
    },
  };
  function commandLibraryForState() {
    if (state.status !== "ready") return undefined;
    if (userActions?.openCommandLibrary) return desktopCommandLibrary;
    if (
      !state.catalog.some(
        ({ actionId }) => actionId === "workspace.commands.read",
      )
    )
      return undefined;
    return state.catalog.some(
      ({ actionId }) => actionId === "workspace.commands.change",
    )
      ? writableCommandLibrary
      : readableCommandLibrary;
  }
  const browserFile: HostContextValue["browserFile"] = connection.browser && {
    hasPending: (target) => hasPendingBrowserFile(connection, target),
    async send(target, file, draft, report, signal, expectedRevision) {
      try {
        const operation = await sendBrowserFile(
          connection,
          target,
          file,
          draft,
          report,
          AbortSignal.any([signal, lifetime.signal]),
          expectedRevision,
        );
        if (operation && !lifetime.signal.aborted) updateOperation(operation);
        return operation;
      } catch (error) {
        if (
          error instanceof HostRequestError &&
          error.code === "PERMISSION_DENIED"
        )
          invalidateActions();
        throw error;
      }
    },
    async recover(target, signal) {
      signal.throwIfAborted();
      const operation = await recoverBrowserFile(connection, target, "submit");
      if (operation && !lifetime.signal.aborted) updateOperation(operation);
      signal.throwIfAborted();
      return operation;
    },
  };
  const browserSequence: HostContextValue["browserSequence"] =
    connection.browser && {
      hasPending: (target) => hasPendingBrowserSequence(connection, target),
      async send(target, draft, report, signal) {
        try {
          const operation = await sendBrowserSequence(
            connection,
            target,
            draft,
            report,
            AbortSignal.any([signal, lifetime.signal]),
          );
          if (operation && !lifetime.signal.aborted) updateOperation(operation);
          return operation;
        } catch (error) {
          if (
            error instanceof HostRequestError &&
            error.code === "PERMISSION_DENIED"
          )
            invalidateActions();
          throw error;
        }
      },
      async recover(target, signal) {
        signal.throwIfAborted();
        const operation = await recoverBrowserFile(
          connection,
          target,
          "submitSequence",
        );
        if (operation && !lifetime.signal.aborted) updateOperation(operation);
        signal.throwIfAborted();
        return operation;
      },
    };
  const actions = {
    browserFile,
    browserSequence,
    credential,
    refresh,
    metrics,
    sessionAnnotations,
    annotateSession,
    sessionMetrics,
    sessionInputs,
    operationInput,
    readOperationSummary,
    pickFile,
    lanFileTransfer,
    pickDroppedFile,
    trustedConnect,
    connectionSequenceIntent,
    runConfirmedScript,
    stopScript,
    credentialSequence,
    scriptDebug,
    readFile,
    fileMetadata,
    readReplayRecord,
    captureStatus,
    readReplayPeer,
    previewReplayTransmit,
    readCaptureTail,
    readFileReceipts,
    readTransferProgress,
    readReplay,
    searchReplay,
    loadWorkspace,
    listWorkspaces,
    saveWorkspace,
    saveFavorites,
    rebindDevice,
    recentConnections,
    exportWorkspace,
    previewWorkspaceImport,
    readWorkspaceStartupPlan,
    inspectWorkspaceConfiguration,
    importWorkspaceConfiguration,
    exportWorkspaceConfiguration,
    watchOperation,
    refreshOperation,
    waitForOperation,
    checkAction,
    watchActions,
    open,
    send,
    takeover:
      userActions?.takeoverSession || connection.browser ? takeover : undefined,
    manageSerialBridge: serialBridgeRequest
      ? async (params: SerialBridgeParams, signal?: AbortSignal) => {
          const waiting = signal
            ? AbortSignal.any([signal, lifetime.signal])
            : lifetime.signal;
          waiting.throwIfAborted();
          const reply = parseReply({
            ok: true,
            result: await waitForHost(
              serialBridgeRequest(connection.generation, params),
              waiting,
            ),
          });
          if (
            !reply.ok ||
            !("serialBridge" in reply.result) ||
            !sameTarget(reply.result.target, params.target)
          )
            throw new ContractValidationError("Invalid serial bridge status");
          return reply.result;
        }
      : undefined,
    decideBrowserTakeover: userActions?.decideBrowserTakeover
      ? decideBrowserTakeover
      : undefined,
    invoke,
    watchSession,
    setReceiveIdleMs: readers.setReceiveIdleMs,
  };
  const catalogListener = connection
    .onCatalogChanged(() => {
      if (lifetime.signal.aborted) return;
      invalidateActions();
      void refreshCatalog("notification").catch((error: unknown) => {
        if (!lifetime.signal.aborted) report(error);
      });
    })
    .then((stop) => {
      if (lifetime.signal.aborted) stop();
      else lifetime.signal.addEventListener("abort", stop, { once: true });
    })
    .catch((error: unknown) => {
      if (!lifetime.signal.aborted)
        reportClientError(error, "Host catalog notifications");
    });
  return {
    ...actions,
    getSnapshot() {
      refreshStreamViews();
      return (snapshot ??= { ...actions, state, connection, commandLibrary });
    },
    subscribe(listener: (streamOnly: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      lifetime.abort();
      sequenceRequests.clear();
      directRequests.clear();
      clearTimeout(deferredNotification);
      pendingStreamViews.clear();
      state = { ...state, streams: new Map() };
      snapshot = undefined;
      for (const projection of projections.values()) projection.close();
      readers.dispose();
      projections.clear();

      operationWatchers.clear();
      listeners.clear();
      connection.dispose();
    },
  };
}
