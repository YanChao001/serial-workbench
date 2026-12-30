import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { notifyMessage } from "@/lib/notifications";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  NativePage,
  ResourceError,
  SurfaceState,
} from "@/components/native-page";
import { HelpTooltip } from "@/components/help-tooltip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import { RecoveryContext } from "@/providers/recovery-context";
import { useNativeResource } from "@/hooks/use-native-resource";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { errorMessage, nativeErrorText } from "@/lib/native-error";
import { isRecord } from "@/lib/settings-model";
import { copyText } from "@/lib/clipboard";
import {
  type RecoveryStatus,
  recoveryStatus,
  stageRecovery,
  relaunchApp,
  getDiagnosticsReport,
  isTauri,
} from "@/lib/tauri";

function RecoveryRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  params.set("section", "recovery");
  return <Navigate to={`/settings?${params.toString()}`} replace />;
}

export function RecoveryContent({
  standalone = false,
}: {
  standalone?: boolean;
}) {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const load = useCallback(() => recoveryStatus(), []);
  const {
    data,
    error: statusError,
    loading,
    reload,
    acceptNativeValue,
  } = useNativeResource(load);
  const shared = useContext(RecoveryContext);
  const preparing = shared?.stage === "preparing";
  const status =
    shared?.stage && shared.stage !== "preparing" ? shared.stage : data;
  const [error, setError] = useState<unknown>(null);
  const [recoveryError, setRecoveryError] = useState<unknown>(null);
  const [working, setWorking] = useState(false);
  const busy = working || preparing;
  const [confirm, setConfirm] = useState(false);
  const running = useRef(false);
  const restartButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const notifiedStatusError = useRef<unknown>(null);
  const pending = status?.pending;
  const reportError = useCallback(
    (reason: unknown) => {
      setError(reason);
      if (confirm && isRecord(reason) && reason.code === "STORAGE_CORRUPT") {
        setRecoveryError(reason);
      }
      if (!confirm) notifyMessage("error", nativeErrorText(reason, latest));
    },
    [confirm, latest],
  );
  useEffect(() => {
    if (!statusError) notifiedStatusError.current = null;
    else if (status && notifiedStatusError.current !== statusError) {
      notifiedStatusError.current = statusError;
      notifyMessage("error", nativeErrorText(statusError, latest));
    }
  }, [status, statusError, latest]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function run(action: () => Promise<void>) {
    if (busy || running.current) return;
    running.current = true;
    setWorking(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      if (mounted.current || confirm) reportError(reason);
    } finally {
      running.current = false;
      // 缓存页隐藏时只停止副作用，待处理状态仍需收尾。
      setWorking(false);
    }
  }
  async function stageOrReadBack(): Promise<RecoveryStatus> {
    try {
      return await stageRecovery();
    } catch (reason) {
      // 另一窗口可能已先安排恢复。只读回状态，不重放写入。
      if (
        !mounted.current ||
        !isRecord(reason) ||
        reason.code !== "STORAGE_CORRUPT"
      )
        throw reason;
      const current = await recoveryStatus().catch(() => null);
      if (!current?.pending) throw reason;
      return current;
    }
  }
  async function schedule() {
    shared?.setStage("preparing");
    let result: RecoveryStatus;
    try {
      result = await stageOrReadBack();
    } catch (reason) {
      shared?.setStage(null);
      throw reason;
    }
    shared?.setStage(result);
    if (mounted.current) acceptNativeValue(result);
    setRecoveryError(null);
    setConfirm(false);
  }
  if (standalone && (!isTauri() || (status && !status.active)))
    return <RecoveryRedirect />;

  const content = (
    <>
      {loading && !status && <SurfaceState>{t("common.loading")}</SurfaceState>}
      <ResourceError
        error={status ? null : statusError}
        retry={() => void reload()}
      />
      {status ? (
        <Card>
          <CardContent className="grid min-w-0 gap-3">
            <h3 className="font-semibold">
              {t(status.active ? "recovery.isolated" : "recovery.noAction")}
            </h3>
            {status.active ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("recovery.preserved")}
                </p>
                <div
                  role="region"
                  tabIndex={0}
                  aria-label={t("recovery.isolated")}
                  data-surface="reading"
                  className="max-h-36 min-w-0 overflow-y-auto rounded-lg border border-amber-500/40 p-3 text-sm wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <p role="alert">{status.reason}</p>
                  {recoveryError ? (
                    <div className="mt-3 space-y-1 border-t pt-3 text-destructive">
                      <p role="alert">{nativeErrorText(recoveryError, t)}</p>
                      {isRecord(recoveryError) &&
                      typeof recoveryError.message === "string" ? (
                        <p className="whitespace-pre-wrap">
                          {errorMessage(recoveryError)}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </>
            ) : null}
            {status.archiveId ? (
              <p
                className="max-h-24 overflow-y-auto text-sm wrap-anywhere"
                tabIndex={0}
              >
                {t("recovery.archive", { id: status.archiveId })}
              </p>
            ) : null}
            {status.active ? (
              <Button
                variant="outline"
                className="h-auto min-h-(--control-height) max-w-full py-1 justify-self-start whitespace-normal"
                aria-disabled={busy}
                onKeyDownCapture={guardControlActivation}
                onClick={() =>
                  void run(async () => {
                    const report = await getDiagnosticsReport();
                    if (!mounted.current) return;
                    await copyText(JSON.stringify(report, null, 2));
                    if (mounted.current)
                      notifyMessage("success", latest("recovery.copied"));
                  })
                }
              >
                {t("recovery.diagnostics")}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {status?.active ? (
        <fieldset
          data-surface="panel"
          className="min-w-0 space-y-3"
          onKeyDownCapture={guardControlActivation}
          aria-label={t("recovery.settings")}
        >
          <legend className="max-w-full text-sm font-medium">
            <h3 className="inline-flex min-w-0 items-center gap-2 text-sm font-medium">
              {t("recovery.settings")}
              <HelpTooltip
                label={`${t("recovery.settings")} · ${t("title.help")}`}
              >
                {t("recovery.scheduleHint")}
              </HelpTooltip>
            </h3>
          </legend>
          {preparing && !confirm && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("recovery.preparing")}
            </p>
          )}
          {pending ? (
            <>
              <p
                role="status"
                tabIndex={0}
                className="min-w-0 overflow-auto text-sm"
              >
                {t("recovery.pending")}
              </p>
              <Button
                ref={restartButton}
                className="h-auto min-h-(--control-height) max-w-full py-1 whitespace-normal"
                aria-disabled={busy}
                onClick={() => void run(() => relaunchApp())}
              >
                {t("recovery.restart")}
              </Button>
            </>
          ) : (
            <Button
              variant="destructive"
              disabled={busy}
              className="h-auto min-h-(--control-height) max-w-full py-1 whitespace-normal"
              onClick={() => {
                setError(null);
                setConfirm(true);
              }}
            >
              {t("recovery.schedule")}
            </Button>
          )}
        </fieldset>
      ) : null}
      {error && error !== recoveryError && !confirm ? (
        <p role="alert" className="sr-only">
          {nativeErrorText(error, t)}
        </p>
      ) : null}
      <Dialog
        open={confirm && !pending}
        onOpenChange={(open) => {
          if (!busy) setConfirm(open);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          closeLabel={t("common.close")}
          onKeyDownCapture={guardControlActivation}
          showCloseButton={!busy}
          returnFocusRef={restartButton}
        >
          <DialogHeader>
            <DialogTitle className="pr-8 leading-snug">
              {t("recovery.confirmTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("recovery.confirmWithSettings")}
            </DialogDescription>
          </DialogHeader>
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("recovery.preparing")}
            </p>
          )}
          {error ? (
            <p role="alert" className="wrap-anywhere text-destructive">
              {nativeErrorText(error, t)}
            </p>
          ) : null}
          <DialogFooter>
            <DialogCancel disabled={busy}>{t("common.cancel")}</DialogCancel>
            <Button
              variant="destructive"
              className="h-auto min-h-(--control-height) max-w-full py-1 whitespace-normal"
              aria-disabled={busy}
              onClick={() => void run(schedule)}
            >
              {t("recovery.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
  return standalone ? (
    <NativePage
      title={t("recovery.title")}
      description={t("recovery.description")}
    >
      {content}
    </NativePage>
  ) : (
    content
  );
}

export default function Recovery() {
  return <RecoveryContent standalone />;
}
