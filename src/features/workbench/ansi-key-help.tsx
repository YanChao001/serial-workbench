import { Keyboard } from "lucide-react";
import { useContext } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { formatShortcut } from "@/commands/shortcuts";
import { shortcutAvailable } from "@/commands/types";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { CommandsContext } from "@/providers/commands-context";
import { useI18n } from "@/providers/i18n";

export function AnsiKeyHelp({ label }: { label: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ansi-key-help"
          title={label}
          onKeyDown={guardActionEnter}
        >
          <Keyboard aria-hidden="true" className="ansi-tool-icon" />
          <span className="ansi-tool-label">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={label} className="desktop-toolbar-details">
        <PopoverTitle>{label}</PopoverTitle>
        <KeyMappings />
      </PopoverContent>
    </Popover>
  );
}

function KeyMappings() {
  const { t } = useI18n();
  const context = useContext(CommandsContext);
  const reserved = context?.commands.filter(shortcutAvailable).flatMap(
    (command) =>
      (command.inactiveShortcut
        ? [command.inactiveShortcut.binding]
        : command.shortcuts
      )
        ?.filter((key) => key.allowInEditable || key.allowInTerminal)
        .map((key) => (
          <li
            key={command.id + formatShortcut(key)}
            className="flex justify-between gap-3"
          >
            <kbd>{formatShortcut(key)}</kbd>
            <span>
              {command.inactiveShortcut
                ? t("commands.shortcutInactive", {
                    name: t(command.inactiveShortcut.owner),
                  })
                : (command.label ?? t(command.labelKey))}
            </span>
          </li>
        )) ?? [],
  );
  return (
    <div className="grid gap-2 px-3 text-xs">
      <p>{t("workbench.ansiKeyMapping")}</p>
      {!!reserved?.length && (
        <>
          <p className="font-medium">{t("workbench.ansiReservedKeys")}</p>
          <ul>{reserved}</ul>
        </>
      )}
    </div>
  );
}
