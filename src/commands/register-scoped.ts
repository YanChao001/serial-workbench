import { commandAvailable, type AppCommand } from "./types";
import type { CommandsContextValue } from "@/providers/commands-context";
// 目录刷新前，面板可能仍持有旧回调。先撤销其执行资格，再通知注册表移除。
export function registerScopedCommands(
  register: CommandsContextValue["register"],
  commands: readonly AppCommand[],
) {
  let active = true;
  const unregister = register(
    commands.map((command) => ({
      ...command,
      available: () => active && (command.available?.() ?? true),
      run: () => {
        if (active && commandAvailable(command)) return command.run();
      },
    })),
  );
  return () => {
    active = false;
    unregister();
  };
}
