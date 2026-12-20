import { useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { registerScopedCommands } from "@/commands/register-scoped";
import {
  paneFocusCommands,
  type WorkbenchPane,
} from "@/commands/view-navigation";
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
    else target.focus({ preventScroll: true });
    if (collapsed === pane) onChange?.({ dock, collapsed: "none" });
  }

  const action = useRef(focus);
  useLayoutEffect(() => {
    action.current = focus;
    if (collapsed === "none" && pending.current) {
      const target = pending.current;
      pending.current = null;
      target.focus({ preventScroll: true });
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
