import {
  UnsavedWorkContext as Context,
  UnsavedWorkScopeContext as ScopeContext,
  type UnsavedWork,
} from "./unsaved-work-context";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { HostContext } from "./host-context";
import { isOperationActive } from "@/lib/operation-state";
import { nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  onLifecycleRequest,
  onLifecycleFinished,
  onLifecycleExecuting,
  respondLifecycle,
  setWindowWorkState,
  type LifecycleRequest,
} from "@/lib/tauri";

export type { UnsavedWork } from "./unsaved-work-context";

export function UnsavedWorkScope({
  scope,
  children,
}: {
  scope: string;
  children: ReactNode;
}) {
  const registry = useContext(Context);
  useEffect(() => () => registry?.releaseScope(scope), [registry, scope]);
  return (
    <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>
  );
}

export function useRequestLeave() {
  const registry = useContext(Context);
  return useCallback(
    (scope: string, signal?: AbortSignal) =>
      registry?.requestLeave(scope, signal) ??
      Promise.resolve(!signal?.aborted),
    [registry],
  );
}

type RegisteredWork = { work: UnsavedWork; scope?: string };
type LeaveRequest =
  | { kind: "native"; value: LifecycleRequest; cancelling?: true }
  | { kind: "scope"; scope: string; settle: (allowed: boolean) => void };

function belongsTo(entry: RegisteredWork, request: LeaveRequest) {
  return (
    entry.work.dirty &&
    (request.kind === "native" || entry.scope === request.scope)
  );
}

/** 脏工作在离页后仍保留最后一个保存动作，保存成功或明确放弃后移除。 */
export function useUnsavedWork(work: UnsavedWork) {
  const registry = useContext(Context);
  const scope = useContext(ScopeContext);
  useEffect(() => {
    registry?.register(work, scope);
  });
  useEffect(() => () => registry?.unregister(work.id), [registry, work.id]);
}

type InstallActivity = {
  id: number;
  available: boolean;
  generation: string | undefined;
  sessions: ReadonlySet<string>;
  tasks: ReadonlySet<string>;
};

type InstallReview = InstallActivity & { manual: boolean; changed: boolean };

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

// 位于 LAN 路由外层，只在安装确认期间观察本机 Host，避免接收数据触发整个窗口重绘。
function ObserveInstallActivity({
  id,
  report,
}: {
  id: number;
  report: (activity: InstallActivity) => void;
}) {
  const host = useContext(HostContext);
  const state = host?.state;
  const available =
    state?.status === "ready" &&
    !state.error &&
    state.operationSummariesReady &&
    !host?.connection?.lanRoute;
  const generation = host?.connection?.generation;
  const sessions = useMemo(
    () =>
      new Set(
        state?.sessions
          .filter(
            ({ state, reconnect }) =>
              state === "open" ||
              state === "opening" ||
              state === "closing" ||
              (state === "disconnected" &&
                (reconnect?.state === "waiting" ||
                  reconnect?.state === "attempting")),
          )
          .map(({ sessionId, sessionEpoch, deviceId }) =>
            JSON.stringify([sessionId, sessionEpoch, deviceId]),
          ),
      ),
    [state?.sessions],
  );
  // 操作接纳可先于摘要推送。两个入口按修订合并，终态不能被旧进度覆盖。
  const tasks = useMemo(() => {
    const latest = new Map(
      state?.operationSummaries.map((op) => [op.operationId, op]),
    );
    for (const op of state?.operations ?? []) {
      const known = latest.get(op.operationId);
      if (!known || BigInt(op.revision) > BigInt(known.revision))
        latest.set(op.operationId, op);
    }
    return new Set(
      [...latest.values()]
        .filter(
          (op) =>
            op.actionId !== "client.updater.install" &&
            isOperationActive(op.state),
        )
        .map((op) => op.operationId),
    );
  }, [state?.operationSummaries, state?.operations]);
  useLayoutEffect(() => {
    report({ id, available, generation, sessions, tasks });
  }, [id, available, generation, sessions, tasks, report]);
  return null;
}

export function UnsavedWorkProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const items = useRef(new Map<string, RegisteredWork>());
  const operation = useRef<AbortController | null>(null);
  const requestId = useRef<number | null>(null);
  const completedThrough = useRef(0);
  const [revision, setRevision] = useState(0);
  const activeRequest = useRef<LeaveRequest | null>(null);
  const [request, setRequest] = useState<LeaveRequest | null>(null);
  const cancelling = request?.kind === "native" && request.cancelling === true;
  const installId =
    request?.kind === "native" && request.value.action === "install-update"
      ? request.value.id
      : undefined;
  const [review, setReview] = useState<InstallReview>();
  const latestReview = useRef<InstallReview | undefined>(undefined);
  const reportActivity = useCallback((activity: InstallActivity) => {
    const previous = latestReview.current;
    const changed = previous?.id === activity.id;
    // 同一批活动的重排或进度更新不撤销确认。等量换代也不能沿用原选择。
    if (
      changed &&
      previous.available === activity.available &&
      previous.generation === activity.generation &&
      sameIds(previous.sessions, activity.sessions) &&
      sameIds(previous.tasks, activity.tasks)
    )
      return;
    const next = {
      changed,
      ...activity,
      // 曾经要求用户确认的请求不能在任务结束时静默继续。
      manual:
        !activity.available ||
        activity.sessions.size > 0 ||
        activity.tasks.size > 0 ||
        changed,
    };
    latestReview.current = next;
    setReview(next);
  }, []);
  const install =
    installId !== undefined && review?.id === installId ? review : undefined;
  const checkingInstall = installId !== undefined && !install;
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [listening, setListening] = useState(false);
  const workReport = useRef<Promise<void> | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  // 监听与脏状态上报失败需要独立重试，单次请求失败只在对应弹窗里处理。
  const [protectionError, setProtectionError] = useState<unknown>(null);
  const [requestError, setError] = useState<unknown>(null);
  const error = request ? requestError : protectionError;
  const errorText = error === null ? null : nativeErrorText(error, t);
  const register = useCallback((work: UnsavedWork, scope?: string) => {
    const previous = items.current.get(work.id)?.work;
    items.current.set(work.id, { work, scope });
    if (
      (previous?.dirty ?? false) !== work.dirty ||
      (work.dirty &&
        (previous?.label !== work.label ||
          Boolean(previous?.save) !== Boolean(work.save)))
    )
      setRevision((v) => v + 1);
  }, []);
  const unregister = useCallback((id: string) => {
    const work = items.current.get(id)?.work;
    if (!work || (work.dirty && work.retainAfterUnmount !== false)) return;
    items.current.delete(id);
    if (work.dirty) setRevision((v) => v + 1);
  }, []);
  const finishScoped = useCallback((target: LeaveRequest, allowed: boolean) => {
    if (target.kind !== "scope" || activeRequest.current !== target) return;
    activeRequest.current = null;
    if (!allowed) operation.current?.abort();
    setRequest(null);
    setError(null);
    target.settle(allowed);
  }, []);
  const requestLeave = useCallback(
    (scope: string, signal?: AbortSignal): Promise<boolean> => {
      if (signal?.aborted || activeRequest.current || operation.current)
        return Promise.resolve(false);
      if (
        ![...items.current.values()].some(
          (entry) => entry.scope === scope && entry.work.dirty,
        )
      )
        return Promise.resolve(true);
      return new Promise((resolve) => {
        const target: LeaveRequest = {
          kind: "scope",
          scope,
          settle: (allowed) => {
            signal?.removeEventListener("abort", abort);
            resolve(allowed);
          },
        };
        const abort = () => finishScoped(target, false);
        signal?.addEventListener("abort", abort, { once: true });
        activeRequest.current = target;
        setError(null);
        setWaiting(false);
        setExecuting(false);
        setRequest(target);
      });
    },
    [finishScoped],
  );
  const releaseScope = useCallback(
    (scope: string) => {
      const target = activeRequest.current;
      if (target?.kind === "scope" && target.scope === scope)
        finishScoped(target, false);
    },
    [finishScoped],
  );
  const registry = useMemo(
    () => ({ register, unregister, requestLeave, releaseScope }),
    [register, unregister, requestLeave, releaseScope],
  );
  useEffect(() => {
    if (!isTauri() || !listening) return;
    let stopped = false;
    const report = async () => {
      if (stopped) return;
      try {
        await setWindowWorkState(
          [...items.current.values()].some(({ work }) => work.dirty),
        );
      } catch (reason) {
        if (!stopped) setProtectionError(reason);
      }
    };
    // 上一份投影结算后再发送，跳过等待期间已经过时的快照。
    workReport.current = workReport.current?.then(report) ?? report();
    return () => {
      stopped = true;
    };
  }, [revision, listening]);
  useEffect(() => {
    let stopped = false;
    const stops: (() => void)[] = [];
    const attach = (promise: Promise<() => void>) =>
      promise.then((stop) => {
        if (stopped) stop();
        else stops.push(stop);
      });
    const requests = attach(
      onLifecycleRequest((value) => {
        if (
          stopped ||
          value.id <= completedThrough.current ||
          (requestId.current !== null && value.id <= requestId.current)
        )
          return;
        operation.current?.abort();
        const current = activeRequest.current;
        if (current?.kind === "scope") finishScoped(current, false);
        requestId.current = value.id;
        const target: LeaveRequest = { kind: "native", value };
        activeRequest.current = target;
        setBusy(operation.current !== null);
        setExecuting(false);
        setError(null);
        setWaiting(false);
        setRequest(target);
      }),
    );
    const finished = attach(
      onLifecycleFinished((id) => {
        if (stopped) return;
        completedThrough.current = Math.max(completedThrough.current, id);
        if (requestId.current === id) {
          operation.current?.abort();
          activeRequest.current = null;
          requestId.current = null;
          setBusy(operation.current !== null);
          setRequest(null);
          setError(null);
          setWaiting(false);
          setExecuting(false);
        }
      }),
    );
    const execution = attach(
      onLifecycleExecuting((id) => {
        if (!stopped && requestId.current === id) setExecuting(true);
      }),
    );
    void Promise.all([requests, finished, execution])
      .then(() => {
        if (!stopped) {
          setListening(true);
        }
      })
      .catch((reason: unknown) => {
        if (!stopped) setProtectionError(reason);
      });
    const warn = (event: BeforeUnloadEvent) => {
      if ([...items.current.values()].some((v) => v.work.dirty)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      stopped = true;
      operation.current?.abort();
      const target = activeRequest.current;
      if (target?.kind === "scope") finishScoped(target, false);
      stops.forEach((stop) => stop());
      window.removeEventListener("beforeunload", warn);
    };
  }, [attempt, finishScoped]);
  const answer = useCallback(
    async (choice: "save" | "discard" | "cancel") => {
      if (
        !request ||
        activeRequest.current !== request ||
        cancelling ||
        executing ||
        ((operation.current || waiting) && choice !== "cancel")
      )
        return;
      if (choice === "cancel") {
        if (request.kind === "scope") {
          finishScoped(request, false);
          return;
        }
        // 先交接请求，再中止保存。旧回调和自动批准都不能覆盖正在提交的取消。
        const pending: LeaveRequest = { ...request, cancelling: true };
        activeRequest.current = pending;
        setRequest(pending);
        setError(null);
        operation.current?.abort();
        const id = request.value.id;
        try {
          await respondLifecycle(id, false);
          completedThrough.current = Math.max(completedThrough.current, id);
          if (activeRequest.current === pending) {
            activeRequest.current = null;
            requestId.current = null;
            setRequest(null);
            setWaiting(false);
            setBusy(operation.current !== null);
          }
        } catch (reason) {
          if (activeRequest.current === pending) {
            activeRequest.current = request;
            setRequest(request);
            setError(reason);
          }
        }
        return;
      }
      if (
        choice === "save" &&
        [...items.current.values()].some(
          (entry) => belongsTo(entry, request) && !entry.work.save,
        )
      )
        return;
      const controller = new AbortController();
      operation.current = controller;
      setBusy(true);
      setError(null);
      try {
        for (const entry of [...items.current.values()].filter((v) =>
          belongsTo(v, request),
        )) {
          const { work } = entry;
          // A callback may register a newer edit while an earlier save is pending.
          if (items.current.get(work.id)?.work !== work) continue;
          if (choice === "save") await work.save?.(controller.signal);
          else await work.discard(controller.signal);
          controller.signal.throwIfAborted();
          if (items.current.get(work.id)?.work === work)
            items.current.delete(work.id);
        }
        setRevision((v) => v + 1);
        controller.signal.throwIfAborted();
        if (
          activeRequest.current !== request ||
          [...items.current.values()].some((v) => belongsTo(v, request))
        )
          return;
        if (request.kind === "scope") finishScoped(request, true);
        else {
          // 保存或丢弃期间活动概况发生变化，旧选择不能确认新状态。
          if (
            request.value.action === "install-update" &&
            latestReview.current !== install
          )
            return;
          await respondLifecycle(request.value.id, true);
          if (activeRequest.current === request) setWaiting(true);
        }
      } catch (reason) {
        if (!controller.signal.aborted && activeRequest.current === request)
          setError(reason);
      } finally {
        if (operation.current === controller) {
          operation.current = null;
          setBusy(false);
        }
      }
    },
    [request, cancelling, waiting, executing, finishScoped, install],
  );
  useEffect(() => {
    if (
      request &&
      !cancelling &&
      !checkingInstall &&
      !install?.manual &&
      !busy &&
      !waiting &&
      error === null &&
      ![...items.current.values()].some((entry) => belongsTo(entry, request))
    )
      void answer("save");
  }, [
    request,
    cancelling,
    revision,
    busy,
    waiting,
    error,
    answer,
    checkingInstall,
    install?.manual,
  ]);
  const presented = useRef<
    | {
        request: LeaveRequest;
        labels: string[];
        canSave: boolean;
        count: number;
      }
    | undefined
  >(undefined);
  if (
    request &&
    (presented.current?.request !== request ||
      (!busy && !waiting && !executing))
  ) {
    const work = [...items.current.values()]
      .filter((entry) => belongsTo(entry, request))
      .map((entry) => entry.work);
    if (
      work.length ||
      presented.current?.request !== request ||
      install?.manual
    )
      presented.current = {
        request,
        labels: work.map((work) => work.label),
        canSave: work.every((work) => Boolean(work.save)),
        count: request.kind === "native" ? request.value.windows.length : 1,
      };
  }
  const phase = executing
    ? "executing"
    : cancelling
      ? "cancelling"
      : waiting
        ? "waiting"
        : busy
          ? "saving"
          : "prompt";
  const canContinue = phase === "prompt" && !checkingInstall;
  const status = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (phase === "cancelling") status.current?.focus();
  }, [phase]);
  const installOnly =
    installId !== undefined && !presented.current?.labels.length;
  return (
    <Context.Provider value={registry}>
      {children}
      {installId !== undefined && !waiting && !executing && (
        <ObserveInstallActivity id={installId} report={reportActivity} />
      )}
      <Dialog open={Boolean(errorText) && request === null} modal={false}>
        <DialogContent
          showCloseButton={false}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t("lifecycle.retryTitle")}</DialogTitle>
            <DialogDescription role="alert">{errorText}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setProtectionError(null);
                setListening(false);
                setAttempt((value) => value + 1);
              }}
            >
              {t("common.retry")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={request !== null}
        onOpenChange={(open) => {
          if (!open) void answer("cancel");
        }}
      >
        <DialogContent
          className="min-w-0 sm:max-w-xl"
          showCloseButton={!cancelling && !executing}
          {...confirmationKeys(
            busy || cancelling || executing,
            () => void answer("cancel"),
          )}
          data-lifecycle-request={
            request?.kind === "native" ? request.value.id : undefined
          }
          data-lifecycle-phase={phase}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>
              {t(installOnly ? "lifecycle.installTitle" : "lifecycle.title")}
            </DialogTitle>
            <DialogDescription>
              {installOnly
                ? t("lifecycle.installDescription")
                : request?.kind === "scope"
                  ? t("lifecycle.scopeDescription")
                  : t("lifecycle.description", {
                      count: presented.current?.count ?? 1,
                    })}
            </DialogDescription>
          </DialogHeader>
          {install?.manual && (
            <div className="space-y-1 text-sm">
              <p role="status">
                {install.changed && (
                  <span className="block">{t("lifecycle.installChanged")}</span>
                )}
                {install.available
                  ? t("lifecycle.installActivity", {
                      sessions: install.sessions.size,
                      tasks: install.tasks.size,
                    })
                  : t("lifecycle.installUnavailable")}
              </p>
              {!installOnly && <p>{t("lifecycle.installDescription")}</p>}
            </div>
          )}
          {!installOnly && (
            <ul className="list-inside list-disc text-sm">
              {presented.current?.labels.map((label, index) => (
                <li key={`${index}:${label}`}>{label}</li>
              ))}
            </ul>
          )}
          <div
            className={
              installOnly
                ? "overflow-y-auto text-sm empty:hidden"
                : "h-16 overflow-y-auto text-sm"
            }
            ref={status}
            tabIndex={errorText || cancelling ? 0 : undefined}
            data-lifecycle-status
          >
            {errorText ? (
              <p role="alert" className="text-destructive">
                {errorText}
              </p>
            ) : phase !== "prompt" ? (
              <p role="status">{t(`lifecycle.${phase}`)}</p>
            ) : null}
          </div>
          <DialogFooter className="sm:flex-wrap [&>button]:whitespace-normal">
            <DialogCancel disabled={executing || cancelling}>
              {t(installOnly ? "lifecycle.installLater" : "common.cancel")}
            </DialogCancel>
            {!installOnly && (
              <Button
                variant="secondary"
                disabled={!canContinue}
                onClick={() => void answer("discard")}
              >
                {t("lifecycle.discard")}
              </Button>
            )}
            {presented.current?.canSave && (
              <Button
                disabled={!canContinue}
                onClick={() => void answer("save")}
              >
                {installOnly
                  ? t("lifecycle.continueInstall")
                  : busy
                    ? t("lifecycle.saving")
                    : t("lifecycle.save")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Context.Provider>
  );
}
