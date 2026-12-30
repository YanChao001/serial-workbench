import {
  useCallback,
  useRef,
  type ComponentProps,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";

// 目标或权限发生变化时换掉原生按钮，让先前的按压不能在恢复可用后触发 click。
export function GuardedActionButton({
  scope,
  focusTargetId,
  onInterrupt,
  ref,
  ...props
}: Omit<ComponentProps<typeof Button>, "ref" | "asChild"> & {
  scope: string;
  // 省略时，焦点跟随同一位置的替换按钮（例如开始与停止采样）。
  focusTargetId?: string;
  onInterrupt?: () => void;
  ref?: RefObject<HTMLButtonElement | null>;
}) {
  const restoreFocus = useRef(false);
  const interrupt = useRef(onInterrupt);
  interrupt.current = onInterrupt;
  const bind = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      if (ref) ref.current = button;
      if (restoreFocus.current) {
        restoreFocus.current = false;
        if (button.ownerDocument.activeElement === button.ownerDocument.body)
          button.focus({ preventScroll: true });
      }
      // 按住鼠标时用 Tab 去编辑，浏览器会提前清掉 :active。跟踪到释放，只用于中断提示。
      const view = button.ownerDocument.defaultView;
      let held: AbortController | undefined;
      const release = () => {
        held?.abort();
        held = undefined;
      };
      const press = (event: PointerEvent) => {
        if (!view || button.disabled || event.button !== 0 || !event.isPrimary)
          return;
        release();
        held = new AbortController();
        const options = { capture: true, signal: held.signal };
        view.addEventListener("pointerup", release, options);
        view.addEventListener("pointercancel", release, options);
        view.addEventListener("blur", release, { signal: held.signal });
      };
      button.addEventListener("pointerdown", press);
      return () => {
        button.removeEventListener("pointerdown", press);
        // 组字期间按钮仍命中指针以保留输入焦点，不能把禁用时的按下报成目标变化。
        const wasActive =
          !!held || (!button.disabled && button.matches(":active"));
        release();
        if (ref) ref.current = null;
        if (wasActive) interrupt.current?.();
        if (button.ownerDocument.activeElement !== button) return;
        if (focusTargetId === undefined) restoreFocus.current = true;
        else button.ownerDocument.getElementById(focusTargetId)?.focus();
      };
    },
    [focusTargetId, ref],
  );
  return <Button type="button" {...props} key={scope} ref={bind} />;
}
