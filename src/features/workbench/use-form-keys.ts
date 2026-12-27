import { useRef, type ComponentProps } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isImeKey } from "@/commands/shortcuts";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";

function keepOpen(event: Event) {
  event.preventDefault();
}

// 按钮激活和单行输入框的隐式提交都需要独立按键。多行输入保留换行。
export function useFormKeys() {
  const composing = useRef<EventTarget | null>(null);
  function finish({ target }: { target: EventTarget }) {
    target.removeEventListener(dismissWorkbenchPopup, keepOpen);
    if (composing.current === target) composing.current = null;
  }
  return {
    onKeyDownCapture: guardControlActivation,
    onCompositionStart({ target }) {
      // 弹窗在捕获阶段处理 Esc，组字期间让当前输入框先消费退出请求。
      composing.current = target;
      target.addEventListener(dismissWorkbenchPopup, keepOpen);
    },
    onCompositionEnd: finish,
    onBlur: finish,
    onKeyDown(event) {
      if (
        event.key === "Enter" &&
        (event.repeat ||
          isImeKey(event.nativeEvent) ||
          composing.current === event.target) &&
        !(event.target instanceof HTMLTextAreaElement)
      )
        event.preventDefault();
    },
  } satisfies ComponentProps<"form">;
}
