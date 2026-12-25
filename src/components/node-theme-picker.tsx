import { Button } from "@/components/ui/button";
import { SettingRow } from "@/components/setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { nodeThemeKey } from "@/providers/use-node-themes";

export function NodeThemePicker() {
  const { t } = useI18n();
  const { settings, update, sharedBlock, nodeThemes, retryNodeThemes } =
    useSettings();
  if (retryNodeThemes)
    return (
      <SettingRow label={t("settings.nodeTheme")}>
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" className="text-xs text-muted-foreground">
            {t("settings.nodeThemeReadFailed")}
          </span>
          {settings.nodeTheme ? (
            <Button
              size="sm"
              disabled={!!sharedBlock}
              variant="ghost"
              onClick={() => update({ nodeTheme: undefined })}
            >
              {t("settings.nodeThemeBase")}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={retryNodeThemes}>
            {t("settings.retryNodeThemes")}
          </Button>
        </div>
      </SettingRow>
    );
  if (!nodeThemes || (!nodeThemes.length && !settings.nodeTheme)) return null;

  const selected = settings.nodeTheme
    ? nodeThemeKey(settings.nodeTheme)
    : "base";
  const baseLabel = t("settings.nodeThemeBase");
  const unavailableLabel = t("settings.nodeThemeUnavailable");
  const seen = new Set([baseLabel, unavailableLabel]);
  const repeated = new Set<string>();
  for (const { displayName } of nodeThemes) {
    if (seen.has(displayName)) repeated.add(displayName);
    seen.add(displayName);
  }
  const options = nodeThemes.map((theme) => {
    const { displayName, packageId, themeId } = theme;
    // 同一包的主题共用包名。把包内名称放在前面，窄屏也能先看到区别。
    const localId = themeId.startsWith(packageId + ".")
      ? themeId.slice(packageId.length + 1)
      : themeId;
    const name = repeated.has(displayName)
      ? displayName + " · " + localId + " (" + packageId + ")"
      : displayName;
    return { theme, name, value: nodeThemeKey(theme) };
  });
  const current = options.find((option) => option.value === selected);
  const available = selected === "base" || !!current;
  const label = t("settings.nodeTheme");

  return (
    <SettingRow label={label}>
      <Select
        disabled={!!sharedBlock}
        value={available ? selected : "unavailable"}
        onValueChange={(value) => {
          if (value === "base") {
            update({ nodeTheme: undefined });
            return;
          }
          const theme = options.find((item) => item.value === value)?.theme;
          if (!theme) return;
          const { packageId, themeId, archiveSha256 } = theme;
          update({ nodeTheme: { packageId, themeId, archiveSha256 } });
        }}
      >
        <SelectTrigger
          aria-label={label}
          title={current?.name}
          className="max-w-full truncate"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value="base">{baseLabel}</SelectItem>
          {available ? null : (
            <SelectItem value="unavailable" disabled>
              {unavailableLabel}
            </SelectItem>
          )}
          {options.map(({ theme, value, name }) => (
            <SelectItem key={value} value={value} textValue={name}>
              <span
                aria-hidden="true"
                data-surface="artwork"
                className="mr-1 inline-block size-3 shrink-0 rounded-full border align-middle"
                style={{ backgroundColor: theme.accent }}
              />
              <span className="min-w-0 wrap-anywhere">{name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
