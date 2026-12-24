import type { KeyboardEvent } from "react";
import { isInitialShortcutPress } from "./shortcuts";

// 仅用于需要独立按键确认的操作。换行、按住发送与键盘导航各自处理。
export function guardActionEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && !isInitialShortcutPress(event.nativeEvent))
    event.preventDefault();
}

// 弹窗/菜单移焦后，长按的后续事件可能落在新按钮上。只拦截操作控件，保留输入和方向键。
export function guardControlActivation(event: KeyboardEvent<HTMLElement>) {
  if (
    (event.key === "Enter" || event.key === " ") &&
    !isInitialShortcutPress(event.nativeEvent) &&
    event.target instanceof Element &&
    event.target.closest('button,[role^="menuitem"],[role="option"]')
  ) {
    event.preventDefault();
    event.stopPropagation();
  }
}

export function searchEnterStep(event: KeyboardEvent<HTMLInputElement>) {
  const key = event.nativeEvent;
  if (event.key !== "Enter" || key.isComposing || key.keyCode === 229) return;
  // 未标记的组字回车也可能触发浏览器默认提交。仅让明确的选词事件交给输入法。
  event.preventDefault();
  if (
    !isInitialShortcutPress(key) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  return event.shiftKey ? -1 : 1;
}
