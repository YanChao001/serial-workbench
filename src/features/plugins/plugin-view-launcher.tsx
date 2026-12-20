import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  NodePackageView,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PluginNotice } from "./plugin-error";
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

function retiredFeed(reason: unknown) {
  const code = nativeErrorCode(reason);
  return (
    code === "CATALOG_CHANGED" ||
    code === "NOT_FOUND" ||
    code === "UNSUPPORTED_CAPABILITY"
  );
}

function sessionKey(session: SessionSnapshot) {
  return JSON.stringify([session.sessionId, session.sessionEpoch]);
}

export function PluginViewLauncher({
  connection,
  packageId,
  displayName,
  archiveSha256,
  views,
}: {
  connection: HostConnection;
  packageId: string;
  displayName: string;
  archiveSha256: string;
  views: readonly NodePackageView[];
}) {
  const { t, language } = useI18n();
  const { state, invoke, waitForOperation, checkAction } = useHost();
  const id = useId();
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<{
    connection: HostConnection;
    session: string;
    range: typeof defaultRange;
  }>();
  const [busy, setBusy] = useState(false);
  const [browserView, setBrowserView] = useState<BrowserViewOpen | null>(null);
  const [error, setError] = useState<{
    reason: unknown;
    exporting: boolean;
  } | null>(null);
  const [saved, setSaved] = useState(false);
  const [scope, setScope] = useState<{
    connection: HostConnection;
    session: string;
  }>();
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);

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
  const sessions = useMemo(
    () => state.sessions.filter((session) => session.state === "open"),
    [state.sessions],
  );
  const session =
    sessions.find((session) => sessionKey(session) === selected) ??
    (selected === "" && sessions.length === 1 ? sessions[0] : undefined);
  const active =
    !scope ||
    (scope.connection === connection &&
      sessions.some((item) => sessionKey(item) === scope.session));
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
    if (!feeds?.size) return;
    const openSessions = new Set(sessions.map(sessionKey));
    for (const [key, feed] of feeds) {
      if (!openSessions.has(feed.session)) feeds.delete(key);
    }
  }, [connection, sessions]);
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
  if (!available.length && !exports.length) return null;

  const selection = session ? sessionKey(session) : "";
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
  function canRun(actionId: string) {
    return (
      !!session &&
      !busy &&
      (!sampled.has(actionId) || (startValid && countValid))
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

  async function run(
    actionId: string,
    view?: NodePackageView,
    opener?: HTMLElement,
  ) {
    if (!session || pending.current || !canRun(actionId)) return;
    const params: Record<string, string | number> = sampled.has(actionId)
      ? { startEventSeq: range.start, sampleCount: Number(range.count) }
      : {};
    const inputs = JSON.stringify([actionId, params]);
    const owner = new AbortController();
    pending.current = owner;
    setBusy(true);
    setError(null);
    setSaved(false);
    const sessionIdentity = sessionKey(session);
    setScope({ connection, session: sessionIdentity });
    const feedKey =
      view?.feed === "derived"
        ? JSON.stringify([packageId, view.id, sessionIdentity])
        : null;
    const remembered = feedKey
      ? derivedFeeds.get(connection)?.get(feedKey)
      : undefined;
    let operationId =
      remembered?.archiveSha256 === archiveSha256 &&
      remembered.inputs === inputs
        ? remembered.operationId
        : null;
    const target = {
      kind: "session",
      hostId: connection.hostTarget.hostId,
      id: session.sessionId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    };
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
          if (!retiredFeed(reason)) throw reason;
          forgetFeed();
          operationId = null;
        }
        owner.signal.throwIfAborted();
      }
      if (!operationId) {
        const accepted = await invoke(
          {
            actionId,
            target,
            params,
            executionMode: feedKey || !view ? "independent" : "interactive",
          },
          owner.signal,
        );
        owner.signal.throwIfAborted();
        const operation = await waitForOperation(
          accepted,
          owner.signal,
          feedKey ? "running" : "succeeded",
        );
        owner.signal.throwIfAborted();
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
        title: displayName,
        locale: language,
        dark: document.documentElement.classList.contains("dark"),
      };
      if (connection.browser) {
        setBrowserView({
          title: presentation.title,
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
      if (retiredFeed(reason)) forgetFeed();
      setError({ reason, exporting: !view });
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        if (!owner.signal.aborted) setBusy(false);
      }
    }
  }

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
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={id} className="text-xs">
            {t("plugins.viewSession")}
          </Label>
          <Select
            disabled={busy}
            value={session ? sessionKey(session) : ""}
            onValueChange={(value) => {
              setSelected(value);
              setError(null);
              setSaved(false);
            }}
          >
            <SelectTrigger id={id} className="max-w-full">
              <SelectValue placeholder={t("plugins.selectViewSession")} />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((session, index) => {
                const device = state.devices.find(
                  (device) => device.deviceId === session.deviceId,
                );
                return (
                  <SelectItem
                    key={sessionKey(session)}
                    value={sessionKey(session)}
                  >
                    {device?.systemName ??
                      t("plugins.viewSessionNumber", { number: index + 1 })}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        {sampled.size > 0 && (
          <>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-start"} className="text-xs">
                {t("plugins.chartStart")}
              </Label>
              <Input
                id={id + "-start"}
                className="w-[22ch] max-w-full font-mono"
                inputMode="numeric"
                autoComplete="off"
                disabled={busy || !session}
                value={range.start}
                onChange={(e) => editRange({ start: e.currentTarget.value })}
                aria-invalid={!startValid}
                aria-describedby={startValid ? undefined : id + "-range-error"}
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-count"} className="text-xs">
                {t("plugins.chartCount")}
              </Label>
              <Input
                id={id + "-count"}
                className="w-24 font-mono"
                inputMode="numeric"
                autoComplete="off"
                disabled={busy || !session}
                value={range.count}
                onChange={(e) => editRange({ count: e.currentTarget.value })}
                aria-invalid={!countValid}
                aria-describedby={countValid ? undefined : id + "-range-error"}
              />
            </div>
          </>
        )}
        {available.map((view, index) => (
          <Button
            key={view.id}
            size="sm"
            disabled={!canRun(view.actionId)}
            onClick={(event) =>
              void run(view.actionId, view, event.currentTarget)
            }
          >
            {available.length === 1
              ? t("plugins.openView")
              : t("plugins.openViewNumber", { number: index + 1 })}
          </Button>
        ))}
        {exports.map(({ actionId, label }) => (
          <Button
            key={actionId}
            size="sm"
            variant="outline"
            disabled={!canRun(actionId)}
            onClick={() => void run(actionId)}
          >
            {t(label)}
          </Button>
        ))}
      </div>
      {sampled.size > 0 && (!startValid || !countValid) && (
        <p
          className="text-sm text-destructive"
          id={id + "-range-error"}
          role="alert"
        >
          {t("plugins.chartRangeError")}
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
