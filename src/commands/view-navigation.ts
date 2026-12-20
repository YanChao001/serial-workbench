import type { AppCommand } from "./types";

export type WorkbenchPane = "send" | "receive" | "device";

export function paneFocusCommands(
  focus?: (pane: WorkbenchPane) => void,
  deviceEnabled = false,
): AppCommand[] {
  return (
    [
      ["focus-device", "workbench.focusDevice", "device"],
      ["focus-send", "workbench.focusSend", "send"],
      ["focus-receive", "workbench.focusReceive", "receive"],
    ] as const
  ).map(([id, labelKey, pane]) => ({
    id,
    labelKey,
    group: "tools",
    viewShortcut: true,
    rebindable: true,
    shortcuts: [
      {
        key: pane === "device" ? "F4" : "F6",
        shift: pane === "receive",
        allowInEditable: true,
      },
    ],
    available: () => !!focus && (pane !== "device" || deviceEnabled),
    run: () => focus?.(pane),
  }));
}

// 单视图和设置页也保留改键与冲突检查，只有工作区注册后才能切换。
export function viewNavigationCommands(
  navigate?: (offset: number) => void,
): AppCommand[] {
  return (
    [
      ["previous-view", "workbench.previousView", -1],
      ["next-view", "workbench.nextView", 1],
    ] as const
  ).map(([id, labelKey, offset]) => ({
    id,
    labelKey,
    group: "tools",
    viewShortcut: true,
    rebindable: true,
    shortcuts: [{ key: "F8", shift: offset < 0, allowInTerminal: true }],
    available: () => !!navigate,
    run: () => navigate?.(offset),
  }));
}
