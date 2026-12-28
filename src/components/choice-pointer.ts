import type { HTMLAttributes, PointerEvent } from "react";

// 按住触发按钮拖到菜单仍可选择。在某一行按下时，滚轮、窗口缩放或
// 列表刷新可能把另一项移到指针下，不能让松手替那一项合成点击。
const presses = new WeakMap<
  HTMLElement,
  { id: number; item: Element | null }
>();

function choice(event: PointerEvent) {
  return event.target instanceof Element
    ? event.target.closest('[role^="menuitem"],[role="option"]')
    : null;
}

export function choicePointerHandlers(props: HTMLAttributes<HTMLDivElement>) {
  return {
    onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.button === 0 && event.isPrimary)
        presses.set(event.currentTarget, {
          id: event.pointerId,
          item: choice(event),
        });
      props.onPointerDownCapture?.(event);
    },
    onPointerUpCapture(event: PointerEvent<HTMLDivElement>) {
      const start = presses.get(event.currentTarget);
      if (start?.id === event.pointerId) {
        presses.delete(event.currentTarget);
        if (start.item !== choice(event)) event.preventDefault();
      }
      props.onPointerUpCapture?.(event);
    },
    onPointerCancelCapture(event: PointerEvent<HTMLDivElement>) {
      if (presses.get(event.currentTarget)?.id === event.pointerId)
        presses.delete(event.currentTarget);
      props.onPointerCancelCapture?.(event);
    },
  };
}
