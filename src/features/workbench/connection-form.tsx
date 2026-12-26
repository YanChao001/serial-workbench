import { useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DialogCancel } from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import { guardControlActivation } from "@/commands/guard-action-enter";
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
      onKeyDownCapture={guardControlActivation}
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

// 仅当预览或只读字段区需要滚动时加入 Tab 顺序。
export function trackOverflowTabStop(element: HTMLElement | null) {
  if (!element) return;
  const measure = () => {
    if (element.scrollHeight > element.clientHeight) element.tabIndex = 0;
    else element.removeAttribute("tabindex");
  };
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  if (element.firstElementChild) observer.observe(element.firstElementChild);
  return () => {
    observer.disconnect();
    element.removeAttribute("tabindex");
  };
}

export function ConnectionActions({
  endpoint,
  opening,
  button,
  reviewHint,
  error,
  secondary,
  disabled = false,
}: {
  endpoint?: string;
  opening: boolean;
  button: string;
  reviewHint?: string;
  error?: string;
  secondary?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const { t } = useI18n();
  return (
    <div className="grid min-w-0 gap-2">
      {!opening && error ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="workbench-tool-footer">
        {endpoint && (
          <code
            ref={trackOverflowTabStop}
            id={id + "-target"}
            className="min-w-0 flex-1 max-h-[calc(3lh+0.2em)] overflow-auto text-xs wrap-anywhere"
            dir="ltr"
          >
            <span className="block">{endpoint}</span>
          </code>
        )}
        {secondary ?? (
          <DialogCancel disabled={opening}>{t("common.cancel")}</DialogCancel>
        )}
        <Button
          type="submit"
          disabled={disabled}
          aria-disabled={opening || disabled}
          aria-describedby={
            [endpoint && id + "-target", reviewHint]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          {button}
        </Button>
      </div>
    </div>
  );
}
