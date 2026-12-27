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
  focusTargetId: string;
  onInterrupt?: () => void;
  ref?: RefObject<HTMLButtonElement | null>;
}) {
  const interrupt = useRef(onInterrupt);
  interrupt.current = onInterrupt;
  const bind = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      if (ref) ref.current = button;
      return () => {
        if (ref) ref.current = null;
        if (button.matches(":active")) interrupt.current?.();
        if (button.ownerDocument.activeElement === button)
          button.ownerDocument.getElementById(focusTargetId)?.focus();
      };
    },
    [focusTargetId, ref],
  );
  return <Button type="button" {...props} key={scope} ref={bind} />;
}
