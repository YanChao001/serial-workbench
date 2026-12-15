import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/providers/i18n";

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
      <button
        type="button"
        className="block w-full cursor-grab touch-none truncate text-start active:cursor-grabbing focus-visible:outline-1 focus-visible:-outline-offset-1"
        title={label}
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
          if (event.detail === 0 || !suppress.current) move();
        }}
      >
        {children}
        <span className="sr-only"> {label}</span>
      </button>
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
