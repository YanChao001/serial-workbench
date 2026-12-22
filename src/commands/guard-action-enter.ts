import type { KeyboardEvent } from "react";
import { isInitialShortcutPress } from "./shortcuts";

// 仅用于需要独立按键确认的操作。换行、按住发送与键盘导航各自处理。
export function guardActionEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && !isInitialShortcutPress(event.nativeEvent))
    event.preventDefault();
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
