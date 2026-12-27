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
