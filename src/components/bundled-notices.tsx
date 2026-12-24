import { guardActionEnter } from "@/commands/guard-action-enter";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LicenseEntry } from "./license-entry";
import { Button } from "@/components/ui/button";
import { readLicenseDocument } from "@/lib/license-document";
import { useI18n } from "@/providers/i18n";
import { LicenseDigests } from "./license-digests";
import { LicenseExportButton } from "./license-export-button";

type Notice = { path: string; sha256: string };
declare const __WEB_NOTICES__: readonly Notice[];

async function checkNotice({ path, sha256 }: Notice, signal: AbortSignal) {
  const file = await readLicenseDocument(path, signal, sha256).catch(
    () => null,
  );
  const status = file?.verification ?? "missing";
  return { path, sha256, file, status } as const;
}

type Result = Awaited<ReturnType<typeof checkNotice>>;

function NoticeRow({ path, sha256, file, status }: Result) {
  const { t } = useI18n();
  const name = path.split("/").at(-1) ?? path;
  const problem = status === "missing" || status === "changed";
  return (
    <LicenseEntry
      name={name}
      status={
        <span className={problem ? "text-destructive" : undefined}>
          {t(`licenses.${status}`)}
        </span>
      }
    >
      <div className="grid min-w-0 gap-2 bg-muted/50 p-2 text-xs wrap-anywhere">
        <LicenseDigests
          expected={sha256}
          actual={status === "changed" ? file?.digest : undefined}
        />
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
    </LicenseEntry>
  );
}

export function BundledNotices({ active }: { active: boolean }) {
  const { t } = useI18n();
  const [results, setResults] = useState<Result[]>();
  const [loading, setLoading] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const load = useCallback(async () => {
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
  }, []);
  useEffect(() => {
    if (active && !results) void load();
  }, [active, results, load]);
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-muted-foreground" role="status">
          {loading || !results
            ? t("common.loading")
            : t("licenses.checkedCount", {
                count: results.filter(({ status }) => status === "verified")
                  .length,
                total: results.length,
              })}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={loading}
          aria-busy={loading}
          onClick={() => void load()}
          onKeyDown={guardActionEnter}
        >
          {t("licenses.recheck")}
        </Button>
      </div>
      {results && !loading && (
        <div className="max-h-[45dvh] min-h-24 min-w-0 divide-y overflow-y-auto overscroll-contain rounded-md border">
          {results.map((result) => (
            <NoticeRow key={result.path} {...result} />
          ))}
        </div>
      )}
    </>
  );
}
