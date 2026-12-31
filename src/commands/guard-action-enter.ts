import type { KeyboardEvent, RefObject } from "react";
import { isInitialShortcutPress } from "./shortcuts";

// 失焦或窗口尺寸变化会使原落点失效。独立 Esc 只取消拖动，先于退出全屏等命令。
export function listenForDragCancellation(
  drag: RefObject<unknown>,
  cancel: () => void,
) {
  function escape(event: globalThis.KeyboardEvent) {
    if (
      !drag.current ||
      event.key !== "Escape" ||
      !isInitialShortcutPress(event)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }
  window.addEventListener("keydown", escape, true);
  window.addEventListener("blur", cancel);
  window.addEventListener("resize", cancel);
  return () => {
    window.removeEventListener("keydown", escape, true);
    window.removeEventListener("blur", cancel);
    window.removeEventListener("resize", cancel);
  };
}

// 指针仍在决定落点时，不让键盘同时触发同一控件。空格可能在松键时才合成点击。
export function guardDragKey(
  event: KeyboardEvent<HTMLElement>,
  handleKey = false,
) {
  if (!handleKey && event.key !== "Enter" && event.key !== " ") return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

// 仅用于需要独立按键确认的操作。换行、按住发送与键盘导航各自处理。
export function guardActionEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && !isInitialShortcutPress(event.nativeEvent))
    event.preventDefault();
}

// 只处理折叠标题自身的回车，保留内容区输入和嵌套控件各自的按键行为。
export function guardSummaryEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.target instanceof HTMLElement && event.target.matches("summary"))
    guardActionEnter(event);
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

// 保留原生选词。没有组字标记的 Enter 仍可能触发浏览器换行或表单提交。
export function preventEditorEnter(event: KeyboardEvent<HTMLElement>) {
  const key = event.nativeEvent;
  if (event.key !== "Enter" || key.isComposing || key.keyCode === 229)
    return false;
  event.preventDefault();
  return true;
}

export function searchEnterStep(event: KeyboardEvent<HTMLInputElement>) {
  if (!preventEditorEnter(event)) return;
  const key = event.nativeEvent;
  if (
    !isInitialShortcutPress(key) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return;
  return event.shiftKey ? -1 : 1;
}
