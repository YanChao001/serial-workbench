import { guardControlActivation } from "@/commands/guard-action-enter";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function NotificationContent({ children }: { children: ReactNode }) {
  return (
    <Popover>
      <PopoverAnchor asChild>
        <div
          className="app-notification"
          onBlur={(event) => {
            // 详情通过 Portal 呈现，焦点仍属于通知，避免 Sonner 抢回原页面。
            if (
              event.relatedTarget instanceof Element &&
              event.relatedTarget.closest(".app-notification-details")
            )
              event.stopPropagation();
          }}
        >
          {children}
        </div>
      </PopoverAnchor>
    </Popover>
  );
}

/** 详情脱离通知布局，展开不会改变通知及其堆叠的位置。 */
export function NotificationDetails({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={label}
              className="app-notification-details-trigger"
              onKeyDownCapture={guardControlActivation}
            >
              <ChevronDownIcon aria-hidden="true" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent sideOffset={4}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        className="app-notification-details"
        align="end"
        side="top"
        collisionPadding={8}
        hideWhenDetached
        updatePositionStrategy="always"
        aria-label={label}
      >
        <PopoverTitle>{label}</PopoverTitle>
        <pre
          role="region"
          aria-label={label}
          tabIndex={0}
          className="app-notification-details-text"
        >
          <code>{children}</code>
        </pre>
      </PopoverContent>
    </>
  );
}
