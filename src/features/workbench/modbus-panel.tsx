import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";

export function ModbusPanel({
  tool,
  title,
  initiallyExpanded,
  collapse,
  controls,
  actions,
  children,
}: {
  tool: "registers" | "server";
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
    <section data-protocol-tool={tool} className="modbus-panel">
      <div
        className="workbench-toolbar workbench-receive-toolbar"
        data-surface="transparent"
      >
        <Button
          type="button"
          size="sm"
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
          <span>{title}</span>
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
