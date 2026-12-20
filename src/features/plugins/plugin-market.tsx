import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { notifyMessage } from "@/lib/notifications";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  NodeMarketInstallParams,
  NodeMarketPackage,
  NodePackageIdentityParams,
  NodePackageListResult,
  NodePackageSourceKey,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { compareMarketVersions } from "./market-version";
import { PluginMaterials } from "./plugin-materials";
import { useI18n } from "@/providers/i18n";
import { openExternal } from "@/lib/tauri";
import { PluginNotice } from "./plugin-error";
import { PluginCard, PluginGrid } from "./plugin-card";
import type { usePluginMarketSearch } from "./use-plugin-market-search";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type InstalledDetails = {
  manageInstalled: (plugin: NodePackageIdentityParams) => void;
  activity?: {
    target: NodeMarketInstallParams;
    installed: boolean;
    content: ReactNode;
  };
};

export function PluginMarket({
  market,
  onDismiss,
  installed,
  sourceKeys,
  blocked,
  activity,
  manageInstalled,
  install,
  manageSources,
}: InstalledDetails & {
  market: ReturnType<typeof usePluginMarketSearch>;
  onDismiss: () => void;
  installed: NodePackageListResult | undefined;
  sourceKeys: readonly NodePackageSourceKey[] | undefined;
  blocked: boolean;
  install: (params: NodeMarketInstallParams) => void;
  manageSources: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { page, openId, setOpenId, loading, error, search } = market;
  const focusPending = useRef(false);
  const firstNew = useRef<HTMLButtonElement>(null);
  const [nextIndex, setNextIndex] = useState(-1);
  const { inputRef } = market;
  useLayoutEffect(() => {
    if (loading || !focusPending.current) return;
    focusPending.current = false;
    // 目录失效时回到搜索框。暂时失败时保留“加载更多”供重试。
    if (firstNew.current) firstNew.current.focus();
    else if (!page?.nextAfter) inputRef.current?.focus();
  }, [loading, page, inputRef]);

  const errorMessage =
    error instanceof HostRequestError && error.code === "MARKET_NOT_CONFIGURED"
      ? "plugins.market.unconfigured"
      : error instanceof HostRequestError && error.code === "REVISION_CONFLICT"
        ? "plugins.market.changed"
        : "plugins.market.searchError";

  const selected = page?.packages.find((item) => item.id === openId);
  const installedById = new Map(
    installed?.packages.map((item) => [item.id, item]),
  );
  return (
    <section className="min-w-0 space-y-2.5" aria-labelledby={id}>
      <h3 id={id} className="sr-only">
        {t("plugins.market.title")}
      </h3>
      <PluginNotice error={error} message={errorMessage} />
      {loading ? (
        <p className="sr-only" role="status">
          {t("plugins.market.searching")}
        </p>
      ) : null}
      {page?.packages.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("plugins.noMatches")}
        </p>
      ) : null}
      {page?.packages.length ? (
        <PluginGrid>
          {page.packages.map((item, index) => (
            <PluginCard
              key={item.id}
              ref={index === nextIndex ? firstNew : undefined}
              id={item.id}
              name={item.name}
              meta={item.releases[0]?.version}
              open={() => setOpenId(item.id)}
            />
          ))}
        </PluginGrid>
      ) : null}
      {page?.nextAfter ? (
        <Button
          variant="outline"
          size="sm"
          aria-disabled={loading}
          aria-busy={loading}
          onBlur={() => {
            focusPending.current = false;
          }}
          onClick={(event) => {
            if (loading) return;
            focusPending.current =
              event.currentTarget === document.activeElement;
            setNextIndex(page.packages.length);
            void search(page);
          }}
        >
          {t("plugins.market.more")}
        </Button>
      ) : null}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) onDismiss();
        }}
      >
        {page && selected ? (
          <DialogContent className="app-scroll-dialog sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="wrap-anywhere pe-8">
                {selected.name}
              </DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {selected.description}
              </DialogDescription>
            </DialogHeader>
            <div className="app-scroll-dialog-body @container/market space-y-3 px-0.5">
              <MarketPackageDetails
                key={page.catalogDigest + ":" + selected.id}
                item={selected}
                installed={installedById.get(selected.id)}
                manageInstalled={manageInstalled}
                activity={activity}
                sourceKeys={sourceKeys}
                blocked={blocked || !installed || loading}
                install={(release) =>
                  install({
                    catalogDigest: page.catalogDigest,
                    packageId: selected.id,
                    version: release.version,
                    archiveSha256: release.archiveSha256,
                  })
                }
                manageSources={() => {
                  setOpenId(undefined);
                  manageSources();
                }}
              />
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}

function MarketPackageDetails({
  activity,
  manageInstalled,
  item,
  installed,
  sourceKeys,
  blocked,
  install,
  manageSources,
}: InstalledDetails & {
  item: NodeMarketPackage;
  installed: NodePackageListResult["packages"][number] | undefined;
  sourceKeys: readonly NodePackageSourceKey[] | undefined;
  blocked: boolean;
  install: (release: NodeMarketPackage["releases"][number]) => void;
  manageSources: () => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const [version, setVersion] = useState(item.releases[0]?.version);
  const release = item.releases.find(
    (candidate) => candidate.version === version,
  );
  const approved =
    release &&
    sourceKeys?.some(
      (source) =>
        source.approved &&
        source.source === release.source.source &&
        source.keyId === release.source.keyId &&
        source.publicKeySha256 === release.source.publicKeySha256,
    );
  const installedRelease =
    release && installed?.archiveSha256 === release.archiveSha256
      ? installed
      : undefined;
  const order =
    release && installed?.version
      ? compareMarketVersions(release.version, installed.version)
      : undefined;
  const mismatch = !installedRelease && order === 0;
  const reason = installedRelease
    ? t("plugins.market.installedArchive")
    : mismatch
      ? t("plugins.market.archiveMismatch")
      : order !== undefined && order < 0
        ? t("plugins.market.upgradeRequired")
        : undefined;
  const rating = item.rating;
  const date = rating
    ? new Intl.DateTimeFormat(language, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(rating.observedAt))
    : null;

  return (
    <div className="space-y-2">
      {rating && date ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            {t("plugins.market.rating", {
              score: new Intl.NumberFormat(language, {
                maximumFractionDigits: 2,
              }).format(rating.score),
              count: new Intl.NumberFormat(language).format(
                BigInt(rating.count),
              ),
            })}
          </span>
          <time dateTime={rating.observedAt}>
            {t("plugins.market.observed", { date })}
          </time>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              void openExternal(rating.discussionUrl).catch(() =>
                notifyMessage("error", t("plugins.market.discussionError")),
              );
            }}
          >
            {t("plugins.market.discussion")}
          </Button>
        </div>
      ) : null}
      {release ? (
        <>
          <div className="grid items-end gap-2 @min-[32rem]/market:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto]">
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor={id + "-version"}>
                {t("plugins.market.version")}
              </Label>
              <Select value={release.version} onValueChange={setVersion}>
                <SelectTrigger id={id + "-version"} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {item.releases.map((entry) => (
                    <SelectItem key={entry.version} value={entry.version}>
                      {entry.version}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {installed?.version ? (
              <p className="text-sm text-muted-foreground">
                {t("plugins.market.installedVersion", {
                  version: installed.version,
                })}
              </p>
            ) : (
              <span />
            )}
            <Button
              className="justify-self-start"
              aria-describedby={reason ? id + "-install-reason" : undefined}
              disabled={blocked || !approved || reason !== undefined}
              onClick={() => install(release)}
            >
              {t("plugins.market.installVersion", {
                version: release.version,
              })}
            </Button>
          </div>
          <p
            id={id + "-install-reason"}
            role="status"
            className="text-sm wrap-anywhere empty:hidden"
          >
            {reason}
          </p>
          {installedRelease && (
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => manageInstalled(installedRelease)}
            >
              {t("plugins.market.manageInstalled")}
            </Button>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="wrap-anywhere">
              {t("plugins.market.publisher", { source: release.source.source })}
            </span>
            <Popover>
              <PopoverTrigger asChild>
                <Button size="xs" variant="ghost">
                  {t("plugins.market.verifyPublisher")}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                aria-label={t("plugins.market.verifyPublisher")}
                className="text-xs wrap-anywhere"
              >
                <p>
                  {t("plugins.market.source", {
                    source: release.source.source,
                    key: release.source.keyId,
                  })}
                </p>
                <p className="select-all">
                  {t("plugins.market.fingerprint", {
                    digest: release.source.publicKeySha256,
                  })}
                </p>
              </PopoverContent>
            </Popover>
          </div>
          <PluginMaterials
            catalogLicense={item.license}
            archiveSha256={release.archiveSha256}
            installedSha256={mismatch ? installed?.archiveSha256 : undefined}
          />
          {!approved && sourceKeys ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted-foreground">
                {t("plugins.market.sourceRequired")}
              </p>
              <Button size="sm" variant="outline" onClick={manageSources}>
                {t("plugins.sources")}
              </Button>
            </div>
          ) : null}
          {activity?.target.packageId === item.id &&
          activity.target.version === release.version &&
          activity.target.archiveSha256 === release.archiveSha256 &&
          (!activity.installed || installedRelease)
            ? activity.content
            : null}
        </>
      ) : null}
    </div>
  );
}
