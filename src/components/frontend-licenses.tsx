import { useEffect, useRef, useState } from "react";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  return (
    <div className="grid min-w-0 gap-1 text-xs">
      <LicenseExportButton
        label={t("licenses.export")}
        name="frontend-licenses.json"
        getContent={() => content}
      />
      <div className="min-w-0 text-muted-foreground">
        <span>{t(`licenses.${verification}`)}</span>{" "}
        {digest ? (
          <>
            SHA-256 <code className="select-all break-all">{digest}</code>
          </>
        ) : (
          t("licenses.noDigest")
        )}
      </div>
    </div>
  );
}

export function FrontendLicenses() {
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
  const expanded = status !== "idle";
  useEffect(() => {
    if (expanded) search.current?.focus();
  }, [expanded]);

  async function load() {
    if (pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    setStatus("loading");
    search.current?.focus();
    try {
      const inventory = await readLicenses(owner.signal);
      if (!owner.signal.aborted) setStatus(inventory);
    } catch {
      if (!owner.signal.aborted) setStatus("failed");
    } finally {
      pending.current = null;
    }
  }

  if (!expanded)
    return (
      <Button
        type="button"
        variant="outline"
        className="justify-self-start"
        onClick={() => void load()}
      >
        <FileTextIcon aria-hidden />
        {t("licenses.open")}
      </Button>
    );
  const term = query.trim().toLowerCase();
  const result = typeof status === "object" ? status : undefined;
  const changed = result?.verification === "changed" ? result : undefined;
  const inventory = result?.verification === "changed" ? undefined : result;
  const matches = inventory
    ? inventory.entries.filter(({ name, version, identifier }) =>
        `${name}@${version} ${identifier}`.toLowerCase().includes(term),
      )
    : [];
  return (
    <section className="grid min-w-0 gap-2" aria-label={t("licenses.open")}>
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        {t("licenses.open")}
        <Input
          ref={search}
          type="search"
          value={query}
          aria-label={t("licenses.search")}
          placeholder={t("licenses.search")}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setLimit(pageSize);
          }}
        />
      </label>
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
          className="justify-self-start"
          onClick={() => void load()}
        >
          {t("common.retry")}
        </Button>
      )}
      {inventory && <LicenseExport {...inventory} />}
      {matches.length > 0 && (
        <div
          ref={list}
          key={term}
          className="max-h-[45dvh] min-w-0 divide-y overflow-y-auto overscroll-contain rounded-md border"
        >
          {matches
            .slice(0, limit)
            .map(({ name, version, identifier, text }) => (
              <details key={`${name}@${version}`} className="group min-w-0">
                <summary className="flex cursor-pointer list-none items-start gap-2 px-2 py-2 text-xs wrap-anywhere hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <ChevronRightIcon
                    aria-hidden
                    className="size-4 shrink-0 group-open:rotate-90"
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="font-medium">{name}</strong>{" "}
                    <span className="text-muted-foreground">{version}</span>
                  </span>
                  <span className="max-w-[40%] text-right text-muted-foreground">
                    {identifier}
                  </span>
                </summary>
                <pre className="select-text bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {text}
                </pre>
              </details>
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
    </section>
  );
}
