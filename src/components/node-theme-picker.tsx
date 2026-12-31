import { useLayoutEffect, useRef, type FocusEvent } from "react";
import { PuzzleIcon } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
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
  const row = { icon: PuzzleIcon, label: t("settings.nodeTheme") };
  const target = useRef<HTMLButtonElement>(null);
  const focused = useRef<Element | null>(null);
  const controls = {
    onKeyDownCapture: guardControlActivation,
    onFocusCapture(event: FocusEvent<HTMLElement>) {
      focused.current = event.target;
    },
    onBlurCapture() {
      focused.current = null;
    },
  };
  useLayoutEffect(() => {
    // 目录更新会替换整个控件。仅在原焦点随控件消失且用户尚未移走时接续。
    if (!focused.current || focused.current.isConnected || nodeThemes === null)
      return;
    focused.current = null;
    if (document.activeElement === document.body)
      (target.current ?? document.getElementById("settings-accent"))?.focus();
  });
  if (nodeThemes === null)
    return settings.nodeTheme ? (
      <SettingRow {...row}>
        <span role="status" className="text-xs text-muted-foreground">
          {t("common.loading")}
        </span>
      </SettingRow>
    ) : null;
  if (retryNodeThemes)
    return (
      <SettingRow {...row}>
        <div {...controls} className="flex flex-wrap items-center gap-2">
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
          <Button
            ref={target}
            size="sm"
            variant="outline"
            onClick={retryNodeThemes}
          >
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

  return (
    <SettingRow {...row}>
      <Select
        disabled={!!sharedBlock}
        value={available ? selected : "unavailable"}
        onValueChange={(value) => {
          if (value === selected) return;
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
          {...controls}
          ref={target}
          aria-label={row.label}
          title={current?.name}
          className="h-auto min-h-(--control-height) w-80 max-w-full py-1 text-left text-balance whitespace-normal *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent {...controls} align="end">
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
