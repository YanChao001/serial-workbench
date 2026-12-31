import type { KeyboardEvent } from "react";
import { isInitialShortcutPress } from "./shortcuts";

// 搜索框和结果按钮构成一个循环。只在输入框接管回车，按钮仍使用原生激活。
export function navigateSearchResults(
  event: KeyboardEvent<HTMLInputElement | HTMLUListElement>,
  search: HTMLInputElement | null,
  list: HTMLUListElement | null,
  enter: "first" | "only" | "none",
  layout: "list" | "grid" = "list",
) {
  const horizontal =
    layout === "grid" &&
    event.target !== search &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight");
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (!horizontal && !["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) ||
    !isInitialShortcutPress(event.nativeEvent) ||
    !search ||
    !list ||
    search.ownerDocument.activeElement !== event.target
  )
    return;
  const atSearch = event.target === search;
  if (event.key === "Enter" && (!atSearch || enter === "none")) return;
  const buttons = Array.from(
    list.querySelectorAll<HTMLButtonElement>("button:enabled"),
  );
  if (!buttons.length) return;
  if (event.key === "Enter") {
    if (enter === "only" && buttons.length !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    buttons[0]?.click();
    return;
  }
  const step = event.key === "ArrowDown" ? 1 : -1;
  const index = atSearch
    ? step === 1
      ? -1
      : buttons.length
    : buttons.findIndex((button) => button === event.target);
  if (!atSearch && index < 0) return;
  event.preventDefault();
  event.stopPropagation();
  if (horizontal) {
    buttons[index + (event.key === "ArrowRight" ? 1 : -1)]?.focus();
    return;
  }
  if (atSearch || layout === "list") {
    (buttons[index + step] ?? search).focus();
    return;
  }

  // 侧栏、窗口和字号都可能改变实际列数。下一行较短时落到最后一项。
  const top = buttons[0]!.getBoundingClientRect().top;
  const nextRow = buttons.findIndex(
    (button) => button.getBoundingClientRect().top > top,
  );
  const columns = nextRow < 0 ? buttons.length : nextRow;
  const rowStart = index - (index % columns);
  const nextStart = rowStart + step * columns;
  if (nextStart < 0 || nextStart >= buttons.length) search.focus();
  else buttons[Math.min(index + step * columns, buttons.length - 1)]?.focus();
}
