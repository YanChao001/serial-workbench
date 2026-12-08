import { useRef, type MouseEvent } from "react";

export function useSelectionActivation<T>(read: () => T | undefined) {
  const pointerSelection = useRef<T | undefined>(undefined);

  return {
    triggerProps: {
      onPointerDownCapture() {
        pointerSelection.current = read();
      },
      onPointerCancel() {
        pointerSelection.current = undefined;
      },
      onClickCapture(event: MouseEvent<HTMLButtonElement>) {
        // 键盘和辅助技术激活没有本次指针选区。
        if (event.detail === 0) pointerSelection.current = undefined;
      },
    },
    consume() {
      const fallback = pointerSelection.current;
      pointerSelection.current = undefined;
      return read() ?? fallback;
    },
  };
}
