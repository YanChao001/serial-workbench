import { useId, useState, type ReactNode, type RefObject } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverTitle,
} from "@/components/ui/popover";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { keepComposition } from "./use-draft-input";
import { useI18n } from "@/providers/i18n";

export function ModbusPopup({
  label,
  icon,
  open,
  onOpenChange,
  children,
  align = "end",
  meter,
  onOpen,
  returnCell,
  keepTarget,
  composing = false,
}: {
  label: string;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  align?: "start" | "end";
  meter?: boolean;
  onOpen?: () => void;
  returnCell?: RefObject<HTMLButtonElement | null>;
  keepTarget?: boolean;
  composing?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <WorkbenchIconButton
          label={label}
          variant={open ? "secondary" : "ghost"}
          {...(meter ? { role: "checkbox", "aria-checked": open } : {})}
          onKeyDown={guardControlActivation}
        >
          {icon}
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        className="modbus-popup"
        align={align}
        aria-label={label}
        onOpenAutoFocus={(event) => {
          if (onOpen) {
            event.preventDefault();
            onOpen();
          }
        }}
        onCloseAutoFocus={(event) => {
          if (!returnCell) return;
          const cell = returnCell.current;
          returnCell.current = null;
          if (!cell || cell.disabled || !cell.getClientRects().length) return;
          event.preventDefault();
          cell.focus();
        }}
        onInteractOutside={(event) => {
          if (
            keepTarget &&
            event.target instanceof Element &&
            event.target.closest(".modbus-value, [data-modbus-read]")
          )
            event.preventDefault();
          else if (returnCell) returnCell.current = null;
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <PopoverTitle>{label}</PopoverTitle>
          <WorkbenchIconButton
            label={t("common.close")}
            {...(composing && keepComposition)}
            disabled={composing}
            onKeyDown={guardControlActivation}
            onClick={() => onOpenChange(false)}
          >
            <X aria-hidden="true" />
          </WorkbenchIconButton>
        </div>
        {children}
      </PopoverContent>
    </Popover>
  );
}
export function ModbusPanel({
  tool,
  composing = false,
  title,
  initiallyExpanded,
  collapse,
  controls,
  actions,
  children,
}: {
  tool: "registers" | "server";
  composing?: boolean;
  title: string;
  initiallyExpanded?: boolean;
  collapse: () => void;
  controls: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(!!initiallyExpanded);
  const id = useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section
      data-protocol-tool={tool}
      className="modbus-panel"
      onPointerDownCapture={(event) => {
        // 编辑浮层挂在 Portal，表格和工具栏按下时不能先失焦、再用尚未确认的值执行。
        if (
          !composing ||
          event.button !== 0 ||
          !(event.target instanceof Node) ||
          !event.currentTarget.contains(event.target)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
    >
      <div
        className="workbench-toolbar workbench-receive-toolbar"
        data-surface="transparent"
      >
        <Button
          type="button"
          size={open ? "icon-sm" : "sm"}
          className={open ? "workbench-icon-button" : undefined}
          variant="ghost"
          data-modbus-toggle=""
          title={title}
          aria-label={title}
          aria-expanded={open}
          aria-controls={id}
          onKeyDown={guardControlActivation}
          onClick={() => {
            if (open) collapse();
            setOpen(!open);
          }}
        >
          <Chevron aria-hidden="true" />
          <span className={open ? "sr-only" : undefined}>{title}</span>
        </Button>
        {open && (
          <>
            {controls}
            <div className="workbench-receive-actions">{actions}</div>
          </>
        )}
      </div>
      <div
        id={id}
        hidden={!open}
        className="modbus-content app-reading-surface"
      >
        {children}
      </div>
    </section>
  );
}
