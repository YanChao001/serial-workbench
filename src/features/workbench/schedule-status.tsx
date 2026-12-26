import type { ReactNode, Ref } from "react";

// 目标变更由 ScheduleDestination 播报，避免两个状态区同时宣读。
export function ScheduleStatus({
  statusRef,
  changed,
  children,
}: {
  statusRef: Ref<HTMLDivElement>;
  changed: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role={changed ? undefined : "status"}
      ref={statusRef}
      tabIndex={-1}
      className="me-auto flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm wrap-anywhere not-empty:basis-52 max-h-[28dvh] overflow-y-auto"
    >
      {children}
    </div>
  );
}
