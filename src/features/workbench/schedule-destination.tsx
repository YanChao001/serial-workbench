import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useI18n, type DictKey } from "@/providers/i18n";
import type { ScheduleAccess } from "./use-schedule-admission";

// 与 useScheduleGuard 核对相同的会话变化。它负责取消准备请求，这里处理点击前还未松开的按压。
export function ScheduleStartButton({
  access,
  actionId,
  restriction,
  destinationId,
  onInterrupt,
  onClick,
  disabled,
  children,
}: {
  access?: ScheduleAccess;
  actionId?: string;
  restriction?: DictKey;
  destinationId: string;
  onInterrupt: () => void;
  onClick: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const interrupt = useRef(onInterrupt);
  interrupt.current = onInterrupt;
  const bind = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      return () => {
        if (button.matches(":active")) interrupt.current();
        if (button.ownerDocument.activeElement === button)
          button.ownerDocument.getElementById(destinationId)?.focus();
      };
    },
    [destinationId],
  );
  return (
    <Button
      type="button"
      size="sm"
      key={JSON.stringify([
        actionId,
        restriction,
        access?.session.revision,
        access?.session.configurationRevision,
      ])}
      ref={bind}
      aria-describedby={destinationId}
      onClick={onClick}
      disabled={!access || !actionId || !!restriction || disabled}
    >
      {children}
    </Button>
  );
}

export function ScheduleDestination({
  id,
  access,
  restriction,
  changed,
  changedMessage = "repeatSend.changed",
}: {
  id?: string;
  access?: Pick<ScheduleAccess, "target" | "port">;
  restriction?: DictKey;
  changed: boolean;
  changedMessage?: DictKey;
}) {
  const { t } = useI18n();
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    if (!element || !changed) return;
    const { activeElement, body } = element.ownerDocument;
    // 启动按钮禁用后可能丢失焦点；用户已移到别的控件时保留原位。
    if (
      activeElement === body ||
      activeElement?.getAttribute("role") === "dialog"
    )
      element.focus();
  }, [changed]);
  return (
    <div
      id={id}
      ref={header}
      tabIndex={-1}
      className="grid gap-1 wrap-anywhere"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">
          {access
            ? t("repeatSend.destination", {
                port: access.port,
                epoch: access.target.sessionEpoch ?? "",
              })
            : t("repeatSend.selectSession")}
        </span>
        {restriction && restriction !== "workbench.accessLost" && (
          <span className="text-sm text-muted-foreground">
            {t(restriction)}
          </span>
        )}
      </div>
      {changed && (
        <p className="text-sm" role="status">
          {t(changedMessage)}
        </p>
      )}
    </div>
  );
}
