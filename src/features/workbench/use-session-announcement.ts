import { useSyncExternalStore } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("focus", notify);
  window.addEventListener("blur", notify);
  document.addEventListener("visibilitychange", notify);
  return () => {
    window.removeEventListener("focus", notify);
    window.removeEventListener("blur", notify);
    document.removeEventListener("visibilitychange", notify);
  };
}

function foreground() {
  return document.visibilityState !== "hidden" && document.hasFocus();
}

// 同一会话可在多个窗口查看。后台仍更新可读文本，仅前台请求主动播报。
export function useSessionAnnouncement() {
  return useSyncExternalStore(subscribe, foreground, () => false)
    ? "polite"
    : "off";
}
