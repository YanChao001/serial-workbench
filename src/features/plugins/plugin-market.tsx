import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { notifyMessage } from "@/lib/notifications";
import {
  useId,
  useMemo,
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
import { CopyTextAction } from "@/components/copy-text-action";
import { SurfaceState } from "@/components/native-page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { approvedSource } from "./node-management";
import { compareMarketVersions } from "./market-version";
import { PluginMaterials } from "./plugin-materials";
import { useI18n } from "@/providers/i18n";
import { openExternal } from "@/lib/tauri";
import { PluginNotice } from "./plugin-error";
import { distinguishPlugins, PluginCard, PluginGrid } from "./plugin-card";
import { PluginDetailsHeader } from "./plugin-details-header";
import type { usePluginMarketSearch } from "./use-plugin-market-search";
import { Dialog, DialogContent } from "@/components/ui/dialog";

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

  const entries = useMemo(
    () => distinguishPlugins(page?.packages ?? [], (item) => item.name),
    [page],
  );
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
      {!market.tooLong && !page && !error && (
        <SurfaceState>
          {t(loading ? "plugins.market.searching" : "plugins.market.start")}
        </SurfaceState>
      )}
      {page?.packages.length === 0 && (
        <SurfaceState>{t("plugins.noMatches")}</SurfaceState>
      )}
      {entries.length ? (
        <PluginGrid ref={market.listRef} search={inputRef}>
          {entries.map(({ item, label, disambiguator }, index) => (
            <PluginCard
              key={item.id}
              ref={index === nextIndex ? firstNew : undefined}
              id={item.id}
              name={label}
              disambiguator={disambiguator}
              version={market.versionFor(item)}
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
      {page && loading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("plugins.market.searching")}
        </p>
      )}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) onDismiss();
        }}
      >
        {page && selected ? (
          <DialogContent className="app-scroll-dialog max-h-96 sm:max-w-xl">
            <PluginDetailsHeader name={selected.name} packageId={selected.id} />
            <div className="app-scroll-dialog-body @container/market scroll-py-1 space-y-3 px-0.5">
              <p className="text-sm wrap-anywhere">{selected.description}</p>
              <MarketPackageDetails
                key={page.catalogDigest + ":" + selected.id}
                item={selected}
                version={market.versionFor(selected)}
                setVersion={(version) =>
                  market.chooseVersion(selected, version)
                }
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
  version,
  setVersion,
  installed,
  sourceKeys,
  blocked,
  install,
  manageSources,
}: InstalledDetails & {
  item: NodeMarketPackage;
  version: string | undefined;
  setVersion: (version: string) => void;
  installed: NodePackageListResult["packages"][number] | undefined;
  sourceKeys: readonly NodePackageSourceKey[] | undefined;
  blocked: boolean;
  install: (release: NodeMarketPackage["releases"][number]) => void;
  manageSources: () => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const release = item.releases.find(
    (candidate) => candidate.version === version,
  );
  const approved =
    release && sourceKeys && approvedSource(release.source, sourceKeys);
  const installedRelease =
    release && installed?.archiveSha256 === release.archiveSha256
      ? installed
      : undefined;
  const order =
    release && installed?.version
      ? compareMarketVersions(release.version, installed.version)
      : undefined;
  const upgrade = !installedRelease && order !== undefined && order > 0;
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
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-0 flex-[1_1_8rem] gap-1.5 @min-[32rem]/market:max-w-48">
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
            {installedRelease ? (
              <Button
                key="manage"
                aria-describedby={id + "-install-reason"}
                disabled={blocked}
                onClick={() => manageInstalled(installedRelease)}
              >
                {t("plugins.market.manageInstalled")}
              </Button>
            ) : (
              <Button
                key={release.archiveSha256}
                aria-describedby={
                  reason || upgrade ? id + "-install-reason" : undefined
                }
                disabled={blocked || !approved || reason !== undefined}
                onClick={() => install(release)}
              >
                {t(
                  upgrade
                    ? "plugins.market.upgradeVersion"
                    : "plugins.market.installVersion",
                  { version: release.version },
                )}
              </Button>
            )}
          </div>
          <div
            role="status"
            className="space-y-1 text-sm wrap-anywhere empty:hidden"
          >
            {installed?.version && !installedRelease && (
              <p className="text-muted-foreground">
                {t("plugins.market.installedVersion", {
                  version: installed.version,
                })}
              </p>
            )}
            {(upgrade || reason) && (
              <p id={id + "-install-reason"}>
                {upgrade ? t("plugins.market.upgradeTrust") : reason}
              </p>
            )}
          </div>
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
                <p className="text-muted-foreground">
                  {t("plugins.keyFingerprint")}
                  <code
                    dir="ltr"
                    className="mt-1 block select-all break-all text-foreground"
                  >
                    {release.source.publicKeySha256}
                  </code>
                </p>
                <CopyTextAction
                  key={release.source.publicKeySha256}
                  text={release.source.publicKeySha256}
                  label={t("plugins.market.copyFingerprint")}
                />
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
