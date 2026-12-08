import { useEffect, useId, useRef, type ReactNode } from "react";
import { notifyUpdating, type NotificationLevel } from "@/lib/notifications";
import { recordUserLog, type UserLogInput } from "@/lib/user-log";

export type ScopedNoticeProps = {
  children: ReactNode;
  level?: NotificationLevel;
  duration?: number;
  dismissible?: boolean;
  /** 原位置已展示内容时只记录本轮日志。 */
  inline?: boolean;
} & (
  | { noticeKey: string; log?: UserLogInput }
  | { noticeKey: unknown; log?: never }
);

export function ScopedNotice({
  children,
  noticeKey,
  log,
  level = log?.level,
  duration = 5000,
  dismissible = true,
  inline = false,
}: ScopedNoticeProps) {
  const id = useId();
  const active = useRef<{
    key: unknown;
    level?: NotificationLevel;
    duration: number;
    notification?: ReturnType<typeof notifyUpdating>;
  } | null>(null);
  const identity = useRef(0);
  const episode = useRef(0);
  useEffect(() => {
    const previous = active.current;
    if (!children) {
      if (previous) {
        episode.current++;
        previous.notification?.dismiss();
        active.current = null;
      }
      return;
    }
    // 用户关闭或自动结束后，普通重渲染仍属于同一轮。
    if (
      previous &&
      Object.is(previous.key, noticeKey) &&
      previous.duration === duration &&
      previous.level === level
    ) {
      if (inline) {
        previous.notification?.dismiss();
        previous.notification = undefined;
      } else {
        previous.notification?.update(children);
      }
      return;
    }
    previous?.notification?.dismiss();
    const toastId = id + ":" + identity.current++;
    if (log) recordUserLog(log, id + ":" + noticeKey + ":" + episode.current);
    active.current = {
      key: noticeKey,
      level,
      duration,
      notification: inline
        ? undefined
        : notifyUpdating(children, {
            id: toastId,
            duration,
            dismissible,
            level,
          }),
    };
  }, [children, id, log, level, noticeKey, duration, dismissible, inline]);
  useEffect(
    () => () => {
      active.current?.notification?.dismiss();
      active.current = null;
    },
    [id],
  );
  return null;
}
