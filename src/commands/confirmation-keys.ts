import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { guardActionEnter } from "./guard-action-enter";
import { isInitialShortcutPress } from "./shortcuts";

// 菜单或前一层弹窗的捕获监听可能在焦点移交后才卸载。
// 由当前获得焦点的确认框处理 Escape，避免旧监听吞键或重复取消。
export function confirmationKeys(busy: boolean, cancel: () => void) {
  return {
    onEscapeKeyDown(event: KeyboardEvent) {
      event.preventDefault();
    },
    onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
      guardActionEnter(event);
      if (
        event.key !== "Escape" ||
        !(event.target instanceof Node) ||
        !event.currentTarget.contains(event.target)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy && isInitialShortcutPress(event.nativeEvent)) cancel();
    },
  };
}
