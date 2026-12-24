import { useEffect, useRef, useState } from "react";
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
async function loadDesktop() {
  const status = await getDesktopStatus();
  const autostart = status.autostartSupported
    ? await getAutostartEnabled()
    : false;
  return { ...status, autostart };
}
export function DesktopSettings() {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const { settings, update } = useSettings();
  const native = isTauri();
  const trayNote = useRef<HTMLSpanElement>(null);
  const opening = useWindowActionPending("open-window");
  const recovering = useWindowActionPending("recover-main-window");
  const { data, error, loading, reload } = useNativeResource(loadDesktop);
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
    if (!native || running.current) return;
    running.current = true;
    setPending(true);
    try {
      await setAutostartEnabled(value);
      if (mounted.current) await reload();
    } catch (reason) {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(reason, latest));
    } finally {
      running.current = false;
      if (mounted.current) setPending(false);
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
          label={t("desktop.autostart")}
        >
          <Switch
            checked={data?.autostart ?? false}
            disabled={
              !native || loading || pending || !data?.autostartSupported
            }
            onCheckedChange={(value) => void changeAutostart(value)}
            aria-label={t("desktop.autostart")}
          />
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
