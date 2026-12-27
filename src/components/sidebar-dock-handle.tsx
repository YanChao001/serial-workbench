import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { GripVertical } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { useI18n } from "@/providers/i18n";

// 快速切换焦点时立即移除上一条说明，与导航链接保持一致。
export function SidebarActionHint({
  right,
  label,
  children,
}: {
  right: boolean;
  label: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip disableHoverableContent open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {open && (
        <TooltipContent side={right ? "left" : "right"}>{label}</TooltipContent>
      )}
    </Tooltip>
  );
}

export function SidebarDockHandle({
  right,
  move,
  children,
}: {
  right: boolean;
  move: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const start = useRef<{ id: number; x: number; y: number } | undefined>(
    undefined,
  );
  const suppress = useRef(false);
  const [preview, setPreview] = useState<"drag" | "ready">();
  function cancel() {
    if (start.current) suppress.current = true;
    start.current = undefined;
    setPreview(undefined);
  }
  useEffect(() => {
    cancel();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      if (start.current) suppress.current = true;
      start.current = undefined;
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
    };
  }, [move]);
  function destination(event: PointerEvent) {
    const x = right ? event.clientX : window.innerWidth - event.clientX;
    return (
      x >= 0 &&
      x <= Math.min(160, window.innerWidth / 3) &&
      event.clientY >= 0 &&
      event.clientY < window.innerHeight
    );
  }
  function moved(event: PointerEvent) {
    const origin = start.current;
    return (
      origin &&
      origin.id === event.pointerId &&
      Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >= 8
    );
  }
  const label = t(right ? "workbench.dockLeft" : "workbench.dockRight");
  return (
    <>
      <SidebarActionHint
        right={right}
        label={
          <>
            {children} · {label}
          </>
        }
      >
        <button
          type="button"
          data-surface="transparent"
          className="app-sidebar-dock flex w-full cursor-grab touch-none select-none items-center gap-1 rounded-md text-start active:cursor-grabbing focus-visible:outline-1 focus-visible:-outline-offset-1"
          onKeyDown={(event) => {
            // 拖动期间由松开指针或取消决定停靠。空格在松键时才会合成点击。
            if (start.current && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            guardControlActivation(event);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            suppress.current = false;
            event.currentTarget.setPointerCapture(event.pointerId);
            start.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
            };
          }}
          onPointerMove={(event) => {
            if (
              start.current?.id !== event.pointerId ||
              (!suppress.current && !moved(event))
            )
              return;
            suppress.current = true;
            setPreview(destination(event) ? "ready" : "drag");
          }}
          onPointerUp={(event) => {
            if (start.current?.id !== event.pointerId) return;
            const drag = suppress.current || moved(event);
            start.current = undefined;
            setPreview(undefined);
            if (drag) {
              suppress.current = true;
              if (destination(event)) move();
            }
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={() => {
            if (start.current) cancel();
          }}
          onClick={(event) => {
            if (!start.current && (event.detail === 0 || !suppress.current))
              move();
          }}
        >
          <GripVertical className="size-3 shrink-0" aria-hidden="true" />
          <span data-dock-label="" className="truncate">
            {children}
          </span>
          <span className="sr-only"> {label}</span>
        </button>
      </SidebarActionHint>
      {preview &&
        createPortal(
          <span
            data-sidebar-drop={preview}
            aria-hidden="true"
            className={`pointer-events-none fixed inset-y-0 z-20 w-[min(160px,33.333vw)] border-2 border-dashed border-primary ${right ? "left-0" : "right-0"} ${preview === "ready" ? "bg-primary/20" : "bg-primary/5"}`}
          />,
          document.body,
        )}
    </>
  );
}
