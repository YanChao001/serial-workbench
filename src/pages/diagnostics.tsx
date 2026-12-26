import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { notifyMessage } from "@/lib/notifications";
import {
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  RefreshCwIcon,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { NativePage, SurfaceState } from "@/components/native-page";

import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { useNativeResource } from "@/hooks/use-native-resource";
import {
  getDiagnosticsReport,
  saveDiagnosticsJson,
  type DiagnosticsReport,
} from "@/lib/tauri";
import { copyText } from "@/lib/clipboard";
import { nativeErrorText } from "@/lib/native-error";
import { CodeBlock } from "@/components/code-block";
import { RecoveryContent } from "./recovery";

const actionClass =
  "h-auto min-h-(--control-height) max-w-full py-1 wrap-anywhere whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

function ReportSummary({ report }: { report: DiagnosticsReport }) {
  const { t } = useI18n();
  const logs = report.recentLogs;
  return (
    <dl className="grid min-w-0 gap-x-3 gap-y-1 text-sm wrap-anywhere tabular-nums @min-[55rem]/report:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] [&>div]:flex [&>div]:min-w-0 [&>div]:flex-wrap [&>div]:justify-between [&>div]:gap-x-2 @min-[55rem]/report:[&>div]:block [&_dt]:text-muted-foreground">
      <div>
        <dt>{t("diagnostics.collected")}</dt>
        <dd>
          <time dateTime={report.collectedAt}>
            {report.collectedAt.replace("T", " ").replace("Z", " UTC")}
          </time>
        </dd>
      </div>
      <div>
        <dt>{t("diagnostics.version")}</dt>
        <dd>
          {report.appVersion} · Tauri {report.tauriVersion}
        </dd>
      </div>
      <div>
        <dt>{t("diagnostics.system")}</dt>
        <dd>
          {report.platform} · {report.architecture}
        </dd>
      </div>
      <div>
        <dt>{t("diagnostics.preferences")}</dt>
        <dd>
          {report.configuration && report.settingsRevision !== null
            ? t("diagnostics.revision", { revision: report.settingsRevision })
            : t("diagnostics.notIncluded")}
        </dd>
      </div>
      <div>
        <dt>{t("diagnostics.logTail")}</dt>
        <dd>
          {t(
            logs === null
              ? "diagnostics.unavailable"
              : logs
                ? "diagnostics.included"
                : "diagnostics.empty",
          )}
        </dd>
      </div>
    </dl>
  );
}

export function DiagnosticsContent() {
  const { t } = useI18n();
  const { search } = useLocation();
  const reportHeading = useId();
  const recovery = useRef<HTMLElement>(null);
  const latest = useLatestTranslator();
  const { data, error, loading, reload } =
    useNativeResource(getDiagnosticsReport);
  const [sharing, setSharing] = useState(false);
  const preview = useMemo(
    () => (data ? JSON.stringify(data, null, 2) : undefined),
    [data],
  );
  const running = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    if (new URLSearchParams(search).get("section") !== "recovery") return;
    recovery.current?.scrollIntoView({ block: "start" });
    recovery.current?.focus({ preventScroll: true });
  }, [search]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function share(action: "copy" | "save") {
    if (!preview || loading || running.current) return;
    running.current = true;
    setSharing(true);
    try {
      if (action === "copy") {
        await copyText(preview);
      } else if (!(await saveDiagnosticsJson(preview))) {
        return;
      }
      if (mounted.current)
        notifyMessage(
          "success",
          latest(
            action === "copy" ? "diagnostics.copied" : "diagnostics.saved",
          ),
        );
    } catch (reason) {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(reason, latest));
    } finally {
      running.current = false;
      if (mounted.current) setSharing(false);
    }
  }
  return (
    <Dialog>
      <section
        id="diagnostics-recovery"
        ref={recovery}
        tabIndex={-1}
        aria-label={t("recovery.title")}
        className="space-y-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RecoveryContent />
      </section>
      <Card
        role="region"
        aria-labelledby={reportHeading}
        className="@container/report min-w-0"
        onKeyDownCapture={guardControlActivation}
      >
        <CardHeader className="grid gap-3 @min-[62rem]/report:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 gap-1">
            <CardTitle id={reportHeading} role="heading" aria-level={3}>
              {t("diagnostics.preview")}
            </CardTitle>
            <p className="text-sm wrap-anywhere text-muted-foreground">
              {t("diagnostics.logs")}
            </p>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2 @min-[46rem]/report:flex @min-[46rem]/report:flex-wrap @min-[62rem]/report:justify-end">
            <DialogTrigger asChild>
              <Button
                size="sm"
                className={actionClass}
                variant="outline"
                disabled={!preview || loading}
              >
                <FileTextIcon />
                {t("diagnostics.details")}
              </Button>
            </DialogTrigger>
            <Button
              size="sm"
              className={actionClass}
              disabled={!data}
              aria-disabled={loading || sharing}
              onClick={() => void share("copy")}
            >
              <CopyIcon />
              {t("diagnostics.copy")}
            </Button>
            <Button
              size="sm"
              className={actionClass}
              data-testid="diagnostics-save"
              variant="outline"
              disabled={!data}
              aria-disabled={loading || sharing}
              onClick={() => void share("save")}
            >
              <DownloadIcon />
              {t("diagnostics.save")}
            </Button>
            <Button
              size="sm"
              className={actionClass}
              variant="outline"
              aria-disabled={loading || sharing}
              onClick={() => {
                if (!loading && !running.current) void reload();
              }}
            >
              <RefreshCwIcon />
              {t(!data && error ? "common.retry" : "diagnostics.refresh")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid min-w-0 gap-3">
          {!data && loading && (
            <SurfaceState>{t("common.loading")}</SurfaceState>
          )}
          {data && loading && (
            <p role="status" className="text-muted-foreground">
              {t("diagnostics.refreshing")}
            </p>
          )}
          {error ? (
            <SurfaceState failed>
              {data && (
                <span className="block font-medium">
                  {t("diagnostics.previousReport")}
                </span>
              )}
              {nativeErrorText(error, t)}
            </SurfaceState>
          ) : null}
          {data && <ReportSummary report={data} />}
        </CardContent>
      </Card>
      {preview && (
        <DialogContent
          className="app-scroll-dialog sm:max-w-3xl"
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>{t("diagnostics.details")}</DialogTitle>
            {error ? (
              <p className="text-sm text-muted-foreground">
                {t("diagnostics.previousReport")}
              </p>
            ) : null}
          </DialogHeader>
          <CodeBlock
            data-testid="diagnostics-report"
            className="app-scroll-dialog-body whitespace-pre-wrap wrap-anywhere"
            aria-label={t("diagnostics.details")}
            code={preview}
            language="json"
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

export default function Diagnostics() {
  const { t } = useI18n();
  return (
    <NativePage
      title={t("diagnostics.title")}
      description={t("diagnostics.description")}
    >
      <DiagnosticsContent />
    </NativePage>
  );
}
