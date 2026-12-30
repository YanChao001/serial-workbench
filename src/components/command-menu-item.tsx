import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { commandAvailable } from "@/commands/types";
import { ariaShortcut, formatShortcut } from "@/commands/shortcuts";
import { useCommands } from "@/providers/commands";
import { useI18n } from "@/providers/i18n";

export function CommandMenuItem({ id }: { id: string }) {
  const { t } = useI18n();
  const { commands, execute } = useCommands();
  const command = commands.find((item) => item.id === id);
  if (!command) return null;
  const Icon = command.icon;
  const available = commandAvailable(command);
  const shortcut = command.shortcuts?.[0];
  return (
    <DropdownMenuItem
      disabled={!available}
      aria-keyshortcuts={
        available && shortcut ? ariaShortcut(shortcut) : undefined
      }
      onSelect={() => void execute(id)}
    >
      {Icon ? <Icon className="size-4" aria-hidden="true" /> : null}
      <span className="min-w-0 flex-1">{t(command.labelKey)}</span>
      {shortcut ? (
        <kbd
          aria-hidden="true"
          className="ml-1 shrink-0 font-mono text-[10px] text-muted-foreground"
        >
          {formatShortcut(shortcut)}
        </kbd>
      ) : null}
    </DropdownMenuItem>
  );
}
