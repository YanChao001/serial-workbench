import { useLayoutEffect, useRef } from "react";

export function useFileActionFocus(fileBusy: boolean) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (fileBusy || !triggerRef.current) return;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    const active = document.activeElement;
    // 文件操作期间按钮可能失焦。用户已移至其他控件时保留其选择。
    if (
      active === trigger ||
      active === document.body ||
      active?.getAttribute("role") === "dialog"
    ) {
      (alertRef.current ?? trigger).focus();
    }
  });
  return { triggerRef, alertRef };
}
