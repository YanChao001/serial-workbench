import { useRef, useState } from "react";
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
  const [preview, setPreview] = useState<ColorScheme>();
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
    setPreview(undefined);
    setError(undefined);
    setBusy(true);
    try {
      const scheme =
        file.size <= 4096
          ? parseColorScheme(JSON.parse(await file.text()))
          : undefined;
      if (scheme) setPreview(scheme);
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
    setPreview(undefined);
    trigger.current?.focus();
  }
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-2">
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
          aria-disabled={busy || !!preview}
          onClick={() => {
            if (!busy && !preview) void save();
          }}
        >
          {t("settings.exportColors")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {t(error)}
        </p>
      )}
      {preview && (
        <p role="status" className="flex flex-wrap items-center gap-2">
          {t("settings.previewColors")} · {t(`title.${preview.theme}`)}
          {preview.accent !== "custom" && (
            <span
              aria-hidden="true"
              className="size-4 rounded-full border"
              style={{
                backgroundColor: `var(--accent-swatch-${preview.accent})`,
              }}
            />
          )}
          <span>
            {preview.customAccent ?? t(`settings.color.${preview.accent}`)}
          </span>
        </p>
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
            <p className="w-full text-muted-foreground">
              {t("settings.replacePluginColor")}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy}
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
