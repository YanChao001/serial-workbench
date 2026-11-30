import { SearchIcon } from "lucide-react";
import { toast } from "sonner";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type {
  NodeMarketInstallParams,
  NodeMarketPackage,
  NodeMarketSearchResult,
  NodePackageListResult,
  NodePackageSourceKey,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/providers/i18n";
import { hostSearchNodeMarket, openExternal } from "@/lib/tauri";
import { PluginNotice } from "./plugin-error";
import { PluginCard, PluginGrid } from "./plugin-card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function PluginMarket({
  generation,
  installed,
  sourceKeys,
  blocked,
  activity,
  install,
  manageSources,
}: {
  generation: string;
  installed: NodePackageListResult | undefined;
  sourceKeys: readonly NodePackageSourceKey[] | undefined;
  blocked: boolean;
  activity: ReactNode;
  install: (params: NodeMarketInstallParams) => void;
  manageSources: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState("");
  const [page, setPage] = useState<NodeMarketSearchResult>();
  const [openId, setOpenId] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const errorMessage =
    error instanceof HostRequestError && error.code === "MARKET_NOT_CONFIGURED"
      ? "plugins.market.unconfigured"
      : error instanceof HostRequestError && error.code === "REVISION_CONFLICT"
        ? "plugins.market.changed"
        : "plugins.market.searchError";

  async function search(continuation?: NodeMarketSearchResult) {
    const after = continuation?.nextAfter;
    if (continuation && !after) return;
    pending.current?.abort();
    const waiting = new AbortController();
    pending.current = waiting;
    setLoading(true);
    setError(null);
    if (!continuation) {
      setPage(undefined);
      setOpenId(undefined);
    }
    try {
      const read = await hostSearchNodeMarket(
        generation,
        continuation && after
          ? {
              text: text.trim(),
              after,
              catalogDigest: continuation.catalogDigest,
            }
          : { text: text.trim() },
      );
      if (waiting.signal.aborted) return;
      if (continuation && read.catalogDigest !== continuation.catalogDigest) {
        setPage(undefined);
        setError(
          new HostRequestError({
            code: "REVISION_CONFLICT",
            message: "Market catalog changed",
            retryable: true,
          }),
        );
        return;
      }
      setPage(
        continuation
          ? { ...read, packages: [...continuation.packages, ...read.packages] }
          : read,
      );
    } catch (reason) {
      if (!waiting.signal.aborted) {
        if (
          reason instanceof HostRequestError &&
          reason.code === "REVISION_CONFLICT"
        )
          setPage(undefined);
        setError(reason);
      }
    } finally {
      if (!waiting.signal.aborted) setLoading(false);
    }
  }

  const selected = page?.packages.find((item) => item.id === openId);
  const installedById = new Map(
    installed?.packages.map((item) => [item.id, item]),
  );
  return (
    <section className="min-w-0 space-y-2.5" aria-labelledby={id}>
      <h3 id={id} className="sr-only">
        {t("plugins.market.title")}
      </h3>
      <form
        className="flex max-w-lg items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <Input
          id={id + "-query"}
          aria-label={t("plugins.market.searchLabel")}
          placeholder={t("plugins.market.query")}
          className="min-w-0 flex-1"
          value={text}
          maxLength={256}
          onChange={(event) => {
            pending.current?.abort();
            setText(event.target.value);
            setPage(undefined);
            setOpenId(undefined);
            setError(null);
            setLoading(false);
          }}
        />
        <Button type="submit" variant="outline" aria-busy={loading}>
          <SearchIcon aria-hidden="true" />
          {t("plugins.market.search")}
        </Button>
      </form>
      <PluginNotice error={error} message={errorMessage} />
      {loading ? (
        <p className="sr-only" role="status">
          {t("plugins.market.searching")}
        </p>
      ) : null}
      {page?.packages.length === 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("plugins.market.empty")}
        </p>
      ) : null}
      {page?.packages.length ? (
        <PluginGrid>
          {page.packages.map((item) => (
            <PluginCard
              key={item.id}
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
          disabled={loading}
          onClick={() => void search(page)}
        >
          {t("plugins.market.more")}
        </Button>
      ) : null}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setOpenId(undefined);
        }}
      >
        {page && selected ? (
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="wrap-anywhere pe-8">
                {selected.name}
              </DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {selected.description}
              </DialogDescription>
            </DialogHeader>
            <MarketPackageDetails
              key={page.catalogDigest + ":" + selected.id}
              item={selected}
              installed={installedById.get(selected.id)}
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
            {activity}
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}

function MarketPackageDetails({
  item,
  installed,
  sourceKeys,
  blocked,
  install,
  manageSources,
}: {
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
  const alreadyInstalled = Boolean(
    release && installed?.archiveSha256 === release.archiveSha256,
  );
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
                toast.error(t("plugins.market.discussionError")),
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
              disabled={blocked || !approved || alreadyInstalled}
              onClick={() => install(release)}
            >
              {t("plugins.market.installVersion", {
                version: release.version,
              })}
            </Button>
          </div>
          <p className="wrap-anywhere text-xs text-muted-foreground">
            {t("plugins.market.source", {
              source: release.source.source,
              key: release.source.keyId,
            })}
          </p>
          <p className="wrap-anywhere text-xs text-muted-foreground">
            {t("plugins.market.fingerprint", {
              digest: release.source.publicKeySha256,
            })}
          </p>
          {alreadyInstalled ? (
            <p className="text-sm">{t("plugins.market.installedArchive")}</p>
          ) : null}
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
        </>
      ) : null}
    </div>
  );
}
