import { Command, defaultFilter } from "cmdk";
import { PluginCommands } from "@/features/plugins/plugin-commands";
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
  { id: "plugins", labelKey: "nav.plugins" },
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
  const visible = commands.filter(
    (command) =>
      command.id !== "command-palette" &&
      (command.unavailableReason || commandAvailable(command)),
  );
  const titles = new Set(
    visible.map((command) =>
      (command.label ?? t(command.labelKey)).trim().toLowerCase(),
    ),
  );
  const localizedKeywords = new Set(
    visible.flatMap(
      (command) =>
        command.keywordKeys?.map((key) => t(key).trim().toLowerCase()) ?? [],
    ),
  );
  return (
    /* Reserve Ctrl+K for the workbench palette toggle. */
    <Command
      loop
      vimBindings={false}
      filter={(value, search, keywords) => {
        // 分组间可能仍按目录排序。精确命中时只保留同名项，避免回车误选其他组。
        const term = search.trim().toLowerCase();
        if (titles.has(term))
          return keywords?.[0]?.trim().toLowerCase() === term ? 1 : 0;
        if (localizedKeywords.has(term))
          return keywords?.some(
            (keyword) => keyword.trim().toLowerCase() === term,
          )
            ? 1
            : 0;
        return defaultFilter(value, search, keywords);
      }}
      label={t("commands.title")}
      className="flex flex-col"
    >
      <PluginCommands />
      <div className="flex items-center border-b px-3 py-1 pr-10">
        <div className="relative flex min-w-0 flex-1">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Command.Input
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
          const items = visible.filter((command) => command.group === group.id);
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
                  disabled={!!command.unavailableReason}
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
                    {command.unavailableReason || command.description ? (
                      <span className="block wrap-anywhere text-xs text-muted-foreground">
                        {command.unavailableReason ?? command.description}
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
