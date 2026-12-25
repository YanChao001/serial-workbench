import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  type WindowAction,
  requestWindowAction,
  useWindowActionPending,
} from "@/hooks/use-window-action";
import { NotificationTestButton } from "@/components/notification-test-button";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { notifyMessage } from "@/lib/notifications";
import { ResourceError } from "@/components/native-page";
import { SettingRow } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { useLatestTranslator } from "@/hooks/use-latest-translator";
import { useNativeResource } from "@/hooks/use-native-resource";
import {
  getDesktopStatus,
  getAutostartEnabled,
  setAutostartEnabled,
  isTauri,
} from "@/lib/tauri";
import { nativeErrorText } from "@/lib/native-error";
import { BrowserAccessSettings } from "@/features/browser/browser-access-settings";
import { LanAccessSettings } from "@/features/lan/lan-access-settings";
export function DesktopSettings() {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const { settings, update } = useSettings();
  const native = isTauri();
  const trayNote = useRef<HTMLSpanElement>(null);
  const opening = useWindowActionPending("open-window");
  const recovering = useWindowActionPending("recover-main-window");
  const { data, error, loading, reload } = useNativeResource(getDesktopStatus);
  const supported = native && data?.autostartSupported === true;
  const autostart = useNativeResource(getAutostartEnabled, supported);
  const unavailable = native && data?.autostartSupported === false;
  const [readingFrom, setReadingFrom] = useState<"switch" | "retry" | null>(
    null,
  );
  const retrying = readingFrom === "retry";
  const readFailed = supported && !!autostart.error;
  const showToggle =
    readingFrom === "switch" ||
    (!readFailed && !(retrying && autostart.loading));
  const retry = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    // 保留原控件到本次读取完成，只交接仍在本行的焦点。
    if (!readingFrom || autostart.loading) return;
    if (readFailed && document.activeElement === toggle.current)
      retry.current?.focus();
    if (!readFailed && document.activeElement === retry.current)
      toggle.current?.focus();
    setReadingFrom(null);
  }, [readingFrom, autostart.loading, readFailed]);
  const trayUnavailable = native && data?.trayAvailable === false;
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const mounted = useRef(false);
  const notifiedError = useRef<unknown>(null);
  useEffect(() => {
    if (!error) notifiedError.current = null;
    else if (data && notifiedError.current !== error) {
      notifiedError.current = error;
      notifyMessage("error", nativeErrorText(error, latest));
    }
  }, [data, error, latest]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function changeAutostart(value: boolean) {
    if (
      !supported ||
      loading ||
      autostart.loading ||
      autostart.error ||
      autostart.data === null ||
      running.current
    )
      return;
    running.current = true;
    setPending(true);
    try {
      const actual = await setAutostartEnabled(value);
      if (!mounted.current) return;
      autostart.acceptNativeValue(actual);
      if (actual !== value)
        notifyMessage("warning", latest("desktop.autostartMismatch"));
    } catch (reason) {
      if (mounted.current) {
        notifyMessage("error", nativeErrorText(reason, latest));
        setReadingFrom("switch");
        await autostart.reload();
      }
    } finally {
      running.current = false;
      // 缓存页隐藏时保留状态，完成后也要解锁供再次进入。
      setPending(false);
    }
  }
  function runWindow(id: WindowAction) {
    if (!native) return;
    void requestWindowAction(id).catch((reason: unknown) => {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(reason, latest));
    });
  }
  return (
    <section
      id="settings-desktop"
      tabIndex={-1}
      aria-label={t("desktop.settingsTitle")}
      className="space-y-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ResourceError error={data ? null : error} retry={() => void reload()} />
      {!native ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {t("desktop.browserOnly")}
        </p>
      ) : null}
      <div className="settings-list">
        <SettingRow
          id="settings-autostart"
          icon={SETTINGS_ICONS.autostart}
          label={
            unavailable ? (
              <>
                {t("desktop.autostart")}
                <span
                  id="autostart-unavailable"
                  className="mt-1 block text-xs font-normal text-muted-foreground"
                >
                  {t("desktop.autostartUnavailable")}
                </span>
              </>
            ) : (
              t("desktop.autostart")
            )
          }
        >
          {readFailed || retrying ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span role="alert" className="text-xs text-destructive">
                {t("desktop.autostartReadFailed")}
              </span>
              <Button
                ref={retry}
                size="sm"
                variant="outline"
                aria-disabled={retrying}
                aria-busy={retrying}
                onKeyDownCapture={guardControlActivation}
                onClick={() => {
                  if (retrying) return;
                  setReadingFrom("retry");
                  void autostart.reload();
                }}
              >
                {t("common.retry")}
              </Button>
            </div>
          ) : null}
          {showToggle ? (
            <Switch
              ref={toggle}
              checked={supported && autostart.data === true}
              disabled={!supported || autostart.data === null}
              aria-disabled={
                !supported ||
                pending ||
                loading ||
                autostart.loading ||
                autostart.data === null
              }
              aria-busy={pending || loading || autostart.loading}
              aria-describedby={
                unavailable ? "autostart-unavailable" : undefined
              }
              onKeyDownCapture={guardControlActivation}
              onCheckedChange={(value) => void changeAutostart(value)}
              aria-label={t("desktop.autostart")}
            />
          ) : null}
        </SettingRow>
        <SettingRow
          id="settings-background"
          icon={SETTINGS_ICONS.background}
          label={
            trayUnavailable ? (
              <>
                {t("desktop.background")}
                <span
                  id="settings-background-status"
                  ref={trayNote}
                  tabIndex={-1}
                  className="mt-1 block rounded-sm text-xs leading-relaxed font-normal text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t("desktop.trayUnavailable")}
                </span>
              </>
            ) : (
              t("desktop.background")
            )
          }
          hint={
            native && data?.trayAvailable
              ? t("desktop.backgroundDescription")
              : undefined
          }
        >
          <Switch
            aria-describedby={
              trayUnavailable ? "settings-background-status" : undefined
            }
            onKeyDownCapture={guardControlActivation}
            checked={settings.runInBackground}
            disabled={
              !native ||
              loading ||
              (!data?.trayAvailable && !settings.runInBackground)
            }
            onCheckedChange={(value) => {
              if (!native) return;
              // 关闭失效的偏好后开关将禁用，让键盘焦点留在原因说明上。
              if (!value && trayUnavailable)
                trayNote.current?.focus({ preventScroll: true });
              update({ runInBackground: value });
            }}
            aria-label={t("desktop.background")}
          />
        </SettingRow>
        {native && (
          <SettingRow
            id="settings-notifications"
            icon={SETTINGS_ICONS.notifications}
            label={t("desktop.notifications")}
            hint={t("desktop.notificationsDescription")}
          >
            <NotificationTestButton sound={data?.notificationSound} />
          </SettingRow>
        )}
        <SettingRow
          id="settings-windows"
          icon={SETTINGS_ICONS.windows}
          label={t("desktop.windows")}
          hint={native ? t("desktop.windowsDescription") : undefined}
        >
          <div
            className="flex min-w-0 max-w-full flex-wrap items-center gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:text-balance [&>button]:whitespace-normal"
            onKeyDownCapture={guardControlActivation}
          >
            <Button
              variant="outline"
              onClick={() => runWindow("open-window")}
              disabled={!native}
              aria-busy={opening}
              aria-disabled={opening || !native}
              data-testid="open-secondary-window"
            >
              {t(opening ? "commands.openingWindow" : "commands.openWindow")}
            </Button>
            {native && (
              <Button
                variant="outline"
                aria-busy={recovering}
                aria-disabled={recovering}
                onClick={() => runWindow("recover-main-window")}
              >
                {t(
                  recovering
                    ? "commands.recoveringMainWindow"
                    : "commands.recoverMainWindow",
                )}
              </Button>
            )}
          </div>
        </SettingRow>
        {native && <BrowserAccessSettings />}
        {native && <LanAccessSettings />}
      </div>
    </section>
  );
}
