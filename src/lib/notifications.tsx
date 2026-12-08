import { useSyncExternalStore, type ReactNode } from "react";
import { toast, type ExternalToast } from "sonner";
import { NotificationContent } from "@/components/notification-content";
import { cn } from "@/lib/utils";

export type NotificationLevel = "info" | "success" | "warning" | "error";
type NotificationOptions = ExternalToast & { level?: NotificationLevel };

/** 消息、寿命与标识由应用通知入口管理。 */
export function notifyMessage(
  level: NotificationLevel,
  message: string,
  options?: Pick<ExternalToast, "id" | "duration">,
) {
  return options ? toast[level](message, options) : toast[level](message);
}

export function dismissNotification(id: string | number) {
  toast.dismiss(id);
}

/** 自定义通知统一附加正文容器，寿命与标识继续由 Sonner 管理。 */
export function notifyCustom(
  render: (id: string | number) => ReactNode,
  options?: NotificationOptions,
) {
  const { level, className, ...toastOptions } = options ?? {};
  return toast.custom(
    (id) => <NotificationContent>{render(id)}</NotificationContent>,
    {
      ...toastOptions,
      className: cn(className, level && `cn-toast-${level}`),
    },
  );
}

/** 正文变动保留通知标识和倒计时。 */
export function notifyUpdating(
  initial: ReactNode,
  options: NotificationOptions & { id: string | number },
) {
  let value = initial;
  const listeners = new Set<() => void>();
  const getSnapshot = () => value;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const update = (next: ReactNode) => {
    if (value === next) return;
    value = next;
    for (const listener of listeners) listener();
  };
  notifyCustom(
    () => <UpdatingContent getSnapshot={getSnapshot} subscribe={subscribe} />,
    options,
  );
  return {
    update,
    dismiss() {
      update(null);
      dismissNotification(options.id);
    },
  };
}

function UpdatingContent({
  getSnapshot,
  subscribe,
}: {
  getSnapshot: () => ReactNode;
  subscribe: (listener: () => void) => () => void;
}) {
  const value = useSyncExternalStore(subscribe, getSnapshot, () => null);
  return <>{value}</>;
}
