import { useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { registerScopedCommands } from "@/commands/register-scoped";
import {
  paneFocusCommands,
  type WorkbenchPane,
} from "@/commands/view-navigation";
import { CommandsContext } from "@/providers/commands-context";
import type { PanelLayout } from "./workspace-model";

export function PaneFocus({
  root,
  dock,
  collapsed,
  onChange,
}: PanelLayout & {
  root: RefObject<HTMLElement | null>;
  onChange?: (layout: PanelLayout) => void;
}) {
  const context = useContext(CommandsContext);
  const register = context?.register;
  const pending = useRef<HTMLElement | null>(null);

  function focus(pane: WorkbenchPane) {
    // ANSI 的输入框可以直发设备，只聚焦外层接收区。
    const target =
      root.current?.querySelector<HTMLElement>(
        pane === "send"
          ? '.workbench-panels [data-panel-id="send"] textarea.workbench-draft'
          : '.workbench-editor [data-panel-id="terminal"] [role="log"]:not([hidden])',
      ) ??
      (pane === "receive"
        ? root.current?.querySelector<HTMLElement>(
            '.workbench-editor [data-panel-id="terminal"]',
          )
        : null);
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
        paneFocusCommands((pane) => action.current(pane)),
      );
  }, [register]);
  return null;
}
