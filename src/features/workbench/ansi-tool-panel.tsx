import type { ReactNode } from "react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { handleAnsiPanelKey } from "./ansi-panel-key";

// 独立终端的工具不能改变屏幕行列，否则打开搜索本身就会触发重排并丢失命中。
export function AnsiToolPanel({
  compact,
  className,
  label,
  title = label,
  trigger,
  children,
  onOpen,
  onClose,
}: {
  compact?: boolean;
  className: string;
  label: string;
  title?: string;
  trigger: ReactNode;
  children: ReactNode;
  onOpen?(): void;
  onClose?(): void;
}) {
  if (!compact)
    return (
      <details
        className={className}
        onToggle={(event) => {
          if (event.currentTarget.open) onOpen?.();
          else onClose?.();
        }}
        onKeyDown={(event) => handleAnsiPanelKey(event, onClose)}
      >
        <summary title={title}>{trigger}</summary>
        <div className="px-3 pb-2">{children}</div>
      </details>
    );
  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) onClose?.();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={className}
          title={title}
          onKeyDown={guardControlActivation}
        >
          {trigger}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="w-[30rem] gap-2 p-3 text-xs"
        onOpenAutoFocus={
          onOpen
            ? (event) => {
                event.preventDefault();
                onOpen();
              }
            : undefined
        }
        onKeyDown={(event) => {
          if (!event.defaultPrevented) guardActionEnter(event);
        }}
      >
        <PopoverTitle>{label}</PopoverTitle>
        {children}
      </PopoverContent>
    </Popover>
  );
}
