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
import { PluginError } from "./plugin-error";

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

  return (
    <section
      className="@container/market min-w-0 overflow-hidden rounded-xl border border-border"
      data-surface="solid"
      aria-labelledby={id}
    >
      <div className="grid gap-3 border-b border-border px-4 py-3 @min-[35rem]/market:px-6 @min-[35rem]/market:py-4">
        <h3 id={id} className="text-base font-semibold">
          {t("plugins.market.title")}
        </h3>
        <form
          className="grid items-end gap-2 @min-[26rem]/market:grid-cols-[minmax(0,1fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor={id + "-query"}>
              {t("plugins.market.searchLabel")}
            </Label>
            <Input
              id={id + "-query"}
              value={text}
              maxLength={256}
              onChange={(event) => {
                pending.current?.abort();
                setText(event.target.value);
                setPage(undefined);
                setError(null);
                setLoading(false);
              }}
            />
          </div>
          <Button
            type="submit"
            variant="outline"
            className="justify-self-start"
          >
            {t("plugins.market.search")}
          </Button>
        </form>
        {activity}
        <PluginError error={error} message={errorMessage} />
        <p
          role="status"
          className={
            loading || page?.packages.length === 0
              ? "text-sm text-muted-foreground"
              : "sr-only"
          }
        >
          {loading
            ? t("plugins.market.searching")
            : page?.packages.length === 0
              ? t("plugins.market.empty")
              : null}
        </p>
      </div>
      {page ? (
        <ul className="divide-y divide-border">
          {page.packages.map((item) => (
            <MarketPackageRow
              key={page.catalogDigest + ":" + item.id}
              item={item}
              expanded={openId === item.id}
              setExpanded={() =>
                setOpenId((previous) =>
                  previous === item.id ? undefined : item.id,
                )
              }
              installed={installed?.packages.find(
                (candidate) => candidate.id === item.id,
              )}
              sourceKeys={sourceKeys}
              blocked={blocked || !installed || loading}
              install={(release) =>
                install({
                  catalogDigest: page.catalogDigest,
                  packageId: item.id,
                  version: release.version,
                  archiveSha256: release.archiveSha256,
                })
              }
              manageSources={manageSources}
            />
          ))}
        </ul>
      ) : null}
      {page?.nextAfter ? (
        <div className="border-t border-border px-4 py-3 @min-[35rem]/market:px-6">
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void search(page)}
          >
            {t("plugins.market.more")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function MarketPackageRow({
  item,
  expanded,
  setExpanded,
  installed,
  sourceKeys,
  blocked,
  install,
  manageSources,
}: {
  item: NodeMarketPackage;
  expanded: boolean;
  setExpanded: () => void;
  installed: NodePackageListResult["packages"][number] | undefined;
  sourceKeys: readonly NodePackageSourceKey[] | undefined;
  blocked: boolean;
  install: (release: NodeMarketPackage["releases"][number]) => void;
  manageSources: () => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const [version, setVersion] = useState(item.releases[0]?.version);
  const [discussionError, setDiscussionError] = useState<unknown>(null);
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
    <li className="grid min-w-0 gap-2 px-4 py-3 @min-[35rem]/market:px-6">
      <div className="grid items-start gap-1 @min-[18rem]/market:grid-cols-[minmax(0,1fr)_auto] @min-[18rem]/market:gap-3">
        <div className="min-w-0 space-y-1">
          <h4 className="wrap-anywhere text-sm font-semibold">{item.name}</h4>
          <p className="wrap-anywhere text-sm text-muted-foreground">
            {item.description}
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="justify-self-start"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={setExpanded}
        >
          {t("plugins.market.details")}
        </Button>
      </div>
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
              setDiscussionError(null);
              void openExternal(rating.discussionUrl).catch(setDiscussionError);
            }}
          >
            {t("plugins.market.discussion")}
          </Button>
        </div>
      ) : null}
      <PluginError
        error={discussionError}
        message="plugins.market.discussionError"
      />
      <div
        id={id}
        hidden={!expanded}
        className="space-y-2 border-t border-border pt-2"
      >
        {expanded && release ? (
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
    </li>
  );
}
