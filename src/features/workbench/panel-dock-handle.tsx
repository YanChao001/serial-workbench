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
import {
  guardControlActivation,
  guardDragKey,
} from "@/commands/guard-action-enter";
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
  stacked: boolean;
  panelHeight?: number;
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

// 收发区宽度由工作台容器决定，菜单和预览共同读取实际布局使用的断点。
function stacksSides(area: Element) {
  return (
    getComputedStyle(area)
      .getPropertyValue("--workbench-stack-sides")
      .trim() === "1"
  );
}

function dockLabel(edge: Edge, stacked: boolean) {
  if (stacked && edge === "left") return "workbench.panels.leftStacked";
  if (stacked && edge === "right") return "workbench.panels.rightStacked";
  return `workbench.panels.${edge}` as const;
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
  const [preview, setPreview] = useState<{ edge: Edge; start: Drag }>();
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const area = buttonRef.current?.closest(".workbench-panels");
    if (!area) return;
    const measure = () => setStacked(stacksSides(area));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [open]);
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

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <WorkbenchIconButton
            ref={buttonRef}
            data-dock-handle={panel}
            onBlur={cancel}
            onKeyDownCapture={(event) => {
              if (
                drag.current &&
                guardDragKey(event, event.key === "ArrowDown")
              )
                return;
              guardControlActivation(event);
            }}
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
                stacked: stacksSides(area),
                panelHeight:
                  collapsed === "none" &&
                  getComputedStyle(area).flexDirection.startsWith("column")
                    ? button
                        .closest(".workbench-send, .workbench-editor")
                        ?.getBoundingClientRect().height
                    : undefined,
                button,
              };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              if (!start || start.id !== event.pointerId) return;
              const edge = dragEdge(event, start);
              if (edge !== preview?.edge)
                setPreview(edge ? { edge, start } : undefined);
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
              if (
                !drag.current &&
                (event.detail === 0 || !suppressClick.current)
              )
                setOpen(true);
            }}
          >
            <GripVertical aria-hidden="true" />
          </WorkbenchIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onKeyDownCapture={guardControlActivation}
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
                {t(dockLabel(edge, stacked))}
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
      {preview && <DockPreview {...preview} />}
    </>
  );
}

function DockPreview({ edge, start }: { edge: Edge; start: Drag }) {
  const { t } = useI18n();
  const { bounds, stacked, panelHeight } = start;
  const side =
    stacked && edge === "left"
      ? "top"
      : stacked && edge === "right"
        ? "bottom"
        : edge;
  const horizontal = side === "left" || side === "right";
  const width = horizontal ? bounds.width / 2 : bounds.width;
  const height = horizontal
    ? bounds.height
    : (panelHeight ?? bounds.height / 2);
  return createPortal(
    <div
      data-panel-drop={side}
      aria-hidden="true"
      className="pointer-events-none fixed z-20 grid place-items-center border-2 border-dashed border-primary bg-primary/15"
      style={{
        left: bounds.left + (side === "right" ? bounds.width - width : 0),
        top: bounds.top + (side === "bottom" ? bounds.height - height : 0),
        width,
        height,
      }}
    >
      {side !== edge && (
        <span className="rounded-md bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-sm">
          {t(dockLabel(edge, stacked))}
        </span>
      )}
    </div>,
    document.body,
  );
}
