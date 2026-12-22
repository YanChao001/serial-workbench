import { ariaShortcut } from "./shortcuts";
import { commandAvailable, type AppCommand } from "./types";

export type WorkbenchPane = "send" | "receive" | "device";

// 终端保留 Ctrl+F 直发。搜索默认用带 Shift 的组合键。
export function byteSearchCommand(open?: () => void): AppCommand {
  return {
    id: "search-bytes",
    labelKey: "workbench.search",
    group: "tools",
    viewShortcut: true,
    rebindable: true,
    shortcuts: [
      { key: "f", primary: true, shift: true, allowInEditable: true },
    ],
    available: () => !!open,
    run: () => open?.(),
  };
}

export function paneShortcut(
  commands: readonly AppCommand[] | undefined,
  pane: WorkbenchPane,
) {
  const command = commands?.find(({ id }) => id === "focus-" + pane);
  const shortcut = command?.shortcuts?.[0];
  return command && shortcut && commandAvailable(command)
    ? ariaShortcut(shortcut)
    : undefined;
}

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
