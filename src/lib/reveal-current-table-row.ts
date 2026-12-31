/** 在固定表头下显示当前行，保留指标列的横向位置和外层对话框的滚动。 */
export function revealCurrentTableRow(pane: HTMLElement | null) {
  if (!pane) return;
  const row = pane.querySelector("tr[aria-current=true]");
  if (!row) return;
  const reveal = () => {
    if (!pane.clientHeight) return;
    const start = pane.getBoundingClientRect().top + pane.clientTop;
    const top =
      pane.querySelector("thead")?.getBoundingClientRect().bottom ?? start;
    const rect = row.getBoundingClientRect();
    if (rect.top < top || rect.bottom > start + pane.clientHeight)
      pane.scrollTop += rect.top - top;
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(pane);
  return () => observer.disconnect();
}
