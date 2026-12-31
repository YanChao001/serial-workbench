import { useId, useRef, useState } from "react";
import { useResultVisibility } from "@/hooks/use-query-input";
import { Command, defaultFilter, useCommandState } from "cmdk";
import { useWindowActionPending } from "@/hooks/use-window-action";
import { PluginCommands } from "@/features/plugins/plugin-commands";
import { SearchIcon } from "lucide-react";
import {
  commandAvailable,
  type CommandGroup,
  type AppCommand,
} from "@/commands/types";
import {
  formatShortcut,
  isImeKey,
  isInitialShortcutPress,
} from "@/commands/shortcuts";
import type { CommandsContextValue } from "@/providers/commands-context";
import { useI18n, type DictKey } from "@/providers/i18n";

const GROUPS: Array<{ id: CommandGroup; labelKey: DictKey }> = [
  { id: "navigation", labelKey: "commands.groupNavigation" },
  { id: "settings", labelKey: "title.settings" },
  { id: "appearance", labelKey: "commands.groupAppearance" },
  { id: "window", labelKey: "commands.groupWindow" },
  { id: "tools", labelKey: "commands.groupTools" },
  { id: "plugins", labelKey: "nav.plugins" },
  { id: "help", labelKey: "commands.groupHelp" },
];

// 命令按分组展示。名称中有连续匹配时，跨字段的模糊命中不应抢占回车默认项。
function actionFilter(titles: Set<string>, localizedKeywords: Set<string>) {
  const labels = Array.from(titles);
  let previous = "";
  let literal = false;
  return (value: string, search: string, keywords?: string[]) => {
    const term = search.trim().toLowerCase();
    if (!term) return 1;
    if (titles.has(term))
      return keywords?.[0]?.trim().toLowerCase() === term ? 1 : 0;
    if (localizedKeywords.has(term))
      return keywords?.some((keyword) => keyword.trim().toLowerCase() === term)
        ? 1
        : 0;
    // 每次改词只扫描一遍标题，不在每个候选项里重复扫描。
    if (previous !== term) {
      previous = term;
      literal = labels.some((label) => label.includes(term));
    }
    if (
      literal &&
      !value.toLowerCase().includes(term) &&
      !keywords?.some((keyword) => keyword.toLowerCase().includes(term))
    )
      return 0;
    return defaultFilter(value, term, keywords);
  };
}

function ActionSearch({
  enabled,
}: {
  enabled: ReadonlyMap<string, AppCommand>;
}) {
  const { t } = useI18n();
  const noticeId = useId();
  const selected = useCommandState((state) => state.value);
  const current = enabled.get(selected);
  // 只跟踪高亮项。命令撤销或同名命令换了目标时，列表的自动选中不能代替用户重选。
  // undefined 表示无匹配，null 表示等待用户重新定位。
  const [tracked, setTracked] = useState<AppCommand | null | undefined>(
    current,
  );
  const previous = tracked && enabled.get(tracked.id);
  const changed =
    tracked === null ||
    (!!tracked &&
      (!previous || previous.selectionScope !== tracked.selectionScope));
  const next = changed ? null : current;
  if (next !== tracked) setTracked(next);
  return (
    <>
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
            placeholder={t("commands.search")}
            aria-describedby={changed ? noticeId : undefined}
            onValueChange={() => {
              if (changed) setTracked(undefined);
            }}
            onKeyDown={(event) => {
              // 选词时保留输入法的默认行为，不把选词和导航键交给命令列表。
              if (isImeKey(event.nativeEvent)) {
                event.stopPropagation();
                return;
              }
              if (
                changed &&
                ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
              )
                setTracked(undefined);
              // 从标题栏按住回车打开面板，后续重复事件会落到搜索框。
              if (
                event.key === "Enter" &&
                (changed || !isInitialShortcutPress(event.nativeEvent))
              ) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
          />
        </div>
      </div>

      {changed && (
        <p
          id={noticeId}
          role="status"
          className="px-4 pt-2 text-xs text-muted-foreground"
        >
          {t("commands.selectionChanged")}
        </p>
      )}
    </>
  );
}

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
  const results = useRef<HTMLDivElement>(null);
  useResultVisibility(results, '[role="option"][aria-selected="true"]');
  const opening = useWindowActionPending("open-window");
  const recovering = useWindowActionPending("recover-main-window");
  // 等待提示仅影响面板。底层快捷键仍需拦截，不能落入终端或草稿。
  // Esc 在面板内先关闭面板。速查仍列出独立绑定，快速操作只展示一次退出全屏。
  const hasFullscreenToggle = commands.some(
    (command) =>
      command.id === "toggle-fullscreen" && commandAvailable(command),
  );
  const visible = commands
    .filter(
      (command) =>
        command.id !== "command-palette" &&
        !(hasFullscreenToggle && command.id === "exit-fullscreen") &&
        (command.unavailableReason || commandAvailable(command)),
    )
    .map((command) => {
      if (opening && command.id === "open-window")
        return { ...command, unavailableReason: t("commands.openingWindow") };
      if (recovering && command.id === "recover-main-window")
        return {
          ...command,
          unavailableReason: t("commands.recoveringMainWindow"),
        };
      return command;
    });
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
      filter={actionFilter(titles, localizedKeywords)}
      label={t("commands.title")}
      className="flex flex-col"
    >
      <PluginCommands />
      <ActionSearch
        enabled={
          new Map(
            visible
              .filter((command) => !command.unavailableReason)
              .map((command) => [command.id, command]),
          )
        }
      />
      <Command.List
        ref={results}
        data-surface="transparent"
        className="max-h-[min(60dvh,24rem)] overflow-y-auto overscroll-contain scroll-py-1 p-2"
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
                  // 可用性改变时重新登记选项，让仅剩的命令可用回车重试，保留已有选择。
                  key={JSON.stringify([
                    command.id,
                    !!command.unavailableReason,
                    command.selectionScope,
                  ])}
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
                    <span className="block wrap-anywhere">
                      {command.label ?? t(command.labelKey)}
                    </span>
                    {command.unavailableReason || command.description ? (
                      <span className="block wrap-anywhere text-xs text-muted-foreground">
                        {command.unavailableReason ?? command.description}
                      </span>
                    ) : null}
                  </span>
                  {command.shortcuts?.[0] ? (
                    <kbd className="ml-2 shrink-0 font-mono text-[11px] text-muted-foreground">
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
