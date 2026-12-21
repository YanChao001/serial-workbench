import { guardActionEnter } from "@/commands/guard-action-enter";
import { useLayoutEffect, useRef, useState } from "react";
import { FileTextIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readLicenseDocument } from "@/lib/license-document";
import { useI18n } from "@/providers/i18n";
import { LicenseExportButton } from "./license-export-button";

type Notice = { path: string; sha256: string };
declare const __WEB_NOTICES__: readonly Notice[];

async function checkNotice({ path, sha256 }: Notice, signal: AbortSignal) {
  const file = await readLicenseDocument(path, signal).catch(() => null);
  const status = !file
    ? "missing"
    : !file.digest
      ? "unchecked"
      : file.digest === sha256
        ? "verified"
        : "changed";
  return { path, sha256, file, status } as const;
}

type Result = Awaited<ReturnType<typeof checkNotice>>;

function NoticeRow({ path, sha256, file, status }: Result) {
  const { t } = useI18n();
  const name = path.split("/").at(-1) ?? path;
  const problem = status === "missing" || status === "changed";
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer px-2 py-2 text-xs wrap-anywhere hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <strong className="font-medium">{name}</strong>
        {" · "}
        <span
          className={problem ? "text-destructive" : "text-muted-foreground"}
        >
          {t(`licenses.${status}`)}
        </span>
      </summary>
      <div className="grid min-w-0 gap-2 bg-muted/50 p-2 text-xs wrap-anywhere">
        <div>
          {t("licenses.expected")}{" "}
          <code className="select-all break-all">{sha256}</code>
        </div>
        {status === "changed" && (
          <div>
            {t("licenses.actual")}{" "}
            <code className="select-all break-all">{file?.digest}</code>
          </div>
        )}
        {status === "unchecked" && <p>{t("licenses.noDigest")}</p>}
        {file && !problem && (
          <>
            <LicenseExportButton
              label={t("licenses.exportNotice")}
              name={name.endsWith(".txt") ? name : name + ".txt"}
              getContent={() => file.content}
            />
            <pre className="select-text font-mono leading-relaxed whitespace-pre-wrap wrap-anywhere">
              {file.content}
            </pre>
          </>
        )}
      </div>
    </details>
  );
}

export function BundledNotices() {
  const { t } = useI18n();
  const [results, setResults] = useState<Result[]>();
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  async function load() {
    if (pending.current) return;
    const owner = new AbortController();
    pending.current = owner;
    setLoading(true);
    const files = await Promise.all(
      __WEB_NOTICES__.map((notice) => checkNotice(notice, owner.signal)),
    );
    if (owner.signal.aborted) return;
    setResults(files);
    setLoading(false);
    pending.current = null;
  }
  const expanded = loading || !!results;
  return (
    <section className="grid min-w-0 gap-2" aria-label={t("licenses.notices")}>
      <Button
        type="button"
        variant="outline"
        className="justify-self-start"
        aria-disabled={loading}
        onClick={() => void load()}
        onKeyDown={guardActionEnter}
      >
        <FileTextIcon aria-hidden />
        {t(expanded ? "licenses.recheck" : "licenses.notices")}
      </Button>
      {expanded && (
        <p className="text-xs text-muted-foreground" role="status">
          {loading || !results
            ? t("common.loading")
            : t("licenses.checkedCount", {
                count: results.filter(({ status }) => status === "verified")
                  .length,
                total: results.length,
              })}
        </p>
      )}
      {results && !loading && (
        <div className="max-h-[45dvh] min-w-0 divide-y overflow-y-auto overscroll-contain rounded-md border">
          {results.map((result) => (
            <NoticeRow key={result.path} {...result} />
          ))}
        </div>
      )}
    </section>
  );
}
