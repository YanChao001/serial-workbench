import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { notifyMessage } from "@/lib/notifications";

import { DownloadIcon, RotateCcwIcon, ExternalLinkIcon } from "lucide-react";
import { updateConfigured } from "@/lib/update-availability";
import { ExternalLink } from "@/components/external-link";
import { SettingRow } from "@/components/setting-row";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { getLocale } from "@/i18n/registry";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { APP_CONFIG } from "@/config/app";
import {
  useUpdates,
  checkUpdates,
  installUpdate,
  refreshUpdateStatus,
  restoreUpdateStatus,
} from "@/lib/updates-store";
import { isTauri, relaunchApp, type UpdateStatus } from "@/lib/tauri";
import { repositoryLink } from "@/config/repository";
import { nativeErrorText } from "@/lib/native-error";
import { version as buildVersion } from "../../package.json";

const ReleaseNotesMarkdown = lazy(() =>
  import("@/components/safe-markdown").then(({ SafeMarkdown }) => ({
    default: SafeMarkdown,
  })),
);

export function UpdateSettings() {
  const { t, language } = useI18n();
  const native = isTauri();
  const { settings, update } = useSettings();
  const latest = useLatestTranslator();
  const snapshot = useUpdates();
  const { phase, operationId, status, progress, error } = snapshot;
  const [confirmInstall, setConfirmInstall] = useState<number | null>(null);
  const installingRef = useRef<number | null>(null);
  const focusUpdateStatus = useRef(false);
  const updateStatus = useRef<HTMLParagraphElement>(null);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [releaseNotes, setReleaseNotes] = useState<Pick<
    UpdateStatus,
    "version" | "body"
  > | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<unknown>(null);
  const configured = native && updateConfigured(status);
  const canEditAutomatic = native && (configured || settings.autoCheckUpdates);
  const history = (
    <ExternalLink
      href={repositoryLink("releases", APP_CONFIG.repositoryUrl)}
      className="inline-flex min-w-0 items-center gap-1.5 rounded-sm text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {t("updates.releases")}
      <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
    </ExternalLink>
  );
  const endpoint = status ? status.endpoint : APP_CONFIG.updates.endpoint;
  const checkedAt = status?.checkedAt
    ? new Date(status.checkedAt).toLocaleString(
        getLocale(language).documentLang,
      )
    : null;
  const restartingRef = useRef(false);
  const mounted = useRef(false);
  const notifiedError = useRef<unknown>(null);
  const [engaged, setEngaged] = useState(false);
  useEffect(() => {
    if (!native || !error) notifiedError.current = null;
    else if (!engaged) return;
    else if (notifiedError.current !== error) {
      notifiedError.current = error;
      notifyMessage("error", nativeErrorText(error, latest), {
        id: "updates-error",
      });
    }
  }, [error, latest, native, engaged]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!native) return;
    const restore = () => {
      if (!document.hidden) void restoreUpdateStatus();
    };
    restore();
    window.addEventListener("focus", restore);
    document.addEventListener("visibilitychange", restore);
    return () => {
      window.removeEventListener("focus", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [native]);
  const busy = ["checking", "downloading", "installing"].includes(phase);
  const canRefresh = native && busy;
  const [refreshFailed, setRefreshFailed] = useState<typeof snapshot | null>(
    null,
  );
  const [refreshId, setRefreshId] = useState<number | null>(null);
  const refreshPending = refreshId === operationId;
  async function refresh() {
    if (refreshPending) return;
    updateStatus.current?.focus();
    setRefreshFailed(null);
    setRefreshId(operationId);
    const received = await refreshUpdateStatus();
    // 设置页隐藏时仍保留组件状态，返回后必须能再次刷新。
    setRefreshId((id) => (id === operationId ? null : id));
    if (mounted.current && !received) setRefreshFailed(snapshot);
  }
  const installActive = phase === "downloading" || phase === "installing";
  const percent = progress?.total
    ? Math.min(
        100,
        Math.floor(((progress.downloaded ?? 0) * 100) / progress.total),
      )
    : undefined;
  const statusMessage = !native
    ? t("updates.browserOnly")
    : phase === "downloading"
      ? t("updates.downloading", {
          progress:
            percent === undefined
              ? `${Math.round((progress?.downloaded ?? 0) / 1024)} KB`
              : `${percent}%`,
        })
      : phase === "installing"
        ? t("updates.installing")
        : phase === "installed"
          ? t("updates.installed")
          : phase === "checking"
            ? t("updates.checking")
            : phase === "error"
              ? nativeErrorText(error, t)
              : !configured
                ? t("updates.notConfigured")
                : status?.available
                  ? t("updates.available", { version: status.version ?? "" })
                  : phase === "ready" && status
                    ? t("updates.latest")
                    : t("updates.idle");
  async function install() {
    if (
      installingRef.current === operationId ||
      !configured ||
      phase !== "ready" ||
      confirmInstall !== operationId
    )
      return;
    setEngaged(true);
    installingRef.current = operationId;
    focusUpdateStatus.current = true;
    setConfirmInstall(null);
    try {
      await installUpdate(confirmInstall);
    } catch (reason) {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(reason, latest));
    } finally {
      if (installingRef.current === operationId) installingRef.current = null;
    }
  }
  async function restart() {
    if (
      !native ||
      phase !== "installed" ||
      !confirmRestart ||
      restartingRef.current
    )
      return;
    setEngaged(true);
    restartingRef.current = true;
    setRestartError(null);
    setRestarting(true);
    try {
      await relaunchApp();
      // 原生命令只排队，其他窗口仍可取消重启。
      setConfirmRestart(false);
    } catch (reason) {
      setRestartError(reason);
    } finally {
      restartingRef.current = false;
      setRestarting(false);
    }
  }
  return (
    <section
      id="settings-updates"
      tabIndex={-1}
      aria-label={t("updates.title")}
      className="rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onFocusCapture={() => setEngaged(true)}
      onPointerDownCapture={() => setEngaged(true)}
    >
      <fieldset data-surface="panel" className="min-w-0">
        <legend className="text-sm font-medium">{t("updates.title")}</legend>
        <div className="settings-list">
          <div>
            <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
              <div className="grid min-w-0 flex-1 basis-56 gap-1">
                <h3
                  id="settings-updates-version"
                  tabIndex={-1}
                  className="min-w-0 rounded-sm text-sm font-semibold wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("updates.current", {
                    version: status?.currentVersion ?? buildVersion,
                  })}
                </h3>
                <p
                  ref={updateStatus}
                  role="status"
                  tabIndex={0}
                  className={`min-w-0 rounded-sm text-sm leading-5 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${native && phase === "error" ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {statusMessage}
                </p>
                {canRefresh && refreshFailed === snapshot && (
                  <p role="alert" className="text-sm text-destructive">
                    {t("updates.refreshFailed")}
                  </p>
                )}
                {native && phase === "downloading" ? (
                  <Progress
                    className="mt-1 max-w-sm"
                    value={percent}
                    aria-label={t("updates.install")}
                    aria-valuetext={statusMessage}
                  />
                ) : null}
              </div>
              <div
                className="flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal"
                id="settings-updates-check"
                tabIndex={-1}
                data-testid="updates-actions"
                onKeyDown={guardActionEnter}
              >
                {configured && status?.available ? (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setReleaseNotes({
                        version: status.version,
                        body: status.body,
                      })
                    }
                  >
                    {t("updates.releaseNotes")}
                  </Button>
                ) : null}
                {canRefresh ? (
                  <Button
                    variant="outline"
                    aria-busy={refreshPending}
                    disabled={refreshPending}
                    onClick={() => void refresh()}
                  >
                    {t("updates.refreshStatus")}
                  </Button>
                ) : !configured ? (
                  history
                ) : (
                  <Button
                    variant={
                      status?.available || phase === "installed"
                        ? "outline"
                        : "default"
                    }
                    onClick={() => {
                      if (!configured) return;
                      updateStatus.current?.focus();
                      setEngaged(true);
                      void checkUpdates();
                    }}
                    disabled={phase === "installed"}
                    data-testid="check-updates"
                  >
                    {t(phase === "error" ? "common.retry" : "updates.check")}
                  </Button>
                )}
                {native && phase === "installed" ? (
                  <Button
                    onClick={() => {
                      setRestartError(null);
                      setConfirmRestart(true);
                    }}
                  >
                    <RotateCcwIcon />
                    {t("updates.restart")}
                  </Button>
                ) : configured && status?.available ? (
                  <Button
                    onClick={() => setConfirmInstall(operationId)}
                    disabled={busy}
                    aria-busy={installActive}
                  >
                    <DownloadIcon />
                    {t("updates.install")}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
          <SettingRow
            id="settings-updates-auto"
            icon={SETTINGS_ICONS.autoUpdates}
            hint={
              canEditAutomatic
                ? t(
                    configured
                      ? "updates.autoCheckHint"
                      : "updates.autoInactive",
                  )
                : undefined
            }
            helpLabel={t("common.helpFor", { name: t("updates.autoCheck") })}
            label={
              canEditAutomatic ? (
                <label htmlFor="auto-check-updates">
                  {t("updates.autoCheck")}
                </label>
              ) : (
                t("updates.autoCheck")
              )
            }
          >
            {canEditAutomatic ? (
              <Switch
                id="auto-check-updates"
                checked={settings.autoCheckUpdates}
                onKeyDownCapture={guardControlActivation}
                onCheckedChange={(autoCheckUpdates) => {
                  if (!configured) {
                    if (autoCheckUpdates) return;
                    // 关闭旧偏好后开关会被只读说明替换。
                    document
                      .getElementById("settings-updates-auto")
                      ?.focus({ preventScroll: true });
                  }
                  update({ autoCheckUpdates });
                }}
              />
            ) : (
              <span className="text-sm text-muted-foreground">
                {t(native ? "updates.unavailable" : "updates.desktopOnly")}
              </span>
            )}
          </SettingRow>
          {native && (
            <div>
              <details
                className="min-w-0 text-xs text-muted-foreground"
                onKeyDown={guardActionEnter}
              >
                <summary className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {t("updates.endpoint")}
                </summary>
                <div className="space-y-2 px-3 py-2">
                  {!configured ? <p>{t("updates.keyMissing")}</p> : null}
                  {endpoint && (
                    <p className="break-all font-mono">{endpoint}</p>
                  )}
                  {checkedAt && (
                    <p className="min-w-0 break-words">
                      {t("updates.lastChecked", { time: checkedAt })}
                    </p>
                  )}
                  {configured && history}
                </div>
              </details>
            </div>
          )}
        </div>
      </fieldset>
      <Dialog
        open={releaseNotes !== null}
        onOpenChange={(open) => {
          if (!open) setReleaseNotes(null);
        }}
      >
        <DialogContent
          closeLabel={t("common.close")}
          aria-describedby={undefined}
          className="flex min-h-0 flex-col overflow-hidden sm:max-w-3xl"
        >
          <DialogHeader className="min-w-0 shrink-0 pr-8">
            <DialogTitle className="leading-snug wrap-anywhere">
              {releaseNotes?.version
                ? t("updates.releaseNotesTitle", {
                    version: releaseNotes.version,
                  })
                : t("updates.releaseNotes")}
            </DialogTitle>
          </DialogHeader>
          {/* Radix 的测量层默认 display:table；正文宽度跟随视口，代码与表格各自滚动。 */}
          <ScrollArea className="min-h-0 min-w-0 [&>[data-slot=scroll-area-viewport]]:max-h-[60dvh] [&>[data-slot=scroll-area-viewport]>div]:block!">
            <div
              role="region"
              aria-label={t("updates.releaseNotes")}
              tabIndex={0}
              className="rounded-sm p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_h4]:font-semibold [&_p]:leading-relaxed [&_li]:leading-relaxed [&_a]:break-all"
            >
              {releaseNotes?.body?.trim() ? (
                <Suspense
                  fallback={
                    <p role="status" className="text-sm text-muted-foreground">
                      {t("common.loading")}
                    </p>
                  }
                >
                  <ReleaseNotesMarkdown content={releaseNotes.body} />
                </Suspense>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("updates.noReleaseNotes")}
                </p>
              )}
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>
      <Dialog
        open={
          confirmInstall !== null &&
          configured &&
          confirmInstall === operationId &&
          phase === "ready"
        }
        onOpenChange={(open) => {
          if (!open) setConfirmInstall(null);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          closeLabel={t("common.close")}
          onKeyDown={guardActionEnter}
          onCloseAutoFocus={(event) => {
            if (!focusUpdateStatus.current) return;
            focusUpdateStatus.current = false;
            if (!updateStatus.current) return;
            event.preventDefault();
            updateStatus.current.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("updates.installConfirmTitle")}</DialogTitle>
            <DialogDescription className="min-w-0 wrap-anywhere">
              {status?.version && (
                <span className="mb-2 block font-medium text-foreground">
                  {t("updates.installVersions", {
                    current: status.currentVersion,
                    target: status.version,
                  })}
                </span>
              )}
              {t("updates.installConfirmDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>{t("common.cancel")}</DialogCancel>
            <Button onClick={() => void install()}>
              {t("updates.install")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={native && phase === "installed" && confirmRestart}
        onOpenChange={(open) => {
          if (!restartingRef.current) setConfirmRestart(open);
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          closeLabel={t("common.close")}
          showCloseButton={!restarting}
          onKeyDownCapture={guardControlActivation}
        >
          <DialogHeader>
            <DialogTitle>{t("updates.restart")}</DialogTitle>
            <DialogDescription className="min-w-0 wrap-anywhere">
              {status?.version && (
                <span className="mb-2 block font-medium text-foreground">
                  {t("updates.restartVersion", { version: status.version })}
                </span>
              )}
              {t("updates.restartDescription")}
            </DialogDescription>
          </DialogHeader>
          {restarting && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("updates.requestingRestart")}
            </p>
          )}
          {restartError != null && (
            <p role="alert" className="wrap-anywhere text-sm text-destructive">
              {nativeErrorText(restartError, t)}
            </p>
          )}
          <DialogFooter>
            <DialogCancel disabled={restarting}>
              {t("common.cancel")}
            </DialogCancel>
            <Button aria-disabled={restarting} onClick={() => void restart()}>
              {t("updates.restart")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
