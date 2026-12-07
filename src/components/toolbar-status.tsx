import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** 使用现有工具栏余宽。状态变化不改变工具栏的行数或高度。 */
export function ToolbarStatus({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-slot="toolbar-status"
      className={cn("desktop-toolbar-status", className)}
    >
      {children}
    </div>
  );
}

/** 状态切换时保留单个图标控件的位置，空槽不会进入焦点顺序。 */
export function ToolbarActionSlot({ children }: { children: ReactNode }) {
  return <span className="desktop-toolbar-action-slot">{children}</span>;
}
