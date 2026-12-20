import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/providers/i18n";
import type { usePluginSessions } from "./use-plugin-sessions";

type Sessions = ReturnType<typeof usePluginSessions>;

export function PluginSessionSelect({
  id,
  sessions,
  current,
  disabled,
  onChange,
}: {
  id?: string;
  sessions: Sessions;
  current: Sessions[number] | undefined;
  disabled?: boolean;
  onChange: (key: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Select
      disabled={disabled}
      value={current?.key ?? ""}
      onValueChange={onChange}
    >
      <SelectTrigger
        id={id}
        aria-label={t("plugins.viewSession")}
        title={current?.label}
        className="min-w-0 max-w-full"
      >
        <SelectValue placeholder={t("plugins.selectViewSession")}>
          {current?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {sessions.map(({ key, label }) => (
          <SelectItem
            key={key}
            value={key}
            className="whitespace-normal wrap-anywhere"
          >
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
