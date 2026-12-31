import { RotateCwIcon, SearchIcon, ShieldCheckIcon } from "lucide-react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { notifyMessage } from "@/lib/notifications";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ContractValidationError } from "@serial-workbench/contracts";
import type {
  NodeMarketInstallParams,
  NodePackageIdentityParams,
  Operation,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AnalysisDraftContext,
  usePackageDrafts,
} from "@/features/plugins/analysis-drafts";
import { statisticsPackage } from "@/features/plugins/analysis-report";
import { modbusSlavePackage } from "@/features/workbench/session-templates";
import {
  LocalPluginInstaller,
  type InstallReview,
} from "@/features/plugins/local-plugin-installer";
import { NativePage, SurfaceState } from "@/components/native-page";
import { ToolbarActionSlot } from "@/components/toolbar-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { navigateSearchResults } from "@/commands/navigate-search-results";
import { useQueryInput } from "@/hooks/use-query-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNativeResource } from "@/hooks/use-native-resource";
import {
  useHost,
  type HostContextValue,
  type HostState,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import {
  hostApplyNodeIntent,
  hostCancelNodeMarketInstall,
  type LocalNodeIntent,
} from "@/lib/tauri";
import type { HostConnection } from "@/lib/host-client";
import { PluginNotice, pluginErrorText } from "@/features/plugins/plugin-error";
import {
  notifyWorkbenchFailure,
  operationFailureEventKey,
  operationFailureKey,
} from "@/features/workbench/workbench-notice";
import {
  namedPlugins,
  pluginEnablement,
  PluginCard,
  PluginGrid,
  PluginId,
  pluginName,
} from "@/features/plugins/plugin-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PluginMarket } from "@/features/plugins/plugin-market";
import {
  MARKET_QUERY_LIMIT,
  usePluginMarketSearch,
} from "@/features/plugins/use-plugin-market-search";
import {
  PluginConfirmation,
  type PluginConfirmationRequest,
} from "@/features/plugins/plugin-confirmation";
import { LicenseExportButton } from "@/components/license-export-button";
import { installedLicenseInventory } from "@/features/plugins/license-inventory";
import { PackageDetails } from "@/features/plugins/package-details";
import { UnsavedWorkScope, useRequestLeave } from "@/providers/unsaved-work";
import { PluginDetailsHeader } from "@/features/plugins/plugin-details-header";
import { SourceForm } from "@/features/plugins/source-form";
import {
  approvedSource,
  sourceIdentity,
  sourceLabel,
  loadInstalledPlugins,
  loadPluginSources,
} from "@/features/plugins/node-management";
export default function PluginsPage() {
  const { t } = useI18n();
  const draftScope = useId();
  const routeState: unknown = useLocation().state;
  const fromTemplate =
    typeof routeState === "object" &&
    routeState !== null &&
    "sessionTemplate" in routeState &&
    routeState.sessionTemplate === "modbus";
  const { state, connection, refresh, pickFile, waitForOperation } = useHost();
  return (
    <NativePage
      title={t("nav.plugins")}
      compact
      pairedBrowser={Boolean(connection?.browser)}
    >
      {fromTemplate && (state.status !== "ready" || !connection) && (
        <ReturnToTemplate />
      )}
      {state.status === "ready" && connection ? (
        <PluginManager
          key={connection.generation}
          draftScope={draftScope}
          catalog={state.catalog}
          fromTemplate={fromTemplate}
          connection={connection}
          pickFile={pickFile}
          waitForOperation={waitForOperation}
        />
      ) : state.status === "error" ? (
        <div className="flex items-center gap-2">
          <PluginNotice error={state.error} />
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : (
        <SurfaceState>{t("common.loading")}</SurfaceState>
      )}
      {/* 页面隐藏时保留登记。断开连接后用同一组 ID 清除上个连接的草稿。 */}
      {(state.status !== "ready" || !connection) && (
        <AnalysisDraftProvider scope={draftScope} />
      )}
    </NativePage>
  );
}

function ReturnToTemplate() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <Button size="sm" variant="outline" onClick={() => navigate(-1)}>
      {t("sessionTemplate.returnModbus")}
    </Button>
  );
}

type MarketInstallation = { target: NodeMarketInstallParams } & (
  | { phase: "submitting" | "cancelled" }
  | { phase: "running"; operation: Operation; cancelError?: unknown }
  | { phase: "stopping"; operation: Operation }
  | { phase: "installed"; name: string }
);

type PluginReview = PluginConfirmationRequest & {
  installer?: InstallReview;
  sourceRevision?: string;
};

function sameArchive(
  a: NodePackageIdentityParams,
  b: NodePackageIdentityParams,
) {
  return a.id === b.id && a.archiveSha256 === b.archiveSha256;
}

const PluginManager = memo(function PluginManager({
  draftScope,
  catalog,
  connection,
  fromTemplate,
  pickFile,
  waitForOperation,
}: {
  draftScope: string;
  catalog: HostState["catalog"];
  connection: HostConnection;
  fromTemplate: boolean;
} & Pick<HostContextValue, "pickFile" | "waitForOperation">) {
  const { t, language } = useI18n();
  const lifetime = useRef<AbortController | null>(null);
  const running = useRef(false);
  const [pending, setPending] = useState<
    "manage" | "install" | Extract<LocalNodeIntent, { kind: "setEnabled" }>
  >();
  const busy = pending !== undefined;
  const installing = pending === "install";
  const actionAnchor = useRef<HTMLHeadingElement>(null);
  const [marketInstallation, setMarketInstallation] =
    useState<MarketInstallation>();
  const sourceButton = useRef<HTMLButtonElement>(null);
  const marketStatus = useRef<HTMLParagraphElement>(null);
  const marketTargetId = useId();
  const [tab, setTab] = useState<"installed" | "market">("installed");
  const showMarket = !connection.browser && !connection.lanRoute;
  const marketSelected = showMarket && tab === "market";
  const market = usePluginMarketSearch(connection.generation);
  const installedList = useRef<HTMLUListElement>(null);
  const { inputProps: queryInput, composing } = useQueryInput(
    market.text,
    market.updateText,
  );
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sourcesId = useId();
  const requestLeave = useRequestLeave();
  const pendingSourceReview = useRef<AbortController | null>(null);
  const [draftLabels, setDraftLabels] = useState("");
  const [review, setConfirmation] = useState<
    PluginReview | "plugins.listChanged" | "plugins.sourcesChanged" | null
  >(null);
  const confirmation = typeof review === "string" ? null : review;
  const recoveryFocus = useRef<HTMLParagraphElement>(null);
  const location = useLocation();
  const [active, setActive] = useState<{
    entry: string;
    selection: NodePackageIdentityParams | null;
    closed?: "changed" | "removed";
  }>();
  const request: unknown = location.state;
  const requestedPlugin =
    active?.entry !== location.key &&
    request &&
    typeof request === "object" &&
    "pluginId" in request &&
    typeof request.pluginId === "string" &&
    "pluginArchive" in request &&
    typeof request.pluginArchive === "string" &&
    "pluginGeneration" in request &&
    typeof request.pluginGeneration === "string"
      ? request
      : undefined;
  const requestedAnalysis =
    active?.entry !== location.key &&
    new URLSearchParams(location.search).get("analysis") === "xy";
  const selection =
    active?.entry !== location.key && fromTemplate ? null : active?.selection;
  const selectPlugin = (selection: NodePackageIdentityParams | null) =>
    setActive({ entry: location.key, selection });
  const [sourceFormEpoch, setSourceFormEpoch] = useState(0);
  useEffect(() => {
    const owner = new AbortController();
    lifetime.current = owner;
    return () => owner.abort();
  }, []);

  const load = useCallback(async () => {
    const signal = lifetime.current?.signal;
    // The retained details panel also reloads when the page becomes visible.
    // Each reader uses one slot of the Host's shared package read budget.
    const installed = await loadInstalledPlugins(connection, signal);
    const sources = await loadPluginSources(connection, signal);
    return { installed, sources, entry: location.key };
  }, [connection, location.key]);
  const { data, error, loading, reload } = useNativeResource(
    load,
    connection.browser ? true : undefined,
  );
  // 其他客户端撤权会改变动作目录。沿用同一读取代次，避免晚到的旧清单覆盖新状态。
  const lastCatalog = useRef<HostState["catalog"] | undefined>(undefined);
  // useNativeResource already loads on entry and Activity reveal. Only a
  // subsequent catalog change needs another slot in the Host read budget.
  useEffect(
    () => () => {
      lastCatalog.current = undefined;
    },
    [reload],
  );
  useEffect(() => {
    const previous = lastCatalog.current;
    lastCatalog.current = catalog;
    if (previous && previous !== catalog) void reload();
  }, [catalog, reload]);
  const installed = data?.installed;
  const statistics = installed?.packages.find(
    (item) => item.id === statisticsPackage,
  );
  const dependency = fromTemplate
    ? installed?.packages.find((item) => item.id === modbusSlavePackage)
    : undefined;
  const searchHintId = useId();
  const installedQuery = market.tooLong ? "" : market.query.toLowerCase();
  const pluginEntries = useMemo(
    () => namedPlugins(installed?.packages ?? [], t, language === "zh"),
    [installed?.packages, language, t],
  );
  const matchingInstalled = useMemo(
    () =>
      installedQuery
        ? pluginEntries.filter(({ item, label }) =>
            [label, item.displayName, item.id, item.version].some((candidate) =>
              candidate?.toLowerCase().includes(installedQuery),
            ),
          )
        : pluginEntries,
    [pluginEntries, installedQuery],
  );
  const sources = data?.sources;
  const activePlugin = requestedPlugin
    ? pluginEntries.find(
        ({ item }) =>
          data?.entry === location.key &&
          requestedPlugin.pluginGeneration === connection.generation &&
          item.id === requestedPlugin.pluginId &&
          item.archiveSha256 === requestedPlugin.pluginArchive,
      )
    : pluginEntries.find(({ item }) =>
        requestedAnalysis
          ? item.id === statisticsPackage
          : selection && sameArchive(item, selection),
      );
  const activeItem = activePlugin?.item;
  const blocked = busy || loading || Boolean(error);
  const { inputRef: search, setOpenId } = market;
  const intent = confirmation?.intent;
  const sourceIntent =
    intent?.kind === "approveSource" || intent?.kind === "revokeSource";
  const currentRevision = sourceIntent
    ? sources?.revision
    : installed?.revision;
  // 来源清单独立更新。卸载可针对未受信任的包，只在本次核对的签名状态变化时重审。
  const expectedApproval =
    intent?.kind === "confirmExecutionTrust"
      ? true
      : confirmation?.signerApproved;
  const signerChanged =
    expectedApproval !== undefined &&
    !!confirmation?.signer &&
    approvedSource(confirmation.signer, sources?.keys ?? []) !==
      expectedApproval;
  // 确认只适用于打开时的那份清单。即使归档未变，也不能沿用旧决定。
  const stale =
    intent &&
    !loading &&
    (Boolean(error) ||
      signerChanged ||
      intent.expectedRevision !== currentRevision ||
      (confirmation?.sourceRevision !== undefined &&
        confirmation.sourceRevision !== sources?.revision) ||
      confirmation?.installer?.signal.aborted);
  useEffect(() => {
    if (!stale) return;
    if (error || (!sourceIntent && !activeItem)) setConfirmation(null);
    else
      setConfirmation(
        sourceIntent || signerChanged
          ? "plugins.sourcesChanged"
          : "plugins.listChanged",
      );
  }, [stale, error, sourceIntent, signerChanged, activeItem]);
  useEffect(() => {
    // 安装回执可能先于清单返回。只用当前页面刷新成功的清单判定换包。
    if (blocked || data?.entry !== location.key) return;
    if (requestedPlugin || requestedAnalysis) {
      setTab("installed");
      if (activeItem) {
        setActive({ entry: location.key, selection: activeItem });
        return;
      }
      if (!requestedPlugin) return;
    } else if (!selection || activeItem) return;
    setActive({ entry: location.key, selection: null, closed: "changed" });
    setConfirmation((current) =>
      current === "plugins.listChanged" ||
      (current &&
        typeof current !== "string" &&
        "archiveSha256" in current.intent.params)
        ? null
        : current,
    );
  }, [
    selection,
    activeItem,
    requestedPlugin,
    requestedAnalysis,
    blocked,
    data?.entry,
    location.key,
  ]);
  useEffect(() => {
    if (active?.closed && active.entry === location.key) {
      setOpenId(undefined);
      search.current?.focus();
    }
  }, [active, location.key, search, setOpenId]);
  const listRecovery = error ? (
    <div className="mb-3 grid gap-2 text-sm">
      <p
        ref={recoveryFocus}
        tabIndex={-1}
        role="alert"
        className="wrap-anywhere text-destructive"
      >
        {pluginErrorText(error, "plugins.loadError", t)}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        disabled={loading || busy}
        onClick={() => void reload()}
      >
        {t("plugins.retryList")}
      </Button>
    </div>
  ) : typeof review === "string" ? (
    <p ref={recoveryFocus} tabIndex={-1} role="alert" className="mb-3 text-sm">
      {t(review)}
    </p>
  ) : null;

  async function run(intent: LocalNodeIntent, installer?: InstallReview) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || running.current || blocked) return;
    running.current = true;
    setPending(
      intent.kind === "setEnabled"
        ? intent
        : intent.kind === "install"
          ? "install"
          : "manage",
    );
    let expectedFailureKey: string | undefined;
    try {
      if (intent.kind === "marketInstall")
        setMarketInstallation({ phase: "submitting", target: intent.params });
      const initial = await hostApplyNodeIntent(connection.generation, intent);
      signal.throwIfAborted();
      if (intent.kind === "marketInstall") {
        if (initial.actionId !== "node.market.install")
          throw new ContractValidationError();
        setMarketInstallation({
          phase: "running",
          operation: initial,
          target: intent.params,
        });
      }
      expectedFailureKey = operationFailureKey(initial);
      const completed = await waitForOperation(initial, signal);
      signal.throwIfAborted();
      const expected =
        intent.kind === "install" || intent.kind === "marketInstall"
          ? "node_package_installed"
          : intent.kind === "uninstall"
            ? "node_package_uninstalled"
            : intent.kind === "approveSource" || intent.kind === "revokeSource"
              ? "node_source_changed"
              : "node_package_changed";
      if (completed.result?.kind !== expected)
        throw new ContractValidationError();
      if (completed.result.kind === "node_package_installed") {
        const plugin = completed.result.value.package;
        const name = pluginName(
          plugin.id,
          plugin.displayName,
          t,
          language === "zh",
        );
        if (intent.kind === "marketInstall") {
          if (
            plugin.id !== intent.params.packageId ||
            plugin.version !== intent.params.version ||
            plugin.archiveSha256 !== intent.params.archiveSha256
          )
            throw new ContractValidationError();
          setMarketInstallation({
            phase: "installed",
            target: intent.params,
            name,
          });
        }
        if (intent.kind === "install") {
          if (!installer?.signal.aborted) {
            installer?.close();
            setTab("installed");
            selectPlugin(plugin);
          }
          notifyMessage("success", t("plugins.installedMessage", { name }));
        }
      }
      if (completed.result.kind === "node_package_uninstalled") {
        const receipt = completed.result.value;
        if (intent.kind !== "uninstall" || !sameArchive(receipt, intent.params))
          throw new ContractValidationError();
        setActive((current) =>
          current?.selection && sameArchive(current.selection, receipt)
            ? { entry: current.entry, selection: null, closed: "removed" }
            : current,
        );
      }
      if (intent.kind === "approveSource")
        setSourceFormEpoch((epoch) => epoch + 1);
    } catch (reason) {
      if (signal.aborted) return;
      if (
        intent.kind === "marketInstall" &&
        reason instanceof HostRequestError &&
        reason.code === "CANCELLED"
      ) {
        setMarketInstallation(
          (current) =>
            current && { phase: "cancelled", target: current.target },
        );
        return;
      }
      if (intent.kind === "marketInstall") setMarketInstallation(undefined);
      const message = pluginErrorText(
        reason,
        intent.kind === "marketInstall"
          ? "plugins.market.installError"
          : intent.kind === "install"
            ? "plugins.installError"
            : "plugins.actionError",
        t,
        intent.kind,
      );
      const eventKey = operationFailureEventKey(reason);
      if (installer && !installer.signal.aborted) {
        installer.fail({
          message,
          eventKey: eventKey === expectedFailureKey ? eventKey : undefined,
        });
        return;
      }
      if (eventKey && eventKey === expectedFailureKey) {
        notifyWorkbenchFailure(
          eventKey,
          {
            module: "application",
            level: "error",
            code: reason instanceof HostRequestError ? reason.code : undefined,
            message,
          },
          "preferred",
        );
      } else {
        notifyMessage("error", message);
      }
    } finally {
      if (!signal.aborted) await reload();
      // Activity retains the page state when hiding it aborts the list refresh.
      // No other run can acquire the lock before this one releases it.
      running.current = false;
      setPending(undefined);
      if (signal.aborted && intent.kind === "marketInstall") {
        setMarketInstallation((current) =>
          current?.phase === "installed" || current?.phase === "cancelled"
            ? current
            : undefined,
        );
      }
    }
  }

  function installLocal(
    intent: Extract<LocalNodeIntent, { kind: "install" }>,
    installer: InstallReview,
  ) {
    if (!draftLabels || !statistics) return void run(intent, installer);
    setConfirmation({
      label: "plugins.continueInstall",
      identity: installer.fileName,
      source:
        intent.params.source.kind === "trusted"
          ? t("plugins.market.source", {
              source: intent.params.source.source,
              key: intent.params.source.keyId,
            })
          : t("plugins.localFile"),
      description: "plugins.localDraftLoss",
      sourceRevision: sources?.revision,
      installer,
      intent,
    });
  }

  function installFromMarket(params: NodeMarketInstallParams) {
    if (!installed) return;
    const intent = {
      kind: "marketInstall",
      expectedRevision: installed.revision,
      params,
    } as const;
    if (!draftLabels || !statistics || params.packageId !== statistics.id)
      return void run(intent);
    const target = market.page?.packages.find(
      (item) => item.id === params.packageId,
    );
    const release = target?.releases.find(
      (item) =>
        item.archiveSha256 === params.archiveSha256 &&
        item.version === params.version,
    );
    if (!release || market.page?.catalogDigest !== params.catalogDigest) return;
    const name = pluginName(
      statistics.id,
      statistics.displayName,
      t,
      language === "zh",
    );
    const versions = statistics.version
      ? `${statistics.version} → ${params.version}`
      : t("plugins.version", { version: params.version });
    setConfirmation({
      label: "plugins.upgrade",
      description: "plugins.upgradeDraftLoss",
      identity: name,
      versions,
      source: t("plugins.market.source", {
        source: release.source.source,
        key: release.source.keyId,
      }),
      sourceRevision: sources?.revision,
      intent,
    });
  }

  async function cancelMarketInstallation() {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || marketInstallation?.phase !== "running")
      return;
    const operation = marketInstallation.operation;
    marketStatus.current?.focus();
    setMarketInstallation({
      phase: "stopping",
      operation,
      target: marketInstallation.target,
    });
    try {
      const accepted = await hostCancelNodeMarketInstall(
        connection.generation,
        operation.operationId,
      );
      signal.throwIfAborted();
      if (
        accepted.actionId !== "operation.cancel" ||
        accepted.target.id !== operation.operationId
      )
        throw new ContractValidationError();
      const receipt = await waitForOperation(accepted, signal);
      signal.throwIfAborted();
      if (
        receipt.result?.kind !== "cancellation_requested" ||
        receipt.result.value.operationId !== operation.operationId
      )
        throw new ContractValidationError();
    } catch (reason) {
      if (signal.aborted) return;
      setMarketInstallation((current) =>
        current?.phase === "stopping" &&
        current.operation.operationId === operation.operationId
          ? {
              phase: "running",
              operation,
              target: current.target,
              cancelError: reason,
            }
          : current,
      );
    }
  }

  // 详情只展示所选归档的任务，列表上的任务标识来自已提交的请求，不随搜索变化。
  const target = marketInstallation?.target;
  const showMarketTask =
    !market.openId &&
    target &&
    (marketInstallation?.phase !== "installed" ||
      installed?.packages.some(
        (item) =>
          item.id === target.packageId &&
          item.version === target.version &&
          item.archiveSha256 === target.archiveSha256,
      ));
  const taskDescription = showMarketTask ? marketTargetId : undefined;
  const marketActivity = marketInstallation && (
    <div className="@container/task grid min-w-0 gap-2 text-sm">
      <div className="flex min-w-0 flex-col items-start gap-2 @min-[23rem]/task:flex-row @min-[23rem]/task:items-center">
        <p
          ref={marketStatus}
          role="status"
          tabIndex={-1}
          aria-describedby={taskDescription}
          className="min-w-0 wrap-anywhere"
        >
          {marketInstallation.phase === "installed"
            ? t("plugins.market.installed", {
                name: marketInstallation.name,
                version: marketInstallation.target.version,
              })
            : t(
                marketInstallation.phase === "running"
                  ? "plugins.market.installing"
                  : marketInstallation.phase === "stopping"
                    ? "plugins.market.stopping"
                    : marketInstallation.phase === "submitting"
                      ? "plugins.market.submitting"
                      : "plugins.market.cancelled",
              )}
        </p>
        {marketInstallation.phase === "running" ||
        marketInstallation.phase === "stopping" ? (
          <Button
            size="sm"
            variant="outline"
            aria-describedby={taskDescription}
            disabled={marketInstallation.phase === "stopping"}
            onClick={() => void cancelMarketInstallation()}
          >
            {t("plugins.market.stop")}
          </Button>
        ) : showMarketTask && marketInstallation.phase !== "submitting" ? (
          <Button
            size="sm"
            variant="ghost"
            aria-describedby={marketTargetId}
            onClick={() => {
              setMarketInstallation(undefined);
              search.current?.focus();
            }}
          >
            {t("plugins.market.dismiss")}
          </Button>
        ) : null}
      </div>
      {marketInstallation.phase === "running" ? (
        <PluginNotice
          error={marketInstallation.cancelError}
          message="plugins.market.cancelError"
        />
      ) : null}
    </div>
  );

  return (
    <div
      className="min-w-0 space-y-3"
      onKeyDownCapture={guardControlActivation}
    >
      {active?.entry === location.key && active.closed === "changed" && (
        <p role="status">{t("plugins.selectionChanged")}</p>
      )}
      {fromTemplate && (
        <section className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
          <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
            <p className="font-medium">
              {t("sessionTemplate.modbus")} · {modbusSlavePackage}
            </p>
            <p role="status" className="text-muted-foreground">
              {connection.browser
                ? t("sessionTemplate.manageOnHost")
                : loading
                  ? t("common.loading")
                  : !error && installed
                    ? dependency
                      ? t("sessionTemplate.checkModbus")
                      : t("sessionTemplate.installModbus")
                    : null}
            </p>
          </div>
          {!connection.browser && dependency && (
            <Button
              size="sm"
              disabled={blocked}
              onClick={() => {
                setTab("installed");
                selectPlugin(dependency);
              }}
            >
              {t("sessionTemplate.modbusDetails")}
            </Button>
          )}
          <ReturnToTemplate />
        </section>
      )}
      <PluginNotice error={error} />
      <Tabs
        value={tab}
        onValueChange={(value) =>
          setTab(value === "market" ? "market" : "installed")
        }
      >
        <div className="@container/plugin-toolbar flex min-w-0 flex-wrap items-center justify-between gap-2">
          <TabsList aria-label={t("nav.plugins")}>
            <TabsTrigger value="installed">
              {t("plugins.installed")}
            </TabsTrigger>
            {showMarket ? (
              <TabsTrigger value="market">
                {t("plugins.market.title")}
              </TabsTrigger>
            ) : null}
          </TabsList>
          <form
            role="search"
            onKeyDown={guardActionEnter}
            aria-label={t("nav.plugins")}
            className="flex min-w-0 max-w-md flex-1 basis-56 flex-wrap items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (marketSelected && !composing) void market.search();
            }}
          >
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute start-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={market.inputRef}
                type="search"
                aria-label={t("plugins.searchLabel")}
                placeholder={t(
                  marketSelected
                    ? "plugins.market.query"
                    : "plugins.searchInstalled",
                )}
                className="w-full ps-9"
                {...queryInput}
                aria-keyshortcuts="ArrowDown ArrowUp"
                onKeyDown={(event) => {
                  if (!composing)
                    navigateSearchResults(
                      event,
                      search.current,
                      marketSelected
                        ? market.listRef.current
                        : installedList.current,
                      "none",
                    );
                }}
                aria-invalid={market.tooLong || undefined}
                aria-describedby={market.tooLong ? searchHintId : undefined}
                autoComplete="off"
              />
            </div>
            {marketSelected ? (
              <Button
                type="submit"
                variant="outline"
                disabled={market.tooLong}
                aria-disabled={market.loading || market.tooLong}
                aria-busy={market.loading}
              >
                {t("plugins.market.search")}
              </Button>
            ) : null}
            {market.tooLong && (
              <p
                id={searchHintId}
                className="basis-full text-xs font-medium text-(color:--surface-destructive-foreground)"
                role="status"
              >
                {t("plugins.queryTooLong", { limit: MARKET_QUERY_LIMIT })}
              </p>
            )}
          </form>
          <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {!marketSelected &&
              installed &&
              installed.packages.length > 0 &&
              !blocked && (
                <LicenseExportButton
                  key={`${connection.generation}:${installed.revision}`}
                  label={t("plugins.exportAllLicenses")}
                  labelClassName="@max-[60rem]/plugin-toolbar:sr-only"
                  name="installed-plugin-licenses.json"
                  getContent={(signal) =>
                    installedLicenseInventory(connection, signal)
                  }
                />
              )}
            <ToolbarActionSlot>
              {error ? (
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label={t("common.retry")}
                  title={t("common.retry")}
                  disabled={loading}
                  onClick={() => void reload()}
                >
                  <RotateCwIcon aria-hidden="true" />
                </Button>
              ) : null}
            </ToolbarActionSlot>
            {!connection.browser && sources ? (
              <Button
                ref={sourceButton}
                title={t("plugins.sources")}
                disabled={blocked}
                variant="ghost"
                size="sm"
                aria-haspopup="dialog"
                aria-expanded={sourcesOpen}
                aria-controls={sourcesId}
                onClick={() => setSourcesOpen(true)}
              >
                <ShieldCheckIcon aria-hidden="true" />
                <span className="@max-[48rem]/plugin-toolbar:sr-only">
                  {t("plugins.sources")}
                </span>
              </Button>
            ) : null}
            {!connection.browser && installed && sources ? (
              <LocalPluginInstaller
                sources={sources.keys}
                revision={installed.revision}
                blocked={blocked}
                installing={installing}
                recovery={listRecovery}
                pickFile={pickFile}
                submit={installLocal}
              />
            ) : null}
          </div>
        </div>
        {showMarketTask && (
          <div
            role="group"
            aria-label={t("plugins.market.task")}
            data-surface="solid"
            className="grid min-w-0 gap-1 rounded-lg border p-2"
          >
            <div
              id={marketTargetId}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs"
            >
              <PluginId id={target.packageId} />
              <span className="wrap-anywhere">
                {t("plugins.version", { version: target.version })}
              </span>
            </div>
            {marketActivity}
          </div>
        )}
        <TabsContent value="installed" forceMount hidden={tab !== "installed"}>
          <p className="sr-only" role="status">
            {busy
              ? t(installing ? "plugins.installing" : "plugins.pending")
              : loading
                ? t("common.loading")
                : null}
          </p>
          {installed && !market.tooLong ? (
            matchingInstalled.length ? (
              <PluginGrid ref={installedList} search={search}>
                {matchingInstalled.map(({ item, label, disambiguator }) => {
                  const status = pluginEnablement(item);
                  return (
                    <PluginCard
                      key={item.id}
                      id={item.id}
                      name={label}
                      disambiguator={disambiguator}
                      version={
                        item.version &&
                        t("plugins.version", { version: item.version })
                      }
                      status={t(status)}
                      open={() => selectPlugin(item)}
                    />
                  );
                })}
              </PluginGrid>
            ) : (
              <SurfaceState>
                {t(
                  installed.packages.length
                    ? "plugins.noMatches"
                    : "plugins.empty",
                )}
              </SurfaceState>
            )
          ) : null}
        </TabsContent>

        {showMarket ? (
          <TabsContent value="market" forceMount hidden={tab !== "market"}>
            <PluginMarket
              market={market}
              installed={installed}
              sourceKeys={sources?.keys}
              blocked={blocked}
              manageInstalled={selectPlugin}
              onDismiss={() => {
                // 内层详情刚挂载时，Esc 仍可能送达市场弹窗。只退出当前层。
                if (activeItem && activeItem.id === market.openId)
                  selectPlugin(null);
                else setOpenId(undefined);
              }}
              activity={
                marketInstallation && {
                  target: marketInstallation.target,
                  installed: marketInstallation.phase === "installed",
                  content: marketActivity,
                }
              }
              install={installFromMarket}
              manageSources={() => setSourcesOpen(true)}
            />
          </TabsContent>
        ) : null}
      </Tabs>

      <AnalysisDraftProvider
        scope={draftScope}
        key={statistics?.archiveSha256}
        onDraftsChange={setDraftLabels}
      >
        <Dialog
          open={Boolean(
            activeItem &&
            installed &&
            sources &&
            (tab === "installed" || market.openId === activeItem.id),
          )}
          onOpenChange={(open) => {
            if (!open) {
              setConfirmation(null);
              selectPlugin(null);
            }
          }}
        >
          {activeItem && installed && sources ? (
            <DialogContent
              className={
                activeItem.id === statisticsPackage
                  ? "app-scroll-dialog sm:max-w-5xl"
                  : "app-scroll-dialog sm:max-w-xl"
              }
            >
              <PluginDetailsHeader
                anchor={actionAnchor}
                name={activePlugin.label}
                version={activeItem.version}
                packageId={activePlugin.disambiguator}
              />
              <div className="app-scroll-dialog-body scroll-py-1 px-0.5">
                {listRecovery}
                <PackageDetails
                  key={JSON.stringify([
                    installed.revision,
                    activeItem.id,
                    activeItem.archiveSha256,
                  ])}
                  connection={connection}
                  summary={activeItem}
                  actionAnchor={actionAnchor}
                  settingEnabled={
                    typeof pending === "object" &&
                    sameArchive(activeItem, pending.params)
                      ? pending.params.enabled
                      : undefined
                  }
                  revision={installed.revision}
                  sources={sources.keys}
                  blocked={blocked}
                  confirm={setConfirmation}
                  run={(intent) => void run(intent)}
                />
              </div>
            </DialogContent>
          ) : null}
        </Dialog>
      </AnalysisDraftProvider>

      {!connection.browser && sources ? (
        <Dialog
          open={sourcesOpen}
          onOpenChange={async (open) => {
            if (open) return setSourcesOpen(true);
            pendingSourceReview.current?.abort();
            if (await requestLeave(sourcesId, lifetime.current?.signal)) {
              setConfirmation(null);
              setSourcesOpen(false);
            }
          }}
        >
          <DialogContent
            id={sourcesId}
            className="grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-xl"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              sourceButton.current?.focus();
            }}
          >
            <DialogHeader className="max-h-[32dvh] overflow-y-auto">
              <DialogTitle>{t("plugins.sources")}</DialogTitle>
              <DialogDescription>{t("plugins.sourceHelp")}</DialogDescription>
            </DialogHeader>
            <div className="app-scroll-dialog-body space-y-3 px-0.5">
              {listRecovery}
              {sources.keys.length ? (
                <ul className="divide-y divide-border border-b border-border">
                  {sources.keys.map((key) => (
                    <li
                      key={sourceIdentity(key)}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <p className="min-w-0 wrap-anywhere text-sm font-medium">
                        {sourceLabel(key, sources.keys)}
                      </p>
                      {key.approved ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={blocked}
                          onClick={() =>
                            setConfirmation({
                              label: "plugins.revokeSource",
                              description: "plugins.revokeSourceDescription",
                              identity: `${key.source} / ${key.keyId}`,
                              intent: {
                                kind: "revokeSource",
                                expectedRevision: sources.revision,
                                params: {
                                  source: key.source,
                                  keyId: key.keyId,
                                  publicKeySha256: key.publicKeySha256,
                                },
                              },
                            })
                          }
                        >
                          {t("plugins.revokeSource")}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {t("plugins.revoked")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              <UnsavedWorkScope scope={sourcesId}>
                <SourceForm
                  key={sourceFormEpoch}
                  pending={pendingSourceReview}
                  revision={sources.revision}
                  blocked={blocked}
                  confirm={setConfirmation}
                />
              </UnsavedWorkScope>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}

      <Dialog
        open={Boolean(confirmation) && !stale}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        {confirmation && !stale ? (
          <PluginConfirmation
            returnFocusRef={recoveryFocus}
            afterSubmitRef={
              confirmation.intent.kind === "confirmExecutionTrust" ||
              confirmation.intent.kind === "revokeExecutionTrust"
                ? actionAnchor
                : undefined
            }
            key={
              confirmation.intent.kind === "confirmExecutionTrust"
                ? confirmation.intent.params.archiveSha256
                : confirmation.intent.kind
            }
            confirmation={confirmation}
            drafts={
              confirmation.intent.kind === "install" ||
              confirmation.intent.kind === "marketInstall" ||
              (confirmation.intent.kind === "uninstall" &&
                confirmation.intent.params.id === statisticsPackage)
                ? draftLabels
                : undefined
            }
            disambiguator={
              sourceIntent ? undefined : activePlugin?.disambiguator
            }
            blocked={blocked}
            onConfirm={() => {
              const intent = confirmation.intent;
              setConfirmation(null);
              void run(intent, confirmation.installer);
            }}
          />
        ) : null}
      </Dialog>
    </div>
  );
});

function AnalysisDraftProvider({
  scope,
  children,
  onDraftsChange,
}: {
  scope: string;
  onDraftsChange?: (labels: string) => void;
  children?: ReactNode;
}) {
  const drafts = usePackageDrafts(scope);
  const { language } = useI18n();
  // 只同步有改动的面板名称，输入内容仍由当前归档独占。
  const labels = [
    drafts.windows.unsaved,
    drafts.xy.unsaved,
    drafts.spectrum.unsaved,
  ]
    .filter(Boolean)
    .join(language === "zh" ? "、" : ", ");
  useLayoutEffect(() => {
    onDraftsChange?.(labels);
  }, [labels, onDraftsChange]);
  return (
    <AnalysisDraftContext.Provider value={drafts}>
      {children}
    </AnalysisDraftContext.Provider>
  );
}
