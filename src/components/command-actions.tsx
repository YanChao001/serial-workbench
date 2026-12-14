import { Command } from "cmdk";
import { useState } from "react";
import { SearchIcon } from "lucide-react";
import { commandAvailable, type CommandGroup } from "@/commands/types";
import { formatShortcut } from "@/commands/shortcuts";
import type { CommandsContextValue } from "@/providers/commands-context";
import { useI18n, type DictKey } from "@/providers/i18n";

const GROUPS: Array<{ id: CommandGroup; labelKey: DictKey }> = [
  { id: "navigation", labelKey: "commands.groupNavigation" },
  { id: "appearance", labelKey: "commands.groupAppearance" },
  { id: "window", labelKey: "commands.groupWindow" },
  { id: "tools", labelKey: "commands.groupTools" },
  { id: "help", labelKey: "commands.groupHelp" },
];

export default function CommandActions({
  context,
}: {
  context: Pick<
    CommandsContextValue,
    "commands" | "execute" | "setPaletteOpen"
  >;
}) {
  const { t } = useI18n();
  const { commands, execute, setPaletteOpen } = context;
  const [query, setQuery] = useState("");
  return (
    /* Reserve Ctrl+K for the workbench palette toggle. */
    <Command
      loop
      vimBindings={false}
      label={t("commands.title")}
      className="flex flex-col"
    >
      <div className="flex items-center border-b px-3 py-1 pr-10">
        <div className="relative flex min-w-0 flex-1">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Command.Input
            value={query}
            onValueChange={setQuery}
            data-surface="transparent"
            className="w-full min-w-0 bg-transparent pl-9 outline-none"
            aria-label={t("commands.title")}
          />
        </div>
      </div>
      <Command.List
        data-surface="transparent"
        className="h-[min(60vh,24rem)] overflow-y-auto p-2"
      >
        <Command.Empty className="px-4 py-8 text-center text-sm text-muted-foreground">
          {t("commands.empty")}
        </Command.Empty>
        {GROUPS.map((group) => {
          const items = commands.filter(
            (command) =>
              command.id !== "command-palette" &&
              command.group === group.id &&
              commandAvailable(command),
          );
          if (!items.length) return null;
          return (
            <Command.Group
              key={group.id}
              heading={t(group.labelKey)}
              className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              {items.map((command) => (
                <Command.Item
                  key={command.id}
                  value={command.id}
                  keywords={[
                    command.label ?? t(command.labelKey),
                    ...(command.keywords ?? []),
                    ...(command.keywordKeys?.map((key) => t(key)) ?? []),
                  ]}
                  className="flex min-h-(--menu-item-height) cursor-default items-center gap-2 rounded-md px-2 py-0.5 text-sm outline-none data-[selected=true]:bg-(--surface-state-selected) data-[selected=true]:text-(--surface-selected-foreground)"
                  onSelect={() => {
                    setPaletteOpen(false);
                    void execute(command.id);
                  }}
                >
                  {command.icon ? (
                    <command.icon className="size-4" aria-hidden="true" />
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {command.label ?? t(command.labelKey)}
                    </span>
                    {command.description ? (
                      <span className="block text-xs text-muted-foreground">
                        {command.description}
                      </span>
                    ) : null}
                  </span>
                  {command.shortcuts?.[0] ? (
                    <kbd className="ml-4 font-mono text-[11px] text-muted-foreground">
                      {formatShortcut(command.shortcuts[0])}
                    </kbd>
                  ) : null}
                </Command.Item>
              ))}
            </Command.Group>
          );
        })}
      </Command.List>
    </Command>
  );
}
