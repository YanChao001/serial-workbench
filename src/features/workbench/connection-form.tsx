import { useRef, type ReactNode } from "react";
import { isImeKey } from "@/commands/shortcuts";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";

type Props = {
  children: ReactNode;
  className: string;
  busy: boolean;
  onSubmit: (form: HTMLFormElement) => void;
};

function keepOpen(event: Event) {
  event.preventDefault();
}

// 提交按钮用 aria-disabled 保留焦点。等待时拦住所有提交，失败后松开回车才能重试。
export function ConnectionForm({ children, className, busy, onSubmit }: Props) {
  const composing = useRef<EventTarget | null>(null);
  function finish({ target }: { target: EventTarget }) {
    target.removeEventListener(dismissWorkbenchPopup, keepOpen);
    if (composing.current === target) composing.current = null;
  }
  return (
    <form
      className={className}
      aria-busy={busy}
      onCompositionStart={({ target }) => {
        // 弹窗在捕获阶段处理 Esc，组字期间让当前输入框先消费退出请求。
        composing.current = target;
        target.addEventListener(dismissWorkbenchPopup, keepOpen);
      }}
      onCompositionEnd={finish}
      onBlur={finish}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          (event.repeat ||
            isImeKey(event.nativeEvent) ||
            composing.current === event.target) &&
          !(event.target instanceof HTMLTextAreaElement)
        )
          event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit(event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
