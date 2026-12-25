import { useEffect, type ReactNode } from "react";
import {
  ScopedNotice,
  type ScopedNoticeProps,
} from "@/components/scoped-notice";
import {
  dismissNotification,
  notifyCustom,
  notifyUpdating,
  type NotificationLevel,
} from "@/lib/notifications";
import { recordUserLog, type UserLogInput } from "@/lib/user-log";
export {
  operationFailureKey,
  operationFailureEventKey,
} from "@/lib/operation-failure";

// 窗口级真实事件账本：独立于工具的挂载周期，不保留操作输入或原始错误。
const EVENT_LIMIT = 512;
type FailurePresentation = "fallback" | "preferred";
type NoticeEvent = {
  shown: boolean;
  fallback?: ReturnType<typeof notifyUpdating>;
};
const events = new Map<string, NoticeEvent>();
function emitEvent(
  eventKey: string,
  children: ReactNode,
  {
    log,
    inline = false,
    presentation,
    className,
    level = log?.level,
  }: {
    log?: UserLogInput;
    inline?: boolean;
    presentation?: FailurePresentation;
    className?: string;
    level?: NotificationLevel;
  } = {},
) {
  const previous = events.get(eventKey);
  if (previous) {
    if (inline && previous.shown) {
      previous.shown = false;
      previous.fallback = undefined;
      dismissNotification(eventKey);
    } else if (presentation === "preferred" && previous.fallback) {
      // 终态投影可能先到。更新原通知的正文，保留倒计时和日志条目。
      previous.fallback.update(children);
      previous.fallback = undefined;
    }
    return;
  }
  const entry: NoticeEvent = { shown: !inline };
  events.set(eventKey, entry);
  if (events.size > EVENT_LIMIT) events.delete(events.keys().next().value!);
  if (log) recordUserLog(log, eventKey);
  if (inline) return;
  // 真实事件的五秒寿命不随工具关闭、路由切换或 StrictMode 的清理重置。
  const retire = () => {
    entry.fallback = undefined;
  };
  const options = {
    id: eventKey,
    duration: 5000,
    onDismiss: retire,
    onAutoClose: retire,
    className,
    level,
  };
  if (presentation === "fallback") {
    entry.fallback = notifyUpdating(children, options);
  } else {
    notifyCustom(() => children, options);
  }
}

export function notifyWorkbenchFailure(
  eventKey: string,
  log: UserLogInput,
  presentation: FailurePresentation = "fallback",
) {
  emitEvent(
    eventKey,
    <span role="alert">
      {log.context ? `${log.context}: ` : ""}
      {log.message}
    </span>,
    { log, presentation },
  );
}

/** 持续告警的通知寿命与逐条事件日志分离，不因后续事件刷新五秒计时。 */
export function notifyWorkbenchMessage(
  eventKey: string,
  message: string,
  level: NotificationLevel,
  layer: "foreground" | "background" = "foreground",
) {
  emitEvent(eventKey, <span>{message}</span>, {
    level,
    className: layer === "background" ? "cn-toast-background" : undefined,
  });
}

/** 工作台事件可跨工具关停留存，其余状态跟随来源组件。 */
export function WorkbenchNotice({
  eventKey,
  children,
  log,
  inline,
  level = log?.level,
  ...props
}: Omit<ScopedNoticeProps, "noticeKey"> & {
  noticeKey: string;
  /** 真实操作身份；同一事件跨工具重开和多个展示入口只通知、入账一次。 */
  eventKey?: string;
}) {
  useEffect(() => {
    if (eventKey && children)
      emitEvent(eventKey, children, { log, inline, level });
  }, [children, eventKey, inline, level, log]);
  return eventKey ? null : (
    <ScopedNotice {...props} log={log} inline={inline} level={level}>
      {children}
    </ScopedNotice>
  );
}
