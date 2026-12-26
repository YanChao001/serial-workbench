import type { LucideIcon } from "lucide-react";
import type { MessageKey as DictKey } from "@/i18n/zh-CN";
import type { Shortcut } from "./shortcuts";

export type CommandGroup =
  | "navigation"
  | "settings"
  | "appearance"
  | "window"
  | "help"
  | "tools"
  | "plugins";

export type AppCommand = {
  id: string;
  labelKey: DictKey;
  /** 动态命令的纯文本标题；固定命令继续使用词典键。 */
  label?: string;
  description?: string;
  /** 快速操作选中时的目标身份，独立于固定命令 ID 和快捷键绑定。 */
  selectionScope?: string;
  group: CommandGroup;
  icon?: LucideIcon;
  keywords?: readonly string[];
  keywordKeys?: readonly DictKey[];
  shortcuts?: readonly Shortcut[];
  rebindable?: boolean;
  viewShortcut?: boolean;
  defaultShortcut?: Shortcut;
  /** 保留供速查修复的旧键位，不参与命令分派或菜单提示。 */
  inactiveShortcut?: { binding: Shortcut; owner: DictKey };
  unavailableReason?: string;
  available?: () => boolean;
  run: () => void | Promise<unknown>;
};

export function shortcutAvailable(command: AppCommand): boolean {
  return !!command.viewShortcut || commandAvailable(command);
}

export function commandAvailable(command: AppCommand): boolean {
  return !command.unavailableReason && (command.available?.() ?? true);
}
