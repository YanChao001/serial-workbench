import { createContext } from "react";
import { commandClaimsKey } from "@/commands/shortcuts";
import type { AppCommand } from "@/commands/types";
import type { ShortcutBinding } from "@/lib/generated/bindings";
import type { useGlobalSendShortcut } from "./use-global-send-shortcut";

export type CommandsContextValue = {
  commands: AppCommand[];
  execute: (id: string) => Promise<boolean>;
  register: (commands: readonly AppCommand[]) => () => void;
  paletteOpen: boolean;
  paletteReturnFocus?: { current: HTMLElement | null };
  shortcutHelp: boolean;
  changeShortcut?: (id: string, binding?: ShortcutBinding) => void;
  globalSend?: ReturnType<typeof useGlobalSendShortcut>;
  setPaletteOpen: (open: boolean) => void;
  aboutOpen: boolean;
  setAboutOpen: (open: boolean) => void;
  fullscreen: boolean;
};

// 发送控件需要在阻止原生点击或换行之前，按与文档监听器相同的规则分派组合键。
export function dispatchCommandShortcut(
  event: KeyboardEvent,
  context: Pick<CommandsContextValue, "commands" | "execute"> | null,
) {
  if (!context || event.defaultPrevented) return;
  const [first, second] = context.commands.filter((item) =>
    commandClaimsKey(event, item),
  );
  if (!first) return;
  event.preventDefault();
  if (!second && !event.repeat) void context.execute(first.id);
}

export const CommandsContext = createContext<CommandsContextValue | null>(null);
export const ActivityNavigationContext = createContext<
  ((pageId: string, history?: "push" | "replace") => void) | undefined
>(undefined);
