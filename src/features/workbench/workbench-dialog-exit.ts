import { createContext, useContext, useLayoutEffect } from "react";

// 在未保存工作确认出现前停止待提交的检查。取消关闭不会重新触发旧操作。
export const WorkbenchBeforeLeave = createContext<Set<() => void> | null>(null);

export function useBeforeWorkbenchLeave(stop: () => void) {
  const listeners = useContext(WorkbenchBeforeLeave);
  useLayoutEffect(() => {
    if (!listeners) return;
    listeners.add(stop);
    return () => {
      listeners.delete(stop);
    };
  }, [listeners, stop]);
}

export const dismissWorkbenchPopup = "workbench:dismiss-popup";

export const WorkbenchDialogExit = createContext<
  (() => Promise<boolean>) | null
>(null);
