// 有些 WebView 只更新 devicePixelRatio，没有 resize 或分辨率媒体查询事件。
// 同一窗口的所有可见预览共用一次检查，最后一处卸载后停止。
const listeners = new Set<() => void>();
let timer: number | undefined;
let scale: number;

function check() {
  if (document.hidden) return;
  const next = window.devicePixelRatio;
  if (scale === next) return;
  scale = next;
  for (const listener of listeners) listener();
}

function refresh() {
  window.clearInterval(timer);
  if (document.hidden) return;
  check();
  timer = window.setInterval(check, 1000);
}

export function watchDisplayScale(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    scale = window.devicePixelRatio;
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("resize", check);
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.clearInterval(timer);
      window.removeEventListener("resize", check);
      document.removeEventListener("visibilitychange", refresh);
    }
  };
}
