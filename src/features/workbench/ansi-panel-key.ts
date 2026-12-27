import type { KeyboardEvent } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";

export function handleAnsiPanelKey(
  event: KeyboardEvent<HTMLDetailsElement>,
  onClose?: () => void,
) {
  const panel = event.currentTarget;
  if (
    event.defaultPrevented ||
    !(event.target instanceof Node) ||
    !panel.contains(event.target)
  )
    return;
  // 保留独立输入框的组字，表单内的回车也可能隐式提交。
  if (!(event.target instanceof HTMLInputElement) || event.target.form)
    guardActionEnter(event);
  if (
    event.key !== "Escape" ||
    !panel.open ||
    !isInitialShortcutPress(event.nativeEvent)
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  onClose?.();
  panel.open = false;
  panel.querySelector("summary")?.focus();
}
