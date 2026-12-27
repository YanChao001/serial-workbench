import { CompactLabel } from "@/components/compact-label";
import { guardActionEnter, guardDragKey } from "@/commands/guard-action-enter";
import { isContextMenuShortcut, isImeKey } from "@/commands/shortcuts";
import { DEFAULT_CUSTOM_ACCENT } from "@/lib/accent-colors";
import type { PointerEvent, ReactElement } from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import { registerScopedCommands } from "@/commands/register-scoped";
import { CommandsContext } from "@/providers/commands-context";
import { viewNavigationCommands } from "@/commands/view-navigation";
import type { AppCommand } from "@/commands/types";
import type {
  DeviceDescriptor,
  ObjectRef,
  SessionSnapshot,
  WorkspaceView,
} from "@serial-workbench/contracts";
import { PinIcon, Plus, X } from "lucide-react";
import {
  RuleTabCommand,
  type RuleLocation,
  type RuleShortcut,
} from "./rule-shortcuts";
import { WorkspaceViewIcon } from "./workspace-view-icon";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipProvider,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { WorkbenchIconButton } from "./workbench-icon-button";
import type { WorkbenchLabels } from "./labels";
import { distinctLabels } from "@/lib/distinct-labels";
export type SessionTab = {
  id: string;
  sessionId?: string;
  /** Last confirmed view source, retained for reconnect/layout only, never access. */
  source?: { device: DeviceDescriptor; session: SessionSnapshot };
  view?: WorkspaceView;
  captureRef?: ObjectRef;
  captureNumber?: number;
  transientCapture?: true;
  recordingName?: string;
};
// 置顶仅改变标签栏顺序，保留文档和会话匹配顺序，取消后可原位恢复。
export function visibleTabOrder(tabs: SessionTab[]) {
  const pinned = tabs.filter((tab) => tab.view?.pinned);
  return pinned.length
    ? [...pinned, ...tabs.filter((tab) => !tab.view?.pinned)]
    : tabs;
}
export type SessionTabStatus = {
  rules?: readonly RuleShortcut[];
  openRule?: (trigger: HTMLElement, location: RuleLocation) => void;
  state: "connected" | "pending" | "disconnected" | "restricted";
  label: string;
};
type WindowAction = {
  label: string;
  canOpen: (tab: SessionTab) => boolean;
  open: (tab: SessionTab) => void;
  scope?: (tab: SessionTab) => string;
};

function WindowTab({
  tab,
  action,
  children,
}: {
  tab: SessionTab;
  action: WindowAction;
  children: ReactElement;
}) {
  const enabled = action.canOpen(tab);
  const scope = action.scope?.(tab);
  const menuValid = useRef(false);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    finish: () => void;
    abandon: () => void;
  } | null>(null);
  const suppressClick = useRef(false);

  // 同一标签可能在手势或菜单期间重新连接。旧操作即使切回原目标也不能恢复。
  useLayoutEffect(() => {
    return () => {
      menuValid.current = false;
      drag.current?.abandon();
    };
  }, [enabled, scope, tab.sessionId, tab.source?.session.sessionEpoch]);

  function moved(event: PointerEvent) {
    const start = drag.current;
    return (
      start?.id === event.pointerId &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 8
    );
  }
  function cancel(event: PointerEvent) {
    if (drag.current?.id === event.pointerId) drag.current.abandon();
  }

  return (
    <ContextMenu
      onOpenChange={(open) => {
        menuValid.current = open && enabled;
        drag.current?.finish();
      }}
    >
      <ContextMenuTrigger
        asChild
        aria-haspopup="menu"
        onKeyDownCapture={(event) => {
          if (
            drag.current &&
            guardDragKey(
              event,
              ["Delete", "ArrowLeft", "ArrowRight", "Home", "End"].includes(
                event.key,
              ) || isContextMenuShortcut(event.nativeEvent),
            )
          )
            return;
          if (
            event.defaultPrevented ||
            !isContextMenuShortcut(event.nativeEvent)
          )
            return;
          event.preventDefault();
          if (event.repeat) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: bounds.left,
              clientY: bounds.bottom,
            }),
          );
        }}
        onBlur={() => drag.current?.abandon()}
        onPointerDown={(event) => {
          suppressClick.current = false;
          drag.current?.finish();
          if (!enabled || event.button !== 0 || event.pointerType !== "mouse")
            return;
          const button = event.currentTarget;
          const pointerId = event.pointerId;
          button.focus({ preventScroll: true });
          button.setPointerCapture(pointerId);
          // 标签失焦或窗口失焦都终止拖动，松手不能再把会话送到另一个窗口。
          const finish = () => {
            window.removeEventListener("keydown", onEscape, true);
            window.removeEventListener("blur", abandon);
            drag.current = null;
          };
          const abandon = () => {
            suppressClick.current = true;
            finish();
            if (button.hasPointerCapture(pointerId))
              button.releasePointerCapture(pointerId);
          };
          const onEscape = (key: KeyboardEvent) => {
            if (key.key === "Escape") abandon();
          };
          window.addEventListener("blur", abandon);
          window.addEventListener("keydown", onEscape, true);
          drag.current = {
            finish,
            abandon,
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }}
        onPointerMove={(event) => {
          if (moved(event)) suppressClick.current = true;
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onPointerUp={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          const dragged = moved(event);
          drag.current.finish();
          if (!dragged || event.button !== 0) return;
          suppressClick.current = true;
          const { clientX: x, clientY: y } = event;
          if (
            (x < 0 ||
              y < 0 ||
              x >= window.innerWidth ||
              y >= window.innerHeight) &&
            action.canOpen(tab)
          )
            action.open(tab);
        }}
        onClickCapture={(event) => {
          // 捕获指针后浏览器可能仍向原标签发送 click，保留键盘激活。
          if (drag.current || (suppressClick.current && event.detail > 0)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem
          disabled={!enabled}
          onSelect={() => {
            if (menuValid.current && action.canOpen(tab)) action.open(tab);
          }}
        >
          {action.label}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function SessionTabs({
  windowAction,
  tabs,
  selected,
  panelId,
  commandScope,
  canDuplicate,
  labels,
  name,
  status,
  onSelect,
  onDuplicate,
  onClose,
  onEmptyFocus,
}: {
  windowAction?: WindowAction;
  tabs: readonly SessionTab[];
  selected?: string;
  panelId: string;
  commandScope?: string;
  canDuplicate?: boolean;
  labels: WorkbenchLabels;
  name: (tab: SessionTab) => string;
  status: (tab: SessionTab) => SessionTabStatus | undefined;
  onSelect: (id: string) => void;
  onDuplicate: () => string | undefined;
  onClose?: (id: string, neighbor?: string) => void;
  onEmptyFocus?: () => void;
}) {
  const names = new Map(
    distinctLabels(
      tabs.map((tab) => ({ value: tab.id, label: name(tab) })),
    ).map((item) => [item.value, item.label]),
  );
  const context = useContext(CommandsContext);
  const pendingFocus = useRef<{ id: string; palette: boolean } | null>(null);
  const tablist = useRef<HTMLDivElement | null>(null);
  // 从命令、工具或新建视图切换时，仅滚动标签栏，不抢走编辑器焦点。
  useLayoutEffect(() => {
    const list = tablist.current;
    const active = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !active || tabs.length < 2) return;
    const reveal = () => {
      if (list.scrollWidth <= list.clientWidth) return;
      const bounds = list.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.left < bounds.left)
        list.scrollLeft += Math.floor(tab.left - bounds.left);
      else if (tab.right > bounds.right)
        list.scrollLeft += Math.ceil(tab.right - bounds.right);
    };
    reveal();
    // 缩窗、收展侧栏或修改字号时，选中项可能不变，实际可见宽度会变。
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    observer.observe(active);
    return () => observer.disconnect();
  }, [selected, tabs]);

  useEffect(() => {
    if (pendingFocus.current === null) return;
    const { id, palette } = pendingFocus.current;
    const index = tabs.findIndex((tab) => tab.id === id);
    pendingFocus.current = null;
    if (index >= 0) {
      const target = document.getElementById(`${panelId}-tab-${index}`);
      if (palette && context?.paletteReturnFocus)
        context.paletteReturnFocus.current = target;
      else target?.focus();
    } else if (tablist.current) tablist.current.focus();
    else onEmptyFocus?.();
  }, [tabs, panelId, onEmptyFocus, context?.paletteReturnFocus]);
  function close(tabId: string) {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    const neighbor = (tabs[index + 1] ?? tabs[index - 1])?.id;
    pendingFocus.current = {
      id: neighbor ?? "",
      palette: !!context?.paletteOpen,
    };
    onClose?.(tabId, neighbor);
  }
  function duplicateFromCommand() {
    const id = onDuplicate();
    if (id) pendingFocus.current = { id, palette: !!context?.paletteOpen };
  }
  const register = context?.register;
  const canNavigate = tabs.length > 1;
  function navigate(offset: number) {
    const index = tabs.findIndex((tab) => tab.id === selected);
    if (index < 0) return;
    const next = (index + offset + tabs.length) % tabs.length;
    const target = document.getElementById(`${panelId}-tab-${next}`);
    if (!target) return;
    if (context?.paletteOpen && context.paletteReturnFocus)
      context.paletteReturnFocus.current = target;
    else target.focus();
    onSelect(tabs[next]!.id);
  }
  const duplicateEnabled = !!selected && canDuplicate !== false;
  const closeEnabled = !!selected && !!onClose;
  const actions = useRef({ duplicateFromCommand, close, navigate });
  useLayoutEffect(() => {
    actions.current = { duplicateFromCommand, close, navigate };
  });
  useLayoutEffect(() => {
    if (!register || !commandScope || !selected) return;
    const commands: AppCommand[] = [];
    if (canNavigate)
      commands.push(
        ...viewNavigationCommands((offset) => actions.current.navigate(offset)),
      );
    if (duplicateEnabled)
      commands.push({
        id: "workbench:duplicateView",
        group: "tools",
        labelKey: "commands.groupTools",
        label: labels.duplicateView,
        icon: Plus,
        run: () => actions.current.duplicateFromCommand(),
      });
    if (closeEnabled)
      commands.push({
        id: "workbench:closeView",
        group: "tools",
        labelKey: "commands.groupTools",
        label: labels.closeView,
        icon: X,
        run: () => actions.current.close(selected),
      });
    if (commands.length)
      return registerScopedCommands(
        register,
        commands.map((command) => ({
          ...command,
          selectionScope: commandScope,
        })),
      );
  }, [
    register,
    commandScope,
    selected,
    canNavigate,
    duplicateEnabled,
    closeEnabled,
    labels.duplicateView,
    labels.closeView,
  ]);
  if (!tabs.length) return null;
  return (
    <div className="workbench-toolbar workbench-tabs">
      <div
        ref={tablist}
        tabIndex={-1}
        role="tablist"
        aria-label={labels.sessions}
        className="workbench-tablist"
      >
        {tabs.map((tab, index) => {
          const label = names.get(tab.id);
          // 工位尾号与同名视图编号分别保留。只读录制的序号在中间，沿用完整标签。
          const suffix = label?.match(/ \(\d+\)$/u)?.[0];
          const connection = status(tab);
          const capture = tab.captureRef;
          const provenance = labels.captureProvenance;
          const identity = capture
            ? [
                provenance.storageHost + " " + capture.hostId,
                (capture.kind === "file"
                  ? provenance.fileId
                  : provenance.recordingId) +
                  " " +
                  capture.id,
                capture.revision
                  ? provenance.version(capture.revision)
                  : provenance.unpinned,
              ].join(" · ")
            : undefined;
          const rule = connection?.rules?.[0];
          const RuleIcon = rule?.icon;
          const openRule = connection?.openRule;
          const button = (
            <Button
              variant={tab.id === selected ? "secondary" : "outline"}
              size="sm"
              key={tab.id}
              role="tab"
              aria-selected={tab.id === selected}
              aria-label={
                capture
                  ? undefined
                  : tab.view?.pinned
                    ? `${labels.pinned} ${label}`
                    : label
              }
              aria-controls={panelId}
              aria-description={identity ?? connection?.label}
              title={
                capture
                  ? undefined
                  : connection && label
                    ? `${label} · ${connection.label}`
                    : label
              }
              tabIndex={tab.id === selected ? 0 : -1}
              id={`${panelId}-tab-${index}`}
              onClick={() => onSelect(tab.id)}
              onKeyDown={(event) => {
                if (
                  event.defaultPrevented ||
                  isImeKey(event.nativeEvent) ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return;
                if (event.key === "Delete" && onClose) {
                  event.preventDefault();
                  if (!event.repeat) close(tab.id);
                  return;
                }
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index - 1 + tabs.length) % tabs.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : undefined;
                if (next === undefined) return;
                event.preventDefault();
                onSelect(tabs[next]!.id);
                document.getElementById(`${panelId}-tab-${next}`)?.focus();
              }}
            >
              {tab.view && (
                <span
                  aria-hidden="true"
                  className="workbench-view-color"
                  style={{
                    backgroundColor:
                      tab.view.color.toUpperCase() === DEFAULT_CUSTOM_ACCENT
                        ? "var(--primary)"
                        : tab.view.color,
                  }}
                />
              )}
              {(tab.view?.icon || connection) && (
                <span className="workbench-tab-icon">
                  {tab.view?.icon && (
                    <WorkspaceViewIcon value={tab.view.icon} />
                  )}
                  {connection && (
                    <span
                      aria-hidden="true"
                      className="workbench-tab-status"
                      data-session-state={connection.state}
                    />
                  )}
                </span>
              )}
              {RuleIcon && (
                <RuleIcon
                  aria-hidden="true"
                  data-rule-status={rule.kind}
                  className="shrink-0 text-primary"
                />
              )}
              {commandScope &&
                label &&
                openRule &&
                connection.rules?.map((shortcut) => (
                  <RuleTabCommand
                    key={JSON.stringify([
                      commandScope,
                      tab.id,
                      shortcut.scope,
                      shortcut.kind,
                      shortcut.id,
                    ])}
                    name={label}
                    shortcut={shortcut}
                    onOpen={() => {
                      const trigger = document.getElementById(
                        `${panelId}-tab-${index}`,
                      );
                      const location = shortcut.resolve();
                      if (!trigger || !location) return;
                      onSelect(tab.id);
                      openRule(trigger, location);
                    }}
                  />
                ))}
              {tab.view?.pinned && <PinIcon aria-hidden="true" />}
              <span className="min-w-0 truncate">
                {capture || !label ? (
                  label
                ) : (
                  <CompactLabel
                    name={suffix ? label.slice(0, -suffix.length) : label}
                  />
                )}
              </span>
              {suffix && <span className="shrink-0">{suffix}</span>}
              {capture?.revision && (
                <span className="max-w-[8ch] shrink-0 truncate text-xs tabular-nums">
                  {` v${capture.revision}`}
                </span>
              )}
            </Button>
          );
          // 只读录制没有可移到其他窗口的实时会话。
          if (identity)
            return (
              <TooltipProvider key={tab.id}>
                <Tooltip>
                  <TooltipTrigger asChild>{button}</TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    sideOffset={6}
                    collisionPadding={8}
                    className="workbench-icon-tooltip"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {identity}
                    </span>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            );
          return windowAction ? (
            <WindowTab key={tab.id} tab={tab} action={windowAction}>
              {button}
            </WindowTab>
          ) : (
            button
          );
        })}
      </div>
      <WorkbenchIconButton
        label={labels.duplicateView}
        disabled={!duplicateEnabled}
        onKeyDown={guardActionEnter}
        onClick={() => onDuplicate()}
      >
        <Plus aria-hidden="true" />
      </WorkbenchIconButton>
      <WorkbenchIconButton
        label={labels.closeView}
        disabled={!closeEnabled}
        onKeyDown={guardActionEnter}
        onClick={() => selected && close(selected)}
      >
        <X aria-hidden="true" />
      </WorkbenchIconButton>
    </div>
  );
}
