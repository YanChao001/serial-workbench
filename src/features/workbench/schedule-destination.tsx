import { useLayoutEffect, useRef } from "react";
import { useI18n, type DictKey } from "@/providers/i18n";
import type { ScheduleAccess } from "./use-schedule-admission";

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
