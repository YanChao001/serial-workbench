import type { CSSProperties } from "react";
import type { ColorScheme } from "@/lib/color-scheme";
import { customAccentPalette } from "@/lib/accent-colors";

export function AccentSwatch({
  accent,
  theme,
  customAccent,
}: Omit<ColorScheme, "theme"> & { theme?: ColorScheme["theme"] }) {
  const palette =
    accent === "custom" && customAccent
      ? customAccentPalette(customAccent)
      : undefined;
  return (
    <span
      aria-hidden="true"
      data-surface="artwork"
      data-accent={accent}
      data-accent-sample={theme ?? "current"}
      className="size-4 shrink-0 rounded-full border"
      style={
        palette
          ? ({
              "--custom-accent-light": palette.light,
              "--custom-accent-dark": palette.dark,
            } as CSSProperties)
          : undefined
      }
    />
  );
}
