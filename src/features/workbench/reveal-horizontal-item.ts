// 只滚动所属区域。缩窗、收展侧栏或修改字号时，选中项不变也可能离开视区。
export function revealHorizontalItem(
  pane: HTMLElement,
  item: HTMLElement,
  pinned?: HTMLElement,
) {
  const reveal = () => {
    if (pane.scrollWidth <= pane.clientWidth) return;
    const start = pane.getBoundingClientRect().left + pane.clientLeft;
    const left = pinned?.getBoundingClientRect().right ?? start;
    const right = start + pane.clientWidth;
    const rect = item.getBoundingClientRect();
    if (rect.left >= left && rect.right <= right) return;
    // 表格尽量让指标贴着固定时间列，避免把上一列的半截标题留在两者之间。
    if (pinned || rect.left < left)
      pane.scrollLeft += Math.floor(rect.left - left);
    else pane.scrollLeft += Math.ceil(rect.right - right);
  };
  // 表格换行时行头加粗会改变列宽，不能因此覆盖用户手动横滚的位置。
  let width = pane.clientWidth;
  reveal();
  const observer = new ResizeObserver(() => {
    if (pinned && pane.clientWidth === width) return;
    width = pane.clientWidth;
    reveal();
  });
  observer.observe(pane);
  if (!pinned) observer.observe(item);
  return () => observer.disconnect();
}
