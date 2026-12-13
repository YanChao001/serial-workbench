import { useLayoutEffect, useRef } from "react";

/** 发送区按本窗口的实际布局恢复草稿高度，并为右下通知留出空间。 */
export function useComposerLayout() {
  const composer = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = composer.current;
    if (!element) return;
    const frame = element.querySelector(".workbench-draft-frame");
    const style = document.documentElement.style;
    const property = "--workbench-toast-bottom";
    const previous = style.getPropertyValue(property);
    let current = "";
    let pending = 0;
    const measure = () => {
      const bounds = element.getBoundingClientRect();
      const inset =
        Number.parseFloat(getComputedStyle(element).paddingInlineStart) || 8;
      // 保存的是面板总高，工具换行、映射提示和校验消息均占用面板空间。
      if (frame) {
        const overhead = bounds.height - frame.getBoundingClientRect().height;
        const value = `${overhead}px`;
        if (
          element.style.getPropertyValue("--workbench-panel-overhead") !== value
        )
          element.style.setProperty("--workbench-panel-overhead", value);
      }
      const next = `${Math.max(16, Math.ceil(window.innerHeight - bounds.top + inset))}px`;
      if (next !== current) {
        current = next;
        style.setProperty(property, next);
      }
    };
    measure();
    // 在观察回调外更新高度，避免同一帧反复触发布局观察。
    const schedule = () => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        measure();
      });
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (pending) cancelAnimationFrame(pending);
      element.style.removeProperty("--workbench-panel-overhead");
      if (style.getPropertyValue(property) === current) {
        if (previous) style.setProperty(property, previous);
        else style.removeProperty(property);
      }
    };
  }, []);
  return composer;
}
