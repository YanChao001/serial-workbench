import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  openOtherWindow,
  sendSystemNotification,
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
function NotificationTestButton({ sound }: { sound?: string }) {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  useLayoutEffect(
    () => () => {
      if (!active.current) return;
      active.current.abort();
      active.current = null;
      // 缓存路由隐藏时保留组件状态，返回设置后应能重新测试。
      setPending(false);
    },
    [],
  );

  async function test() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    try {
      // 自检不依赖开机启动状态。桌面设置未加载完成时只补读平台提示音。
      const notificationSound =
        sound ?? (await getDesktopStatus()).notificationSound;
      if (controller.signal.aborted) return;
      const granted = await sendSystemNotification(
        t("shell.title"),
        t("desktop.testNotificationBody"),
        { sound: notificationSound, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      notifyMessage(
        granted ? "info" : "warning",
        latest(
          granted
            ? "desktop.notificationRequested"
            : "desktop.notificationDenied",
        ),
        { id: "desktop-notification-test" },
      );
    } catch (reason) {
      if (!controller.signal.aborted)
        notifyMessage("error", nativeErrorText(reason, latest));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  return (
    <Button
      variant="outline"
      aria-disabled={pending}
      aria-busy={pending}
      onClick={() => void test()}
    >
      {t(pending ? "desktop.notificationPending" : "desktop.testNotification")}
    </Button>
  );
}

export function DesktopSettings() {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const { settings, update } = useSettings();
  const native = isTauri();
  const { data, error, loading, reload } = useNativeResource(loadDesktop);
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
  async function runDesktop(action: () => Promise<void>) {
    if (!native || running.current) return;
    running.current = true;
    setPending(true);
    try {
      await action();
    } catch (reason) {
      if (mounted.current)
        notifyMessage("error", nativeErrorText(reason, latest));
    } finally {
      running.current = false;
      if (mounted.current) setPending(false);
    }
  }
  function changeDesktop(change: () => Promise<unknown>) {
    void runDesktop(async () => {
      await change();
      if (mounted.current) await reload();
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
            onCheckedChange={(value) =>
              changeDesktop(() => setAutostartEnabled(value))
            }
            aria-label={t("desktop.autostart")}
          />
        </SettingRow>
        <SettingRow
          id="settings-background"
          icon={SETTINGS_ICONS.background}
          label={t("desktop.background")}
          hint={
            native && data && !data.trayAvailable
              ? t("desktop.trayUnavailable")
              : undefined
          }
        >
          <Switch
            checked={settings.runInBackground}
            disabled={
              !native ||
              loading ||
              (!data?.trayAvailable && !settings.runInBackground)
            }
            onCheckedChange={(value) => {
              if (native) update({ runInBackground: value });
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
        >
          <Button
            onClick={() => changeDesktop(openOtherWindow)}
            disabled={!native || loading || pending}
            data-testid="open-secondary-window"
          >
            {t("commands.openWindow")}
          </Button>
        </SettingRow>
        {native && <BrowserAccessSettings />}
        {native && <LanAccessSettings />}
      </div>
    </section>
  );
}
