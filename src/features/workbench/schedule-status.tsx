import type { ReactNode, Ref } from "react";
import { useI18n } from "@/providers/i18n";

// 目标变更由 ScheduleDestination 播报，避免两个状态区同时宣读。
export function ScheduleStatus({
  id,
  statusRef,
  initialFocus,
  composing,
  changed,
  children,
}: {
  id?: string;
  statusRef: Ref<HTMLDivElement>;
  initialFocus?: boolean;
  composing?: boolean;
  changed: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      id={id}
      role={changed ? undefined : "status"}
      ref={statusRef}
      data-workbench-initial-focus={initialFocus ? "" : undefined}
      tabIndex={-1}
      className="me-auto flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm wrap-anywhere not-empty:basis-52 max-h-[28dvh] overflow-y-auto"
    >
      {composing && (
        <span className="text-sm text-muted-foreground">
          {t("workbench.finishComposition")}
        </span>
      )}
      {children}
    </div>
  );
}
