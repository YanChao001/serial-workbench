import type { ActionSpec, Target } from "@serial-workbench/contracts";
import { commandAvailable, type AppCommand } from "@/commands/types";
import { useContext, useLayoutEffect, useMemo } from "react";
import {
  CommandsContext,
  type CommandsContextValue,
} from "@/providers/commands-context";
export type WorkbenchCommandBinding = {
  actionId: string;
  label: string;
  target?: Target;
  available: boolean;
  run: AppCommand["run"];
};
export function buildWorkbenchCommands(
  catalog: readonly ActionSpec[],
  bindings: readonly WorkbenchCommandBinding[],
): AppCommand[] {
  return bindings
    .filter(
      (binding) =>
        binding.available &&
        binding.target &&
        catalog.some(
          (spec) =>
            spec.kind === "action" &&
            spec.actionId === binding.actionId &&
            spec.targetKinds.includes(binding.target!.kind),
        ),
    )
    .map((binding) => ({
      id: `host:${binding.actionId}`,
      labelKey: "workbench.title",
      label: binding.label,
      group: "tools",
      keywords: [binding.actionId],
      run: binding.run,
    }));
}
// 目录刷新前，面板可能仍持有旧回调。先撤销其执行资格，再通知注册表移除。
export function registerWorkbenchCommands(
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

export function WorkbenchCommands({
  catalog,
  bindings,
}: {
  catalog: readonly ActionSpec[];
  bindings: readonly WorkbenchCommandBinding[];
}) {
  const context = useContext(CommandsContext),
    register = context?.register;
  const commands = useMemo(
    () => buildWorkbenchCommands(catalog, bindings),
    [catalog, bindings],
  );
  useLayoutEffect(() => {
    if (register && commands.length)
      return registerWorkbenchCommands(register, commands);
  }, [commands, register]);
  return null;
}
