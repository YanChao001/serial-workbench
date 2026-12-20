import type { KeyboardEvent } from "react";
import { isInitialShortcutPress } from "./shortcuts";

// 仅用于需要独立按键确认的操作。换行、按住发送与键盘导航各自处理。
export function guardActionEnter(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && !isInitialShortcutPress(event.nativeEvent))
    event.preventDefault();
}
