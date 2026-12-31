import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { LicenseEntry } from "./license-entry";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { useQueryInput } from "@/hooks/use-query-input";
import { useI18n } from "@/providers/i18n";
import { readLicenseDocument } from "@/lib/license-document";
import { LicenseDigests } from "./license-digests";
import { LicenseExportButton } from "./license-export-button";
import { isRecord } from "@/lib/settings-model";

type License = {
  name: string;
  version: string;
  identifier: string;
  text: string;
};
const pageSize = 12;

function licenseTerm(query: string) {
  return query.trim().toLowerCase();
}

function validLicense(entry: unknown): entry is License {
  return (
    isRecord(entry) &&
    [entry.name, entry.version, entry.identifier, entry.text].every(
      (field) => typeof field === "string" && field.trim().length > 0,
    )
  );
}

async function readLicenses(signal: AbortSignal) {
  const tags = document.head.querySelectorAll<HTMLMetaElement>(
    'meta[name="swb-frontend-licenses-sha256"]',
  );
  const expected = tags[0]?.content;
  if (tags.length !== 1 || !expected || !/^[a-f0-9]{64}$/.test(expected))
    throw new Error();
  const { content, digest, verification } = await readLicenseDocument(
    "third-party/frontend-licenses.json",
    signal,
    expected,
  );
  if (verification === "changed")
    return { verification, expected, digest } as const;
  const entries: unknown = JSON.parse(content);
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    !entries.every(validLicense) ||
    new Set(entries.map(({ name, version }) => `${name}@${version}`)).size !==
      entries.length
  )
    throw new Error();
  // 排序仅用于浏览。导出与摘要共用随包文件，保留原顺序和空白。
  return {
    content,
    digest,
    verification,
    entries: entries.sort(
      (a, b) =>
        a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
    ),
  };
}

type Inventory = Awaited<ReturnType<typeof readLicenses>>;

function LicenseExport({
  content,
  digest,
  verification,
}: Exclude<Inventory, { verification: "changed" }>) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const digestId = useId();
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 text-xs">
      <LicenseExportButton
        label={t("licenses.export")}
        name="frontend-licenses.json"
        getContent={() => content}
      />
      {digest ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-controls={digestId}
            aria-expanded={expanded}
            onKeyDown={guardActionEnter}
            onClick={() => setExpanded(!expanded)}
          >
            <span>{t(`licenses.${verification}`)}</span> · SHA-256
            <ChevronDownIcon
              aria-hidden
              className={expanded ? "rotate-180" : undefined}
            />
          </Button>
          <code
            id={digestId}
            hidden={!expanded}
            className="min-w-0 basis-full select-all break-all text-muted-foreground"
          >
            {digest}
          </code>
        </>
      ) : (
        <span className="text-muted-foreground">
          <span>{t(`licenses.${verification}`)}</span> ·{" "}
          <span>{t("licenses.noDigest")}</span>
        </span>
      )}
    </div>
  );
}

export function FrontendLicenses({ active }: { active: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<
    "idle" | "loading" | "failed" | Inventory
  >("idle");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 追加后从第一条新记录继续浏览，避免焦点跟着按钮跳过整页。
    if (limit > pageSize)
      list.current?.querySelectorAll("summary")[limit - pageSize]?.focus();
  }, [limit]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const load = useCallback(async () => {
    if (pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    setStatus("loading");
    try {
      const inventory = await readLicenses(owner.signal);
      if (!owner.signal.aborted) setStatus(inventory);
    } catch {
      if (!owner.signal.aborted) setStatus("failed");
    } finally {
      pending.current = null;
    }
  }, []);
  useEffect(() => {
    if (active && status === "idle") void load();
  }, [active, status, load]);
  useEffect(() => {
    if (active) search.current?.focus();
  }, [active]);
  const term = licenseTerm(query);
  function changeQuery(value: string) {
    setQuery(value);
    if (licenseTerm(value) !== term) setLimit(pageSize);
  }
  const { inputProps, composing } = useQueryInput(query, changeQuery);
  const result = typeof status === "object" ? status : undefined;
  const changed = result?.verification === "changed" ? result : undefined;
  const inventory = result?.verification === "changed" ? undefined : result;
  const matches = inventory
    ? inventory.entries.filter(({ name, version, identifier }) =>
        `${name}@${version} ${identifier}`.toLowerCase().includes(term),
      )
    : [];
  return (
    <>
      <Input
        className="shrink-0"
        ref={search}
        type="search"
        {...inputProps}
        aria-label={t("licenses.search")}
        placeholder={t("licenses.search")}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !composing &&
            isInitialShortcutPress(event.nativeEvent)
          )
            changeQuery("");
        }}
      />

      <p
        role="status"
        className={
          changed ? "text-xs text-destructive" : "text-xs text-muted-foreground"
        }
      >
        {status === "loading"
          ? t("common.loading")
          : status === "failed"
            ? t("licenses.failed")
            : changed
              ? t("licenses.changed")
              : matches.length && inventory
                ? t("licenses.found", {
                    count: matches.length,
                    total: inventory.entries.length,
                  })
                : t("licenses.empty")}
      </p>
      {changed && (
        <div className="grid min-w-0 gap-1 text-xs">
          <LicenseDigests expected={changed.expected} actual={changed.digest} />
        </div>
      )}
      {(status === "failed" || changed) && (
        <Button
          type="button"
          variant="outline"
          className="shrink-0 self-start"
          onClick={() => {
            search.current?.focus();
            void load();
          }}
        >
          {t("common.retry")}
        </Button>
      )}
      {inventory && <LicenseExport {...inventory} />}
      {matches.length > 0 && (
        <div
          ref={list}
          key={term}
          className="max-h-[45dvh] min-h-24 min-w-0 divide-y overflow-y-auto overscroll-contain rounded-md border"
        >
          {matches
            .slice(0, limit)
            .map(({ name, version, identifier, text }) => (
              <LicenseEntry
                key={`${name}@${version}`}
                name={name}
                version={version}
                status={identifier}
              >
                <pre className="select-text bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {text}
                </pre>
              </LicenseEntry>
            ))}
          {matches.length > limit && (
            <Button
              type="button"
              variant="ghost"
              className="w-full"
              onClick={() => setLimit(limit + pageSize)}
            >
              {t("licenses.more")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
