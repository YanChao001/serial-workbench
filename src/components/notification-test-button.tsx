import { useLayoutEffect, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { notifyMessage } from "@/lib/notifications";
import { getDesktopStatus, sendSystemNotification } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useLatestTranslator } from "@/hooks/use-latest-translator";

const testNotice = { id: "desktop-notification-test" };

export function NotificationTestButton({ sound }: { sound?: string }) {
  const { t } = useI18n();
  const latest = useLatestTranslator();
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  useLayoutEffect(
    () => () => {
      if (!active.current) return;
      active.current.abort();
      active.current = null;
      // 缓存路由隐藏时保留组件状态，返回后应能重新测试。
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
        testNotice,
      );
    } catch {
      if (!controller.signal.aborted)
        notifyMessage(
          "error",
          latest("desktop.notificationFailed"),
          testNotice,
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  }
  return (
    <Button
      type="button"
      onKeyDownCapture={guardControlActivation}
      className="h-auto min-h-(--control-height) min-w-0 max-w-full py-1 text-balance whitespace-normal"
      variant="outline"
      aria-disabled={pending}
      aria-busy={pending}
      onClick={() => void test()}
    >
      {t(pending ? "desktop.notificationPending" : "desktop.testNotification")}
    </Button>
  );
}
