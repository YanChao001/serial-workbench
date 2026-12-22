import {
  EllipsisIcon,
  ShieldCheckIcon,
  ShieldQuestionMarkIcon,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  NodePackageManifest,
  NodePackageSourceKey,
  NodePackageSummary,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNativeResource } from "@/hooks/use-native-resource";
import { useI18n } from "@/providers/i18n";
import type { HostConnection } from "@/lib/host-client";
import type { LocalNodeIntent } from "@/lib/tauri";
import { PluginMaterials } from "./plugin-materials";
import { PermissionDetails } from "./permission-details";
import { useAnalysisDrafts } from "./analysis-drafts";
import { PluginNotice, pluginErrorText } from "./plugin-error";
import { pluginDescription, pluginName } from "./plugin-card";
import { PluginViewLauncher } from "./plugin-view-launcher";
import { alignXyAction, statisticsPackage } from "./xy-analysis-model";
import {
  queryNode,
  loadNodeInstallation,
  type Confirmation,
} from "./node-management";

import { spectrumAction } from "./spectrum-report";
import { windowsAction } from "./windows-report";

import { espTraceAction, espTracePackage } from "./esp-trace-report";
import {
  httpPushAction,
  httpPushPackage,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";
const HttpPush = lazy(() => import("./http-push"));
const EspTrace = lazy(() => import("./esp-trace"));
const XyAnalysis = lazy(() => import("./xy-analysis"));
const SpectrumAnalysis = lazy(() => import("./spectrum-analysis"));
const WindowStatistics = lazy(() => import("./window-statistics"));

function ExtensionSummary({ manifest }: { manifest: NodePackageManifest }) {
  const { t } = useI18n();
  const { transports, parsers, views, themes } = manifest.contributes;
  const entries = [
    [t("plugins.declaredConnections"), transports.length],
    [t("plugins.declaredParsers"), parsers.length],
    [t("plugins.declaredViews"), views.length],
    [t("plugins.declaredThemes"), themes.length],
    [t("plugins.backgroundEntry"), "Node.js"],
    [
      t("plugins.webEntry"),
      t(manifest.webUi ? "plugins.entryDeclared" : "plugins.entryAbsent"),
    ],
  ] as const;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {t("plugins.declaredExtensions")}
      </summary>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-md bg-muted/50 p-2 sm:grid-cols-2">
        {entries.map(([label, value]) => (
          <div
            key={label}
            className="flex min-w-0 flex-wrap justify-between gap-x-2 wrap-anywhere"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function PackageDetails({
  connection,
  summary,
  revision,
  sources,
  blocked,
  run,
  confirm,
}: {
  connection: HostConnection;
  summary: NodePackageSummary;
  revision: string;
  sources: readonly NodePackageSourceKey[];
  blocked: boolean;
  run: (intent: LocalNodeIntent) => void;
  confirm: (confirmation: Confirmation) => void;
}) {
  const { t, language } = useI18n();
  const drafts = useAnalysisDrafts();
  const { id, archiveSha256, enabled, executionApproved } = summary;
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner;
    return () => owner.abort();
  }, []);
  const load = useCallback(async () => {
    const signal = lifetime.current?.signal;
    const installation = await loadNodeInstallation(
      connection,
      { id, archiveSha256: archiveSha256, expectedRevision: revision },
      signal,
    );
    const runtime = await queryNode(
      connection,
      "node.packages.runtime",
      { id },
      signal,
    );
    if (runtime.kind !== "node_package_runtime" || runtime.value.id !== id)
      throw new ContractValidationError();
    return { installation, runtime: runtime.value };
  }, [connection, id, archiveSha256, revision]);
  const { data, error, loading, reload } = useNativeResource(
    load,
    connection.browser ? true : undefined,
  );
  const manifest = data?.installation.manifest;
  const displayName = manifest?.displayName ?? summary.displayName;
  const name = pluginName(id, displayName, t, language === "zh");
  const description = manifest
    ? pluginDescription(id, manifest.description, t, language === "zh")
    : undefined;
  const version = manifest?.version ?? summary.version;
  const identity = version
    ? `${name} · ${t("plugins.version", { version })}`
    : name;
  const runtime = data?.runtime;
  const phase =
    runtime?.archiveSha256 === archiveSha256 ? runtime.phase : undefined;
  const transitional = phase === "starting" || phase === "stopping";
  useEffect(() => {
    if (!transitional || blocked || loading || error) return;
    const timer = window.setTimeout(() => void reload(), 1000);
    return () => window.clearTimeout(timer);
  }, [transitional, blocked, loading, error, reload]);

  const source = data?.installation.verifiedSource;
  const bundled = source?.source === "swb.product";
  const verified =
    source &&
    sources.some(
      (key) =>
        key.approved &&
        key.source === source.source &&
        key.keyId === source.keyId &&
        key.publicKeySha256 === source.publicKeySha256,
    );
  // 随包来源由 Host 用产品清单核验，不登记在用户批准的来源列表中。
  const viewSourceVerified = summary.sourceVerified && (bundled || verified);
  const sourceLabel = bundled
    ? t("plugins.bundledSource")
    : source
      ? t(
          verified ? "plugins.verifiedSource" : "plugins.sourceNoLongerTrusted",
          {
            source: source.source,
          },
        )
      : t("plugins.unverified");
  const params = { id, archiveSha256 };
  const canConfirmTrust = !blocked && !loading && !error && manifest;
  const status =
    phase === "starting"
      ? "plugins.starting"
      : phase === "stopping"
        ? "plugins.stopping"
        : enabled && phase === "failed"
          ? "plugins.failed"
          : null;

  function setEnabled(next: boolean) {
    run({
      kind: "setEnabled",
      expectedRevision: revision,
      params: { ...params, enabled: next },
    });
  }

  return (
    <div className="min-w-0 space-y-3">
      {description ? (
        <p className="max-w-prose wrap-anywhere text-sm">{description}</p>
      ) : null}
      {data ? (
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {verified || bundled ? (
            <ShieldCheckIcon aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <ShieldQuestionMarkIcon
              aria-hidden="true"
              className="size-4 shrink-0"
            />
          )}
          <span className="wrap-anywhere">{sourceLabel}</span>
        </p>
      ) : null}
      {manifest && !error ? (
        <div className="space-y-2" key={archiveSha256}>
          <ExtensionSummary manifest={manifest} />
          <PluginMaterials manifest={manifest} archiveSha256={archiveSha256} />
          <PermissionDetails permissions={manifest.permissions} />
        </div>
      ) : null}
      {!data && loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      ) : null}
      {status ? (
        <p
          role="status"
          className="wrap-anywhere text-sm text-muted-foreground"
        >
          {status === "plugins.failed"
            ? pluginErrorText(runtime?.error, status, t)
            : t(status)}
        </p>
      ) : null}
      <PluginNotice error={error} />
      {Boolean(error) && (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={loading}
          onClick={() => void reload()}
        >
          {t("common.retry")}
        </Button>
      )}

      {/* Keep management controls above panels that load and resize asynchronously. */}
      {!connection.browser && (data || !loading) ? (
        <div className="flex flex-wrap items-center gap-2">
          {!executionApproved ? (
            <Button
              size="sm"
              disabled={!canConfirmTrust}
              onClick={() => {
                if (!canConfirmTrust) return;
                confirm({
                  label: "plugins.confirmExecution",
                  description: "plugins.confirmExecutionDescription",
                  identity,
                  source: sourceLabel,
                  permissions: manifest.permissions,
                  intent: {
                    kind: "confirmExecutionTrust",
                    expectedRevision: revision,
                    params,
                  },
                });
              }}
            >
              {t("plugins.confirmExecution")}
            </Button>
          ) : !enabled || phase === "failed" ? (
            <Button
              size="sm"
              disabled={blocked || transitional}
              onClick={() => setEnabled(true)}
            >
              {t(enabled ? "plugins.retryActivation" : "plugins.enable")}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" disabled={blocked}>
                <EllipsisIcon aria-hidden="true" />
                {t("plugins.moreActions")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {enabled ? (
                <DropdownMenuItem onSelect={() => setEnabled(false)}>
                  {t("plugins.disable")}
                </DropdownMenuItem>
              ) : null}
              {executionApproved ? (
                <DropdownMenuItem
                  onSelect={() =>
                    confirm({
                      label: "plugins.revokeExecution",
                      description: "plugins.revokeExecutionDescription",
                      identity,
                      intent: {
                        kind: "revokeExecutionTrust",
                        expectedRevision: revision,
                        params,
                      },
                    })
                  }
                >
                  {t("plugins.revokeExecution")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                disabled={loading}
                onSelect={() => void reload()}
              >
                {t("plugins.refreshDetails")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() =>
                  confirm({
                    label: "plugins.uninstall",
                    description: "plugins.uninstallDescription",
                    identity,
                    intent: {
                      kind: "uninstall",
                      expectedRevision: revision,
                      params,
                    },
                  })
                }
              >
                {t("plugins.uninstall")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}

      {manifest &&
      runtime &&
      !blocked &&
      enabled &&
      executionApproved &&
      (!connection.browser || viewSourceVerified) &&
      phase === "active" ? (
        <PluginViewLauncher
          key={JSON.stringify([archiveSha256, runtime.generation])}
          generation={runtime.generation}
          connection={connection}
          packageId={id}
          displayName={displayName}
          archiveSha256={archiveSha256}
          views={manifest.contributes.views}
        />
      ) : null}

      {manifest &&
      runtime &&
      !blocked &&
      enabled &&
      executionApproved &&
      phase === "active" &&
      id === httpPushPackage &&
      verified &&
      manifest.contributes.actions.some(
        (a) =>
          a.actionId === httpPushAction && a.targetKinds.includes("session"),
      ) ? (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <HttpPush
            key={JSON.stringify([
              connection.generation,
              archiveSha256,
              runtime.generation,
            ])}
            hostId={connection.hostTarget.hostId}
            archiveSha256={archiveSha256}
          />
        </Suspense>
      ) : null}
      {manifest &&
      runtime &&
      !blocked &&
      enabled &&
      executionApproved &&
      phase === "active" &&
      id === espTracePackage &&
      verified &&
      manifest.contributes.actions.some(
        (action) =>
          action.actionId === espTraceAction &&
          action.targetKinds.includes("host"),
      ) ? (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          <EspTrace
            key={JSON.stringify([
              connection.generation,
              archiveSha256,
              runtime.generation,
            ])}
            target={connection.hostTarget}
            archiveSha256={archiveSha256}
          />
        </Suspense>
      ) : null}

      {manifest &&
      runtime &&
      !blocked &&
      enabled &&
      executionApproved &&
      (!connection.browser || verified) &&
      phase === "active" &&
      id === statisticsPackage ? (
        <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
          {manifest.contributes.actions.some(
            (action) =>
              action.actionId === windowsAction &&
              action.targetKinds.includes("host"),
          ) ? (
            <WindowStatistics
              key={JSON.stringify([
                windowsAction,
                drafts.windows.epoch,
                archiveSha256,
                runtime.generation,
              ])}
              target={connection.hostTarget}
              archiveSha256={archiveSha256}
            />
          ) : null}
          {manifest.contributes.actions.some(
            (action) =>
              action.actionId === alignXyAction &&
              action.targetKinds.includes("host"),
          ) ? (
            <XyAnalysis
              key={JSON.stringify([
                alignXyAction,
                drafts.xy.epoch,
                archiveSha256,
                runtime.generation,
              ])}
              target={connection.hostTarget}
              archiveSha256={archiveSha256}
            />
          ) : null}
          {manifest.contributes.actions.some(
            (action) =>
              action.actionId === spectrumAction &&
              action.targetKinds.includes("host"),
          ) ? (
            <SpectrumAnalysis
              key={JSON.stringify([
                spectrumAction,
                drafts.spectrum.epoch,
                archiveSha256,
                runtime.generation,
              ])}
              target={connection.hostTarget}
              archiveSha256={archiveSha256}
            />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  );
}
