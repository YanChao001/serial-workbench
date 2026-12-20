import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { GripVertical } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/providers/i18n";
import { WorkbenchIconButton } from "./workbench-icon-button";

const edges = ["top", "bottom", "left", "right"] as const;
type Edge = (typeof edges)[number];
const opposite: Record<Edge, Edge> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};
type Panel = "send" | "receive";
type Collapsed = Panel | "none";
type Drag = {
  id: number;
  x: number;
  y: number;
  bounds: DOMRect;
  button: HTMLButtonElement;
};

function targetEdge({ clientX, clientY }: PointerEvent, bounds: DOMRect) {
  if (!bounds.width || !bounds.height) return;
  const x = (clientX - bounds.left) / bounds.width;
  const y = (clientY - bounds.top) / bounds.height;
  const distance = Math.min(x, 1 - x, y, 1 - y);
  if (distance < 0 || distance > 0.25) return;
  if (distance === y) return "top";
  if (distance === 1 - y) return "bottom";
  return distance === x ? "left" : "right";
}

function draftFrame(trigger: HTMLButtonElement | null) {
  return trigger
    ?.closest(".workbench-send")
    ?.querySelector<HTMLElement>(".workbench-draft-frame");
}

function draftSize(frame: HTMLElement) {
  const style = getComputedStyle(frame);
  if (style.getPropertyValue("--workbench-draft-stretched")) return;
  const min = Number.parseFloat(style.minHeight);
  const max = Number.parseFloat(style.maxHeight);
  const height = frame.getBoundingClientRect().height;
  if (!height || !Number.isFinite(min) || !Number.isFinite(max)) return;
  return { height, min, max };
}

function DraftHeightItems({
  trigger,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useI18n();
  const description = useId();
  const [size, setSize] = useState<ReturnType<typeof draftSize>>();
  useLayoutEffect(() => {
    const frame = draftFrame(trigger.current);
    if (!frame) return;
    const measure = () => setSize(draftSize(frame));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [trigger]);
  if (!size) return null;

  function resize(delta: number) {
    // 菜单打开期间可能切换到左右布局，按当前尺寸复查，沿用原生拖动的保存路径。
    const frame = draftFrame(trigger.current);
    if (!frame) return;
    const current = draftSize(frame);
    if (!current) return;
    const { min, max, height } = current;
    frame.style.height = `${Math.min(max, Math.max(min, height + delta))}px`;
  }
  return (
    <>
      <DropdownMenuLabel id={description}>
        {t("workbench.panels.draftHeight", { height: Math.round(size.height) })}
      </DropdownMenuLabel>
      <DropdownMenuItem
        aria-describedby={description}
        disabled={size.height >= size.max - 0.5}
        onSelect={() => resize(24)}
      >
        {t("workbench.panels.increaseDraft")}
      </DropdownMenuItem>
      <DropdownMenuItem
        aria-describedby={description}
        disabled={size.height <= size.min + 0.5}
        onSelect={() => resize(-24)}
      >
        {t("workbench.panels.decreaseDraft")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
}

export function PanelDockHandle({
  panel,
  dock,
  collapsed,
  scope,
  onChange,
}: {
  panel: Panel;
  dock: Edge;
  collapsed: Collapsed;
  scope?: string;
  onChange: (dock: Edge, collapsed: Collapsed) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<{ edge: Edge; bounds: DOMRect }>();
  const current = panel === "send" ? dock : opposite[dock];
  const expanded = collapsed !== panel;

  function cancel() {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    suppressClick.current = true;
    setPreview(undefined);
    if (start.button.hasPointerCapture(start.id))
      start.button.releasePointerCapture(start.id);
  }
  useLayoutEffect(() => {
    setOpen(false);
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      cancel();
    };
  }, [panel, dock, collapsed, scope]);

  function place(edge: Edge) {
    onChange(panel === "send" ? edge : opposite[edge], "none");
  }
  function dragEdge(event: PointerEvent, start: Drag) {
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 8)
      suppressClick.current = true;
    if (suppressClick.current) return targetEdge(event, start.bounds);
  }
  const side = preview?.edge;
  const horizontal = side === "left" || side === "right";
  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <WorkbenchIconButton
            ref={buttonRef}
            data-dock-handle={panel}
            label={t(`workbench.panels.${panel}`)}
            className="cursor-grab touch-none active:cursor-grabbing"
            onPointerDown={(event) => {
              // 菜单等普通点击再开，避免按下时抢走拖动捕获。
              event.preventDefault();
              if (event.button !== 0 || !event.isPrimary || drag.current)
                return;
              suppressClick.current = false;
              const button = event.currentTarget;
              const area = button.closest(".workbench-panels");
              if (!area) return;
              button.focus({ preventScroll: true });
              button.setPointerCapture(event.pointerId);
              drag.current = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                bounds: area.getBoundingClientRect(),
                button,
              };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              if (!start || start.id !== event.pointerId) return;
              const edge = dragEdge(event, start);
              if (edge !== side)
                setPreview(edge ? { edge, bounds: start.bounds } : undefined);
            }}
            onPointerUp={(event) => {
              const start = drag.current;
              if (!start || start.id !== event.pointerId) return;
              const edge = dragEdge(event, start);
              drag.current = null;
              setPreview(undefined);
              if (edge) place(edge);
            }}
            onLostPointerCapture={(event) => {
              if (event.pointerId === drag.current?.id) cancel();
            }}
            onPointerCancel={(event) => {
              if (event.pointerId === drag.current?.id) cancel();
            }}
            onClick={(event) => {
              if (event.detail === 0 || !suppressClick.current) setOpen(true);
            }}
          >
            <GripVertical aria-hidden="true" />
          </WorkbenchIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            // 折叠或 F6 已将焦点交给工作区，退场动画结束时勿抢回手柄。
            if (
              buttonRef.current
                ?.closest(".workbench-panels")
                ?.contains(document.activeElement)
            )
              event.preventDefault();
          }}
        >
          <DropdownMenuRadioGroup value={current}>
            {edges.map((edge) => (
              <DropdownMenuRadioItem
                key={edge}
                value={edge}
                onSelect={() => place(edge)}
              >
                {t(`workbench.panels.${edge}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {open && panel === "send" && collapsed === "none" && (
            <DraftHeightItems trigger={buttonRef} />
          )}
          <DropdownMenuItem
            onSelect={() => onChange(dock, expanded ? panel : "none")}
          >
            {t(
              panel === "send"
                ? expanded
                  ? "workbench.panels.collapseSend"
                  : "workbench.panels.expandSend"
                : expanded
                  ? "workbench.panels.collapseReceive"
                  : "workbench.panels.expandReceive",
            )}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onChange("bottom", "none")}>
            {t("workbench.panels.reset")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {preview &&
        createPortal(
          <span
            data-panel-drop={side}
            aria-hidden="true"
            className="pointer-events-none fixed z-20 border-2 border-dashed border-primary bg-primary/15"
            style={{
              left:
                preview.bounds.left +
                (side === "right" ? preview.bounds.width / 2 : 0),
              top:
                preview.bounds.top +
                (side === "bottom" ? preview.bounds.height / 2 : 0),
              width: preview.bounds.width / (horizontal ? 2 : 1),
              height: preview.bounds.height / (horizontal ? 1 : 2),
            }}
          />,
          document.body,
        )}
    </>
  );
}
