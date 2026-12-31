import {
  usePluginViewWaits,
  sameLaunch,
  type LaunchScope,
  type ViewWait,
} from "./use-plugin-view-waits";
import {
  type ComponentProps,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import type { NodePackageView } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isOperationActive } from "@/lib/operation-state";
import { GuardedActionButton } from "../workbench/guarded-action-button";
import { SingleTokenInput } from "../workbench/single-token-input";
import {
  keepComposition,
  useSingleLinePreedit,
} from "../workbench/use-draft-input";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import { Label } from "@/components/ui/label";
import { pluginViewTitles } from "./plugin-card";
import { PluginSessionSelect } from "./plugin-session-select";
import {
  usePluginSessions,
  usePluginSessionChoice,
} from "./use-plugin-sessions";
import { PluginNotice, retiredPluginView } from "./plugin-error";
import { BrowserPluginView, type BrowserViewOpen } from "./browser-plugin-view";
import {
  hostCloseNodeView,
  hostOpenNodeView,
  hostSaveChartArtifact,
} from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useHost } from "@/providers/host-context";
import { HostRequestError } from "@serial-workbench/host-client";
import type { HostConnection } from "@/lib/host-client";
import { nativeErrorCode } from "@/lib/native-error";

// 以公开采样参数识别 SDK 图表，自建包也可用。文件导出仍按包身份单独授权。
function supportsSampling(schema: unknown) {
  if (!isRecord(schema) || !isRecord(schema.properties)) return false;
  const { startEventSeq, sampleCount } = schema.properties;
  return (
    isRecord(startEventSeq) &&
    startEventSeq.type === "string" &&
    startEventSeq.default === "1" &&
    isRecord(sampleCount) &&
    sampleCount.type === "integer" &&
    sampleCount.minimum === 1 &&
    sampleCount.maximum === 128 &&
    sampleCount.default === 3
  );
}
const defaultRange = { start: "1", count: "3" };

type DerivedFeed = {
  actionId: string;
  generation: string;
  inputs: string;
  session: string;
  archiveSha256: string;
  operationId: string;
};
const derivedFeeds = new WeakMap<HostConnection, Map<string, DerivedFeed>>();
const chartPackages = ["swb.reference.chart", "swb.builtin.chart"];
const chartFormats = [
  {
    suffix: "exportSvg",
    mime: "image/svg+xml",
    label: "plugins.exportChartSvg",
  },
  { suffix: "exportCsv", mime: "text/csv", label: "plugins.exportChartCsv" },
  { suffix: "exportPng", mime: "image/png", label: "plugins.exportChartPng" },
] as const;

type LauncherRef = RefObject<HTMLButtonElement | null>;

// 打开、停止等待和继续等待共用一个位置。对话框关闭时应回到当前按钮。
function LaunchButton({
  activate,
  ...props
}: Omit<ComponentProps<typeof GuardedActionButton>, "ref" | "onClick"> & {
  activate: (opener: LauncherRef) => void;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <GuardedActionButton
      {...props}
      ref={opener}
      onClick={() => activate(opener)}
    />
  );
}

export function PluginViewLauncher({
  connection,
  packageId,
  displayName,
  generation,
  archiveSha256,
  views,
}: {
  connection: HostConnection;
  packageId: string;
  displayName: string | undefined;
  generation: string;
  archiveSha256: string;
  views: readonly NodePackageView[];
}) {
  const { t, language } = useI18n();
  const locale = useRef(language);
  useLayoutEffect(() => {
    locale.current = language;
  }, [language]);
  const { state, invoke, waitForOperation, checkAction } = useHost();
  const id = useId();
  const sessionActions = useMemo(
    () =>
      new Map(
        state.catalog
          .filter((action) => action.targetKinds.includes("session"))
          .map((action) => [action.actionId, action]),
      ),
    [state.catalog],
  );
  const available = views.filter((view) => sessionActions.has(view.actionId));
  const sessions = usePluginSessions(connection.hostTarget.hostId);
  const { tasks, update } = usePluginViewWaits(
    connection,
    packageId,
    generation,
    archiveSha256,
    sessions,
    sessionActions,
  );
  const latest = tasks.at(-1);
  const {
    current: session,
    select: setSelected,
    missing,
  } = usePluginSessionChoice(sessions, latest?.session);
  const [draft, setDraft] = useState(
    () =>
      latest && {
        connection,
        session: latest.session,
        range: latest.range,
      },
  );
  const [busy, setBusy] = useState(false);
  const [browserView, setBrowserView] = useState<BrowserViewOpen | null>(null);
  const [error, setError] = useState<{
    reason: unknown;
    exporting: boolean;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const [scope, setScope] = useState<LaunchScope>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    // 从缓存页面返回时不恢复轮询，保留任务供用户主动继续。
    setBusy(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, []);

  const active =
    !scope ||
    (scope.connection === connection &&
      sessions.some((item) => item.key === scope.session) &&
      sessionActions.has(scope.actionId));
  useLayoutEffect(() => {
    if (active) return;
    // Retire only this view and its waiter. Accepted tasks remain owned by the Host.
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setBrowserView(null);
    setError(null);
    setSaved(false);
    setScope(undefined);
  }, [active]);
  useLayoutEffect(() => {
    const feeds = derivedFeeds.get(connection);
    const openSessions = new Set(sessions.map((s) => s.key));
    if (!feeds?.size) return;
    for (const [key, feed] of feeds) {
      if (!openSessions.has(feed.session) || !sessionActions.has(feed.actionId))
        feeds.delete(key);
    }
  }, [connection, sessions, sessionActions]);
  const exports =
    !connection.browser && chartPackages.includes(packageId)
      ? chartFormats
          .map((format) => ({
            ...format,
            actionId: `${packageId}.${format.suffix}`,
          }))
          .filter(
            ({ actionId, mime }) =>
              sessionActions.get(actionId)?.outputSchema[
                "x-swb-file-result"
              ] === mime,
          )
      : [];
  const controls = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    if (!missing || busy || !hadFocus.current) return;
    if (
      document.activeElement === document.body ||
      controls.current?.contains(document.activeElement)
    )
      document.getElementById(id)?.focus();
  }, [missing, busy, id]);
  const selection = session?.key ?? "";
  const range =
    draft?.connection === connection && draft.session === selection
      ? draft.range
      : defaultRange;
  const startValid = !!parseU64(range.start);
  const countValid = !!parseU64(range.count) && Number(range.count) <= 128;
  const sampled = new Set(
    [...available.filter((view) => view.feed === "derived"), ...exports]
      .map((item) => item.actionId)
      .filter((actionId) =>
        supportsSampling(sessionActions.get(actionId)?.inputSchema),
      ),
  );
  const {
    input: startInput,
    composing: editingStart,
    reset: resetStart,
  } = useSingleLinePreedit(range.start, (start) => editRange({ start }));
  const {
    input: countInput,
    composing: editingCount,
    reset: resetCount,
  } = useSingleLinePreedit(range.count, (count) => editRange({ count }));
  const composing = editingStart || editingCount;
  const showRange = sampled.size > 0;
  useLayoutEffect(() => {
    resetStart();
    resetCount();
  }, [connection, selection, showRange, resetStart, resetCount]);
  function canRun(actionId: string) {
    return (
      !!session &&
      !busy &&
      (!sampled.has(actionId) || (!composing && startValid && countValid))
    );
  }
  function editRange(change: Partial<typeof defaultRange>) {
    setDraft({
      connection,
      session: selection,
      range: { ...range, ...change },
    });
    setError(null);
    setSaved(false);
  }

  function parameters(actionId: string): Record<string, string | number> {
    return sampled.has(actionId)
      ? { startEventSeq: range.start, sampleCount: Number(range.count) }
      : {};
  }

  const resumable = tasks.filter(
    (item) =>
      item.connection === connection &&
      item.session === selection &&
      item.inputs ===
        JSON.stringify([item.actionId, parameters(item.actionId)]),
  );
  const waiting =
    busy && scope && resumable.find((item) => sameLaunch(item, scope));

  const waitMessage = waiting
    ? "plugins.waitingForTask"
    : !busy && resumable.length > 0
      ? "plugins.waitStopped"
      : undefined;
  const waitNotice = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (waitMessage && controls.current?.contains(document.activeElement))
      waitNotice.current?.scrollIntoView({ block: "nearest" });
  }, [waitMessage]);

  function stopWaiting(task: ViewWait) {
    if (!pending.current || task !== waiting) return;
    pending.current.abort();
    pending.current = null;
    setBusy(false);
  }

  // 以完整清单命名，动作暂时撤下时其他视图仍保持原名。
  const prefix = packageId + ".";
  const stripPrefix = views.every(
    (view) => view.id.startsWith(prefix) && view.id.length > prefix.length,
  );
  function viewName(view: NodePackageView) {
    if (views.length === 1) return undefined;
    return stripPrefix ? view.id.slice(prefix.length) : view.id;
  }

  async function run(
    launch: LaunchScope,
    view: NodePackageView | undefined,
    opener: LauncherRef,
    resume?: ViewWait,
  ) {
    const { actionId } = launch;
    if (!session || pending.current || !canRun(actionId)) return;
    const params = parameters(actionId);
    const inputs = JSON.stringify([actionId, params]);
    const owner = new AbortController();
    pending.current = owner;
    setBusy(true);
    setError(null);
    setSaved(false);
    const sessionIdentity = session.key;
    setScope(launch);
    const feedKey =
      view?.feed === "derived"
        ? JSON.stringify([packageId, view.id, sessionIdentity])
        : null;
    const remembered = feedKey
      ? derivedFeeds.get(connection)?.get(feedKey)
      : undefined;
    let operationId =
      !resume &&
      remembered?.generation === generation &&
      remembered.archiveSha256 === archiveSha256 &&
      remembered.inputs === inputs
        ? remembered.operationId
        : null;
    const { target } = session;
    function forgetFeed() {
      const feeds = derivedFeeds.get(connection);
      if (feedKey && feeds?.get(feedKey)?.operationId === operationId)
        feeds.delete(feedKey);
    }
    try {
      if (operationId && connection.browser && view?.feed === "derived") {
        try {
          const access = await checkAction(
            {
              actionId: "node.views.assetRead",
              target: {
                kind: "operation",
                hostId: target.hostId,
                id: operationId,
              },
              params: { viewId: view.id, offset: "0" },
            },
            owner.signal,
          );
          if (!access.allowed)
            throw new HostRequestError({
              code: "PERMISSION_DENIED",
              message: "Plugin view authorization changed",
              retryable: false,
            });
        } catch (reason) {
          if (owner.signal.aborted) return;
          if (!retiredPluginView(reason)) throw reason;
          forgetFeed();
          operationId = null;
        }
        owner.signal.throwIfAborted();
      }
      if (!operationId) {
        const accepted =
          resume?.operation ??
          (await invoke(
            {
              actionId,
              target,
              params,
              executionMode: feedKey || !view ? "independent" : "interactive",
            },
            owner.signal,
          ));
        owner.signal.throwIfAborted();
        if (!resume) {
          const needsWait =
            isOperationActive(accepted.state) &&
            !(feedKey && accepted.state === "running");
          update(
            launch,
            needsWait
              ? { ...launch, inputs, operation: accepted, range }
              : undefined,
          );
        }
        const operation = await waitForOperation(
          accepted,
          owner.signal,
          feedKey ? "running" : "succeeded",
        );
        owner.signal.throwIfAborted();
        update(launch);
        if (
          !operation.dependencies?.some(
            (item) => item.id === packageId && item.digest === archiveSha256,
          )
        )
          throw new ContractValidationError(
            "Plugin archive changed during the operation",
          );
        operationId = operation.operationId;
        if (feedKey) {
          const feeds =
            derivedFeeds.get(connection) ?? new Map<string, DerivedFeed>();
          feeds.set(feedKey, {
            actionId,
            generation,
            session: sessionIdentity,
            inputs,
            archiveSha256,
            operationId,
          });
          derivedFeeds.set(connection, feeds);
        }
      }
      if (!view) {
        const written = await hostSaveChartArtifact(
          connection.generation,
          operationId,
        );
        if (!owner.signal.aborted) setSaved(written);
        return;
      }
      const presentation = {
        titles: pluginViewTitles(packageId, displayName, viewName(view)),
        locale: locale.current,
        dark: document.documentElement.classList.contains("dark"),
      };
      if (connection.browser) {
        setBrowserView({
          titles: presentation.titles,
          dark: presentation.dark,
          operationId,
          viewId: view.id,
          packageId,
          archiveSha256,
          target,
          opener,
          forgetFeed: feedKey ? forgetFeed : undefined,
        });
        return;
      }
      const opened = await hostOpenNodeView(
        connection.generation,
        operationId,
        view.id,
        presentation,
      );
      if (owner.signal.aborted) await hostCloseNodeView(opened);
    } catch (reason) {
      if (owner.signal.aborted) return;
      const retired = retiredPluginView(reason);
      if (retired) forgetFeed();
      if (
        retired ||
        nativeErrorCode(reason) === "PERMISSION_DENIED" ||
        (isRecord(reason) && "operationState" in reason)
      )
        update(launch);
      setError({ reason, exporting: !view });
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setBusy(false);
      }
    }
  }

  function actionButton(
    actionId: string,
    label: string,
    view?: NodePackageView,
  ) {
    const launch = {
      connection,
      session: selection,
      actionId,
      viewId: view?.id,
    };
    const stop = waiting && sameLaunch(waiting, launch) ? waiting : undefined;
    const resume = resumable.find((item) => sameLaunch(item, launch));
    const submitting = busy && scope && sameLaunch(scope, launch) && !stop;
    return (
      <LaunchButton
        key={view?.id ?? actionId}
        scope={JSON.stringify([
          generation,
          archiveSha256,
          selection,
          actionId,
          sampled.has(actionId) ? range : undefined,
          stop ? "stop" : busy ? "busy" : resume ? "resume" : "start",
          resume?.operation.operationId,
          sampled.has(actionId) && composing,
        ])}
        size="sm"
        variant={view ? "default" : "outline"}
        className="h-auto max-w-full min-h-[var(--control-small-height,1.5rem)] min-w-0 whitespace-normal wrap-anywhere"
        title={view && views.length > 1 ? view.id : undefined}
        {...(composing && sampled.has(actionId) && !stop && keepComposition)}
        disabled={!canRun(actionId) && !stop && !submitting}
        aria-disabled={submitting || undefined}
        aria-busy={submitting || undefined}
        aria-describedby={
          (stop || resume) && waitMessage ? id + "-wait" : undefined
        }
        onKeyDown={guardActionEnter}
        activate={(opener) => {
          if (stop) stopWaiting(stop);
          else if (!submitting) void run(launch, view, opener, resume);
        }}
      >
        {stop
          ? t("plugins.stopWaiting")
          : resume
            ? t("plugins.resumeWaiting", { action: label })
            : label}
      </LaunchButton>
    );
  }

  if (!available.length && !exports.length) return null;
  if (!sessions.length)
    return (
      <p className="text-sm text-muted-foreground">
        {t("plugins.noViewSession")}
      </p>
    );

  return (
    <div className="grid gap-2">
      <PluginNotice
        error={error?.reason}
        message={
          error?.exporting ? "plugins.chartExportError" : "plugins.viewError"
        }
      />
      <div
        ref={controls}
        className="flex flex-wrap items-end gap-2"
        onFocusCapture={() => {
          hadFocus.current = true;
        }}
        onBlurCapture={({ target, relatedTarget }) => {
          // 禁用按钮时浏览器可能先失焦，再进入布局回调。
          hadFocus.current = !relatedTarget && target.matches(":disabled");
        }}
      >
        <div className="grid min-w-0 flex-[1_1_12rem] gap-1.5 [&>button]:w-full">
          <Label htmlFor={id} className="text-xs">
            {t("plugins.viewSession")}
          </Label>
          <PluginSessionSelect
            id={id}
            sessions={sessions}
            current={session}
            missing={missing}
            disabled={busy}
            onChange={(value) => {
              setSelected(value);
              setError(null);
              setSaved(false);
            }}
          />
        </div>
        {showRange && (
          <div
            key={selection}
            className="grid min-w-0 flex-[1_1_17rem] grid-cols-[minmax(0,1fr)_minmax(0,6rem)] items-end gap-2"
          >
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-start"} className="text-xs">
                {t("plugins.chartStart")}
              </Label>
              <SingleTokenInput
                id={id + "-start"}
                className="w-full font-mono"
                inputMode="numeric"
                disabled={busy || !session}
                {...startInput}
                aria-invalid={!startValid}
                aria-describedby={startValid ? undefined : id + "-start-error"}
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-count"} className="text-xs">
                {t("plugins.chartCount")}
              </Label>
              <SingleTokenInput
                id={id + "-count"}
                className="w-full font-mono"
                inputMode="numeric"
                disabled={busy || !session}
                {...countInput}
                aria-invalid={!countValid}
                aria-describedby={countValid ? undefined : id + "-count-error"}
              />
            </div>
          </div>
        )}
        {available.length > 0 && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {available.map((view) => {
              const name = viewName(view);
              return actionButton(
                view.actionId,
                name
                  ? t("plugins.openNamedView", { view: name })
                  : t("plugins.openView"),
                view,
              );
            })}
          </div>
        )}
        {exports.length > 0 && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {exports.map(({ actionId, label }) =>
              actionButton(actionId, t(label)),
            )}
          </div>
        )}
      </div>
      {showRange && (!startValid || !countValid) && (
        <div className="text-sm text-destructive" role="alert">
          {!startValid && (
            <p id={id + "-start-error"}>{t("plugins.chartStartError")}</p>
          )}
          {!countValid && (
            <p id={id + "-count-error"}>{t("plugins.chartCountError")}</p>
          )}
        </div>
      )}
      {waitMessage && (
        <p
          ref={waitNotice}
          id={id + "-wait"}
          role="status"
          className="mb-1 scroll-mb-1 text-sm text-muted-foreground"
        >
          {t(waitMessage)}
        </p>
      )}
      {active && browserView ? (
        <BrowserPluginView
          connection={connection}
          view={browserView}
          onClose={() => setBrowserView(null)}
        />
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("plugins.chartSaved")}
        </p>
      ) : null}
    </div>
  );
}
