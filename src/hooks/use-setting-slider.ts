import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
} from "react";
import { isImeKey, isInitialShortcutPress } from "@/commands/shortcuts";
import type { Slider } from "@/components/ui/slider";

// 拖动只预览，松手提交。键盘逐次生效。取消后即使滑块仍捕获指针，也忽略后续移动。
export function useSettingSlider({
  value,
  preview,
  commit,
  scope,
  disabled = false,
}: {
  value: number;
  preview?: (next: number | undefined) => void;
  commit: (next: number) => void;
  scope: unknown;
  disabled?: boolean;
}) {
  const drag = useRef<{ id: number; value: number } | null>(null);
  const cancel = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    preview?.(undefined);
  }, [preview]);
  useLayoutEffect(() => {
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [cancel, value, scope, disabled]);
  function cancelPointer({ pointerId }: { pointerId: number }) {
    if (drag.current?.id === pointerId) cancel();
  }
  return {
    disabled,
    onPointerDown(event) {
      if (disabled || event.button !== 0 || !event.isPrimary || drag.current) {
        event.preventDefault();
        return;
      }
      drag.current = { id: event.pointerId, value };
    },
    onPointerMove(event) {
      if (drag.current?.id !== event.pointerId) event.preventDefault();
    },
    onPointerUp(event) {
      const active = drag.current;
      if (active?.id !== event.pointerId) return;
      cancel();
      if (!disabled && active.value !== value) commit(active.value);
    },
    onPointerCancel: cancelPointer,
    onLostPointerCapture: cancelPointer,
    onBlur: cancel,
    onKeyDown(event) {
      if (isImeKey(event.nativeEvent)) {
        event.preventDefault();
        return;
      }
      if (!drag.current || event.key === "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape" && isInitialShortcutPress(event.nativeEvent))
        cancel();
    },
    onValueChange([next]) {
      if (disabled || next === undefined) return;
      if (drag.current) {
        drag.current.value = next;
        preview?.(next);
      } else if (next !== value) commit(next);
    },
  } satisfies ComponentProps<typeof Slider>;
}
