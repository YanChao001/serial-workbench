import { useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { registerScopedCommands } from "@/commands/register-scoped";
import {
  paneFocusCommands,
  type WorkbenchPane,
} from "@/commands/view-navigation";
import { announceAccessibility } from "@/lib/tauri";
import { CommandsContext } from "@/providers/commands-context";
import type { PanelLayout } from "./workspace-model";

export function deviceSelector(root: HTMLElement | null) {
  return root?.querySelector<HTMLButtonElement>(
    ".workbench-device-select:not(:disabled)",
  );
}

function focusTarget(root: HTMLElement | null, pane: WorkbenchPane) {
  if (pane === "device") return deviceSelector(root);
  if (pane === "send")
    return root?.querySelector<HTMLTextAreaElement>(
      '.workbench-panels [data-panel-id="send"] textarea.workbench-draft',
    );
  // ANSI 的输入框可以直发设备，只聚焦外层接收区。
  const receive = root?.querySelector<HTMLElement>(
    '.workbench-editor [data-panel-id="terminal"]',
  );
  return (
    receive?.querySelector<HTMLElement>('[role="log"]:not([hidden])') ?? receive
  );
}

function focusPane(target: HTMLElement) {
  const doc = target.ownerDocument;
  if (doc.activeElement === target) return;
  target.focus();
  // WebKitGTK 有时只朗读 F6。按命令定位成功后确认发送格式，保留草稿和选区。
  const message = target.dataset.focusAnnouncement;
  if (message && doc.activeElement === target && doc.hasFocus())
    void announceAccessibility(message).catch(() => {});
}

export function PaneFocus({
  root,
  deviceEnabled,
  dock,
  collapsed,
  onChange,
}: PanelLayout & {
  root: RefObject<HTMLElement | null>;
  deviceEnabled: boolean;
  onChange?: (layout: PanelLayout) => void;
}) {
  const context = useContext(CommandsContext);
  const register = context?.register;
  const pending = useRef<HTMLElement | null>(null);

  function focus(pane: WorkbenchPane) {
    const target = focusTarget(root.current, pane);
    if (!target) return;
    if (context?.paletteOpen && context.paletteReturnFocus)
      context.paletteReturnFocus.current = target;
    else if (collapsed === pane) pending.current = target;
    else focusPane(target);
    if (collapsed === pane) onChange?.({ dock, collapsed: "none" });
  }

  const action = useRef(focus);
  useLayoutEffect(() => {
    action.current = focus;
    if (collapsed === "none" && pending.current) {
      const target = pending.current;
      pending.current = null;
      focusPane(target);
    }
  });
  useLayoutEffect(() => {
    if (register)
      return registerScopedCommands(
        register,
        paneFocusCommands((pane) => action.current(pane), deviceEnabled),
      );
  }, [register, deviceEnabled]);
  return null;
}
