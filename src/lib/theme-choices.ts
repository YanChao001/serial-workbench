import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { THEMES } from "./settings-model";

const themeIcons = { light: SunIcon, dark: MoonIcon, system: MonitorIcon };

export const THEME_CHOICES = THEMES.map((value) => ({
  value,
  labelKey: `title.${value}` as const,
  icon: themeIcons[value],
}));
