import { useSyncExternalStore } from "react";
import { openOtherWindow, recoverMainWindow } from "@/lib/tauri";

// 同一 WebView 内，设置、标题栏和命令共享在途请求。切换页面不释放原生调用。
export type WindowAction = "open-window" | "recover-main-window";
const pending = new Set<WindowAction>();
const listeners = new Set<() => void>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function useWindowActionPending(id: WindowAction) {
  return useSyncExternalStore(subscribe, () => pending.has(id));
}

export async function requestWindowAction(id: WindowAction) {
  if (pending.has(id)) return;
  pending.add(id);
  try {
    for (const notify of listeners) notify();
    if (id === "open-window") await openOtherWindow();
    else await recoverMainWindow();
  } finally {
    pending.delete(id);
    for (const notify of listeners) notify();
  }
}
