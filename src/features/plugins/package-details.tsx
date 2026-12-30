import {
  EllipsisIcon,
  ShieldCheckIcon,
  ShieldQuestionMarkIcon,
} from "lucide-react";
import {
  Activity,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  type RefObject,
} from "react";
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
import { pluginErrorText } from "./plugin-error";
import { pluginDescription, pluginEnablement, pluginName } from "./plugin-card";
import { PluginViewLauncher } from "./plugin-view-launcher";
import { alignXyAction, statisticsPackage } from "./xy-analysis-model";
import {
  queryNode,
  loadNodeInstallation,
  approvedSource,
  sourceLabel as publisherLabel,
} from "./node-management";
import type { PluginConfirmationRequest } from "./plugin-confirmation";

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

const runtimeStatus = {
  starting: "plugins.starting",
  stopping: "plugins.stopping",
  active: "plugins.running",
  inactive: "plugins.inactive",
  failed: "plugins.runtimeFailed",
} as const;

export function PackageDetails({
  connection,
  summary,
  actionAnchor,
  settingEnabled,
  revision,
  sources,
  blocked,
  run,
  confirm,
}: {
  connection: HostConnection;
  summary: NodePackageSummary;
  actionAnchor?: RefObject<HTMLHeadingElement | null>;
  settingEnabled?: boolean;
  revision: string;
  sources: readonly NodePackageSourceKey[];
  blocked: boolean;
  run: (intent: LocalNodeIntent) => void;
  confirm: (confirmation: PluginConfirmationRequest) => void;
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
  const load = useCallback(
    () =>
      loadNodeInstallation(
        connection,
        { id, archiveSha256, expectedRevision: revision },
        lifetime.current?.signal,
      ),
    [connection, id, archiveSha256, revision],
  );
  const details = useNativeResource(
    load,
    connection.browser ? true : undefined,
  );
  const installation = details.data;
  // 先核对安装记录，再读运行状态。启动和停用期间只轮询轻量的状态查询。
  const loadRuntime = useCallback(async () => {
    if (!installation) throw new ContractValidationError();
    const runtime = await queryNode(
      connection,
      "node.packages.runtime",
      { id },
      lifetime.current?.signal,
    );
    if (runtime.kind !== "node_package_runtime" || runtime.value.id !== id)
      throw new ContractValidationError();
    return { installation, runtime: runtime.value };
  }, [connection, id, installation]);
  const {
    data,
    error: runtimeError,
    loading: polling,
    reload: poll,
  } = useNativeResource(loadRuntime, !!installation);
  const error = details.error ?? runtimeError;
  const loading =
    details.loading ||
    polling ||
    (!error && !!installation && installation !== data?.installation);
  const reload = details.reload;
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
    runtime &&
    (runtime.archiveSha256 === archiveSha256 ||
      (!runtime.archiveSha256 && runtime.phase === "inactive"))
      ? runtime.phase
      : undefined;
  const transitional = phase === "starting" || phase === "stopping";
  useEffect(() => {
    if (!transitional || blocked || loading || error) return;
    const timer = window.setTimeout(() => void poll(), 1000);
    return () => window.clearTimeout(timer);
  }, [transitional, blocked, loading, error, poll]);

  const source = installation?.verifiedSource;
  const bundled = source?.source === "swb.product";
  const verified = source && approvedSource(source, sources);
  const signer = source && !bundled ? source : undefined;
  const unavailable = !!signer && !verified;
  // 随包来源由 Host 用产品清单核验，不登记在用户批准的来源列表中。
  const viewSourceVerified = summary.sourceVerified && (bundled || verified);
  const sourceLabel = bundled
    ? t("plugins.bundledSource")
    : source
      ? t(
          verified ? "plugins.verifiedSource" : "plugins.sourceNoLongerTrusted",
          {
            source: unavailable
              ? `${source.source} / ${source.keyId}`
              : publisherLabel(source, sources),
          },
        )
      : t("plugins.unverified");
  const reviewSource =
    signer && verified
      ? t("plugins.verifiedSource", {
          source: `${signer.source} / ${signer.keyId}`,
        })
      : sourceLabel;
  const params = { id, archiveSha256 };
  const canConfirmTrust =
    !blocked && !loading && !error && !unavailable && manifest;
  const primary = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (blocked || loading || actionAnchor?.current !== document.activeElement)
      return;
    const target = [retry.current, primary.current, more.current].find(
      (button) => button && !button.disabled,
    );
    target?.focus();
  }, [actionAnchor, blocked, loading, error, enabled, phase]);
  const status =
    settingEnabled !== undefined
      ? settingEnabled
        ? "plugins.enabling"
        : "plugins.disabling"
      : phase
        ? runtimeStatus[phase]
        : "plugins.runtimeUnknown";

  function setEnabled(next: boolean) {
    if (blocked) return;
    actionAnchor?.current?.focus();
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
      {installation ? (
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
      {unavailable && (
        <p className="text-sm wrap-anywhere text-muted-foreground">
          {t("plugins.signerUnavailable")}
        </p>
      )}
      {data && !error && (
        <div
          role="status"
          aria-busy={loading}
          className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm wrap-anywhere"
        >
          {settingEnabled === undefined && (
            <>
              <span className="text-muted-foreground">
                {t(pluginEnablement(summary))}
              </span>
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
            </>
          )}
          <span className="font-medium">{t(status)}</span>
          {status === "plugins.runtimeFailed" && (
            <p className="basis-full text-destructive">
              {pluginErrorText(runtime?.error, "plugins.failed", t)}
            </p>
          )}
        </div>
      )}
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
      {Boolean(error) && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {pluginErrorText(
              error,
              details.error ? "plugins.loadError" : "plugins.runtimeReadError",
              t,
            )}
          </p>
          <Button
            ref={retry}
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => {
              actionAnchor?.current?.focus();
              void reload();
            }}
          >
            {t("common.retry")}
          </Button>
        </div>
      )}

      {/* Keep management controls above panels that load and resize asynchronously. */}
      {!connection.browser && (data || !loading) ? (
        <div className="flex flex-wrap items-center gap-2">
          {!executionApproved ? (
            <Button
              size="sm"
              ref={primary}
              disabled={!canConfirmTrust}
              onClick={() => {
                if (!canConfirmTrust) return;
                confirm({
                  label: "plugins.confirmExecution",
                  description: "plugins.confirmExecutionDescription",
                  identity,
                  source: reviewSource,
                  signer,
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
          ) : !enabled || (!error && phase === "failed") ? (
            <Button
              size="sm"
              ref={primary}
              disabled={
                blocked || transitional || loading || !!error || unavailable
              }
              onClick={() => setEnabled(true)}
            >
              {t(enabled ? "plugins.retryActivation" : "plugins.enable")}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={more} size="sm" variant="outline" disabled={blocked}>
                <EllipsisIcon aria-hidden="true" />
                {t("plugins.moreActions")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => {
                if (settingEnabled === false) {
                  event.preventDefault();
                  actionAnchor?.current?.focus();
                }
              }}
            >
              {enabled ? (
                <DropdownMenuItem
                  disabled={phase === "stopping"}
                  onSelect={() => setEnabled(false)}
                >
                  {t("plugins.disable")}
                </DropdownMenuItem>
              ) : null}
              {executionApproved ? (
                <DropdownMenuItem
                  onSelect={() =>
                    confirm({
                      label: "plugins.revokeExecution",
                      menuTrigger: more.current,
                      description: "plugins.revokeExecutionDescription",
                      identity,
                      source: data ? reviewSource : undefined,
                      signer,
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
                    menuTrigger: more.current,
                    description: "plugins.uninstallDescription",
                    identity,
                    source: installation ? reviewSource : undefined,
                    signer,
                    signerApproved: !!verified,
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
        enabled &&
        executionApproved &&
        phase === "active" && (
          <Activity
            mode={
              blocked || loading || error || unavailable ? "hidden" : "visible"
            }
          >
            {!connection.browser || viewSourceVerified ? (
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

            {id === httpPushPackage &&
            verified &&
            manifest.contributes.actions.some(
              (a) =>
                a.actionId === httpPushAction &&
                a.targetKinds.includes("session"),
            ) ? (
              <Suspense fallback={<p role="status">{t("common.loading")}</p>}>
                <HttpPush
                  key={JSON.stringify([
                    connection.generation,
                    archiveSha256,
                    runtime.generation,
                  ])}
                  hostId={connection.hostTarget.hostId}
                  generation={runtime.generation}
                  archiveSha256={archiveSha256}
                />
              </Suspense>
            ) : null}
            {id === espTracePackage &&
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

            {(!connection.browser || verified) && id === statisticsPackage ? (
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
          </Activity>
        )}
    </div>
  );
}
