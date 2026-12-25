import { useId, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { SettingRow } from "@/components/setting-row";
import { SETTINGS_ICONS } from "@/lib/settings-icons";
import { Button } from "@/components/ui/button";
import { customAccentSamples } from "@/lib/accent-colors";
import {
  exportColorScheme,
  parseColorScheme,
  type ColorScheme,
} from "@/lib/color-scheme";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { nodeThemeKey } from "@/providers/use-node-themes";

export function ColorSchemeControls() {
  const { t } = useI18n();
  const { settings, nodeThemes, update } = useSettings();
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const summaryId = useId();
  const warningId = useId();
  const [selection, setSelection] = useState<{
    name: string;
    scheme: ColorScheme;
  }>();
  const preview = selection?.scheme;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<
    "settings.invalidColors" | "settings.exportColorsFailed"
  >();
  const reference = settings.nodeTheme;
  const pluginAccent =
    reference &&
    nodeThemes?.find((theme) => nodeThemeKey(theme) === nodeThemeKey(reference))
      ?.accent;
  const custom = preview
    ? preview.customAccent
    : (pluginAccent ??
      (settings.accent === "custom" ? settings.customAccent : undefined));

  async function read(file: File) {
    setSelection(undefined);
    setError(undefined);
    setBusy(true);
    try {
      const scheme =
        file.size <= 4096
          ? parseColorScheme(JSON.parse(await file.text()))
          : undefined;
      if (scheme) setSelection({ name: file.name, scheme });
      else setError("settings.invalidColors");
    } catch {
      setError("settings.invalidColors");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setError(undefined);
    setBusy(true);
    try {
      await saveTextExport(
        "workbench-colors.json",
        exportColorScheme(settings, pluginAccent),
      );
    } catch {
      setError("settings.exportColorsFailed");
    } finally {
      setBusy(false);
    }
  }
  function close() {
    setSelection(undefined);
    trigger.current?.focus();
  }
  return (
    <div
      className="min-w-0 space-y-2 text-xs"
      onKeyDownCapture={guardControlActivation}
      onKeyDown={(event) => {
        if (
          !preview ||
          event.key !== "Escape" ||
          !isInitialShortcutPress(event.nativeEvent)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <SettingRow
        id="settings-color-scheme"
        icon={SETTINGS_ICONS.colorScheme}
        label={t("settings.colorScheme")}
      >
        <div className="flex flex-wrap gap-2" aria-busy={busy}>
          <input
            hidden
            type="file"
            accept=".json,application/json"
            ref={input}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void read(file);
            }}
          />
          <Button
            ref={trigger}
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={busy}
            onClick={() => {
              if (!busy) input.current?.click();
            }}
          >
            {t("settings.importColors")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!!preview}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) void save();
            }}
          >
            {t("settings.exportColors")}
          </Button>
        </div>
      </SettingRow>
      {error && (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      )}
      {selection && (
        <div id={summaryId} role="status" className="space-y-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-medium">
              {t("settings.previewColors")}
            </span>
            <span
              dir="rtl"
              className="min-w-0 truncate text-left text-muted-foreground"
              title={selection.name}
            >
              <bdi>{selection.name}</bdi>
            </span>
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            {t(`title.${selection.scheme.theme}`)}
            <span
              aria-hidden="true"
              className="size-4 rounded-full border"
              style={{
                backgroundColor:
                  selection.scheme.customAccent ??
                  `var(--accent-swatch-${selection.scheme.accent})`,
              }}
            />
            {selection.scheme.customAccent ??
              t(`settings.color.${selection.scheme.accent}`)}
          </p>
        </div>
      )}
      {custom && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">
            {t("settings.colorContrast")}
          </span>
          {customAccentSamples(custom).map(({ mode, color, label, ratio }) => (
            <span
              key={mode}
              className="rounded-md px-2 py-1 tabular-nums"
              style={{ backgroundColor: color, color: label }}
            >
              {t(`title.${mode}`)} {ratio.toFixed(2)}∶1{" "}
              {color !== custom && color}
            </span>
          ))}
        </div>
      )}
      {preview && (
        <div className="flex flex-wrap items-center gap-2">
          {reference && (
            <p id={warningId} className="w-full text-muted-foreground">
              {t("settings.replacePluginColor")}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy}
            aria-describedby={
              reference ? `${summaryId} ${warningId}` : summaryId
            }
            onClick={() => {
              update({ ...preview, nodeTheme: undefined });
              close();
            }}
          >
            {t("settings.applyColors")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={close}
          >
            {t("common.cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}
