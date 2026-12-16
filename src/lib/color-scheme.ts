import { normalizeAccentColor, PRESET_ACCENTS } from "./accent-colors";
import { isRecord, THEMES, type AppSettings } from "./settings-model";

const format = "serial-workbench.colors";
export type ColorScheme = Pick<AppSettings, "theme" | "accent"> & {
  customAccent?: string;
};

export function exportColorScheme(
  settings: ColorScheme,
  pluginAccent?: string,
) {
  const accent =
    pluginAccent ??
    (settings.accent === "custom" ? settings.customAccent : settings.accent);
  return JSON.stringify(
    { format, version: 1, theme: settings.theme, accent },
    null,
    2,
  );
}

export function parseColorScheme(value: unknown): ColorScheme | undefined {
  if (
    !isRecord(value) ||
    value.format !== format ||
    value.version !== 1 ||
    Object.keys(value).length !== 4
  )
    return;
  const theme = THEMES.find((mode) => mode === value.theme);
  if (!theme) return;
  const accent = PRESET_ACCENTS.find((color) => color === value.accent);
  if (accent) return { theme, accent };
  const customAccent = normalizeAccentColor(value.accent);
  if (customAccent) return { theme, accent: "custom", customAccent };
}
