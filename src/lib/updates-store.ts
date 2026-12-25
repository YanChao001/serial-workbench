import { useSyncExternalStore } from "react";
import { updateConfigured } from "./update-availability";
import { isRecord } from "./settings-model";
import {
  checkForUpdate,
  downloadAndInstallUpdate,
  getUpdateSnapshot,
  onUpdateProgress,
  type UpdateStatus,
  type UpdateProgress,
} from "./tauri";

type Phase =
  | "idle"
  | "checking"
  | "ready"
  | "downloading"
  | "installing"
  | "installed"
  | "error";
type State = {
  phase: Phase;
  operationId: number;
  status: UpdateStatus | null;
  progress: UpdateProgress | null;
  error: unknown;
};
type Backend = {
  check: typeof checkForUpdate;
  install: typeof downloadAndInstallUpdate;
  snapshot: typeof getUpdateSnapshot;
  listen: typeof onUpdateProgress;
};
const STAGES = {
  checking: 0,
  checked: 1,
  downloading: 2,
  installing: 3,
  installed: 4,
  failed: 4,
  cancelled: 4,
};
const running = (phase: Phase) =>
  phase === "checking" || phase === "downloading" || phase === "installing";
const finite = (value: number | null, positive = false) =>
  value !== null && Number.isFinite(value) && value >= (positive ? 1 : 0)
    ? value
    : null;

/** 每个 WebView 独立维护状态，通过操作 ID 协调其他窗口的广播 */
export function createUpdatesStore(backend: Backend) {
  let state: State = {
    phase: "idle",
    operationId: 0,
    status: null,
    progress: null,
    error: null,
  };
  // 阶段同步阻止重复提交。原生终态可能先于命令返回，旧回执只属于发起它的操作。
  let latestCommand = 0;
  let refreshing:
    { owner: number; operationId: number; pending: Promise<void> } | undefined;
  let stage: keyof typeof STAGES | null = null;
  const listeners = new Set<() => void>();
  const getSnapshot = () => state;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  function update(patch: Partial<State>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  function accept(value: UpdateProgress) {
    if (
      !Number.isSafeInteger(value.operationId) ||
      value.operationId < 1 ||
      state.phase === "installed"
    )
      return;
    if (
      value.operationId < state.operationId ||
      !Object.hasOwn(STAGES, value.stage)
    )
      return;
    const same = value.operationId === state.operationId;
    if (
      same &&
      stage &&
      ((stage === "checked" && value.stage === "checked") ||
        stage === "installed" ||
        stage === "failed" ||
        stage === "cancelled" ||
        STAGES[value.stage] < STAGES[stage])
    )
      return;
    let downloaded = finite(value.downloaded);
    let total = finite(value.total, true);
    if (same && value.stage === "downloading" && stage === "downloading") {
      downloaded = Math.max(downloaded ?? 0, state.progress?.downloaded ?? 0);
      total ??= state.progress?.total ?? null;
    }
    const progress = { ...value, downloaded, total };
    const common = {
      operationId: value.operationId,
      progress,
      status: value.status ?? (same ? state.status : null),
    };
    stage = value.stage;
    switch (value.stage) {
      case "checking":
        update({ ...common, phase: "checking", status: null, error: null });
        break;
      case "checked":
        update({
          ...common,
          phase: "ready",
          status: value.status,
          error: null,
        });
        break;
      case "downloading":
      case "installing":
        update({ ...common, phase: value.stage, error: null });
        break;
      case "installed":
        update({ ...common, phase: "installed", error: null });
        break;
      case "cancelled":
        update({ ...common, phase: "ready", progress: null, error: null });
        break;
      case "failed":
        update({
          ...common,
          phase: "error",
          status: null,
          error: value.error ?? new Error("Update operation failed"),
        });
        break;
    }
  }

  async function checkUpdates() {
    if (running(state.phase) || state.phase === "installed") return;
    const owner = ++latestCommand;
    const operationId = state.operationId;
    update({ phase: "checking", status: null, progress: null, error: null });
    try {
      const status = await backend.check();
      if (owner !== latestCommand) return;
      accept({
        operationId: status.operationId,
        stage: "checked",
        downloaded: null,
        total: null,
        status,
        error: null,
      });
    } catch (error) {
      if (owner !== latestCommand) return;
      const current = getSnapshot();
      if (current.operationId === operationId) {
        // 旁观窗口可能漏掉了整次安装。已安装待重启时原生端也返回忙。
        if (isRecord(error) && error.code === "UPDATE_BUSY") {
          await recoverOperation(operationId, owner);
          if (owner !== latestCommand || state.operationId !== operationId)
            return;
        }
        update({ phase: "error", status: null, error });
      } else if (current.phase === "checking") {
        // 检查失败的回执不含操作编号。漏收终态时只从本机恢复，不能把本窗错误归给别窗。
        await recoverOperation(operationId, owner);
      }
    }
  }

  // 原生检查和安装各自分配新编号。上次结果不能恢复本次安装确认。
  async function recoverOperation(previousId: number, owner: number) {
    if (state.operationId !== previousId && !running(state.phase)) return;
    const latest = await backend.snapshot().catch(() => null);
    if (owner === latestCommand && latest && latest.operationId > previousId)
      accept(latest);
  }

  async function restoreUpdateStatus() {
    if (state.phase === "installed") return;
    if (running(state.phase)) {
      // 已收到首条广播时，同一编号也可能有新进度或终态。新命令尚未取得编号时保留等待。
      if (state.progress) await refreshUpdateStatus();
      return;
    }
    await recoverOperation(state.operationId, latestCommand);
  }

  async function installUpdate(operationId: number) {
    if (
      operationId !== state.operationId ||
      state.phase !== "ready" ||
      !state.status?.configured ||
      !state.status.available
    )
      return;
    const owner = ++latestCommand;
    update({ phase: "downloading", progress: null, error: null });
    let failure: unknown;
    try {
      await backend.install(operationId);
    } catch (error) {
      failure = error;
    }
    if (owner !== latestCommand) return;
    // Windows 协调程序接手后命令也会成功返回，只有快照或广播能确认安装终态。
    await recoverOperation(operationId, owner);
    if (owner !== latestCommand || state.operationId !== operationId) return;
    // 未读回取消后的新编号时不能继续使用上次安装确认。
    const cancelled = isRecord(failure) && failure.code === "USER_CANCELLED";
    update({
      phase: "error",
      status: null,
      progress: null,
      error: cancelled
        ? { code: "UPDATE_CANDIDATE_CHANGED" }
        : (failure ?? { code: "UPDATE_STATUS_UNKNOWN" }),
    });
  }

  // 仅读取本机快照。失去广播的旁观窗口也能恢复，不能再发起检查或安装。
  async function refreshUpdateStatus() {
    const before = state;
    if (!running(before.phase)) return true;
    const owner = latestCommand;
    const { operationId } = before;
    // 窗口恢复和手动刷新可共用一次读取。新命令或新编号无需等旧请求结束。
    if (refreshing?.owner !== owner || refreshing.operationId !== operationId) {
      const pending = backend
        .snapshot()
        .catch(() => null)
        .then((latest) => {
          // 首条广播可能丢失。新编号到达前不能用上次检查的快照恢复安装确认。
          if (
            owner === latestCommand &&
            latest &&
            (before.progress || latest.operationId > operationId)
          )
            accept(latest);
        });
      refreshing = { owner, operationId, pending };
    }
    const request = refreshing;
    try {
      await request.pending;
      return state !== before;
    } finally {
      if (refreshing === request) refreshing = undefined;
    }
  }

  async function attachUpdateEvents() {
    // 订阅本身也可能晚于本窗的新命令完成。尚未取得操作编号时，旧快照不能恢复安装确认。
    const owner = latestCommand;
    const waitingForId = running(state.phase) && !state.progress;
    let stopped = false;
    const stop = await backend.listen((value) => {
      if (!stopped) accept(value);
    });
    if (!waitingForId && owner === latestCommand) {
      void backend
        .snapshot()
        .then((value) => {
          if (!stopped && owner === latestCommand && value) accept(value);
        })
        .catch((error: unknown) => {
          if (!stopped && state.phase === "idle")
            update({ phase: "error", error });
        });
    }
    return () => {
      if (!stopped) {
        stopped = true;
        stop();
      }
    };
  }

  return {
    getSnapshot,
    subscribe,
    checkUpdates,
    installUpdate,
    refreshUpdateStatus,
    restoreUpdateStatus,
    attachUpdateEvents,
  };
}

const store = createUpdatesStore({
  check: checkForUpdate,
  install: downloadAndInstallUpdate,
  snapshot: getUpdateSnapshot,
  listen: onUpdateProgress,
});
function canCheckUpdates() {
  const { phase, status } = store.getSnapshot();
  return !running(phase) && phase !== "installed" && updateConfigured(status);
}

export function useCanCheckUpdates() {
  return useSyncExternalStore(
    store.subscribe,
    canCheckUpdates,
    canCheckUpdates,
  );
}

export async function checkUpdates() {
  if (canCheckUpdates()) await store.checkUpdates();
}
export const installUpdate = store.installUpdate;
export const refreshUpdateStatus = store.refreshUpdateStatus;
export const restoreUpdateStatus = store.restoreUpdateStatus;
export const attachUpdateEvents = store.attachUpdateEvents;
export const getUpdatesSnapshot = store.getSnapshot;
export function useUpdates() {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
