import assert from "node:assert/strict";
import { expect as playwrightExpect } from "@playwright/test";
import { customAccentPalette } from "../src/lib/accent-colors.ts";

const expect = playwrightExpect.configure({ timeout: 15000 });
const accent = "#1A6A73";
const palette = customAccentPalette(accent);
const fallback = {
  light: "oklch(0.51 0.13 130)",
  dark: "oklch(0.78 0.17 130)",
};

export const themePalette = (active) => (active ? palette : fallback);

// Executed in both the native webview and Chromium.
export function matchesPrimary(colors) {
  const element = document.documentElement;
  const mode = element.classList.contains("dark") ? "dark" : "light";
  const primary = getComputedStyle(element)
    .getPropertyValue("--primary")
    .trim();
  const context = document.createElement("canvas").getContext("2d");
  const pixel = (color) => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data.join(",");
  };
  return (
    CSS.supports("color", primary) &&
    CSS.supports("color", colors[mode]) &&
    pixel(primary) === pixel(colors[mode])
  );
}

export async function observeTheme(
  browser,
  { url, pairingCode, archiveSha256 },
) {
  assert.match(archiveSha256, /^[0-9a-f]{64}$/u);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/?$/u);
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1240, height: 790 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(15000);
  let listed;
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const result = JSON.parse(payload).body?.reply?.result;
      if (result?.kind === "node_themes") {
        const theme = result.value.themes.find(
          (item) =>
            item.packageId === "swb.reference.theme" &&
            item.themeId === "swb.reference.theme.bench-teal",
        );
        listed = theme
          ? { archiveSha256: theme.archiveSha256, accent: theme.accent }
          : null;
      }
    });
  });
  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/u);
  try {
    await pairing.fill(pairingCode);
  } catch {
    throw new Error("Failed to enter browser pairing code");
  }
  await page.getByRole("button", { name: /^(Connect|连接)$/u }).click();
  await expect(pairing).toHaveCount(0);
  await page.getByRole("link", { name: /^(Settings|设置)$/u }).click();
  const picker = page.getByRole("combobox", {
    name: /^(Plugin theme|插件主题)$/u,
  });
  const unavailable =
    /^(Theme unavailable\. Using base accent\.|插件主题不可用，正在使用基础主题色。)$/u;
  const root = page.locator("html");
  return async (phase) => {
    if (phase === "reinstalled") {
      // Both states have an empty catalog. Require a fresh read after reinstall.
      listed = undefined;
      await page.reload();
    }
    const active = ["selected", "reenabled", "restored"].includes(phase);

    await expect
      .poll(() => listed)
      .toEqual(active || phase === "base" ? { archiveSha256, accent } : null);

    await expect(picker).toBeVisible();
    await expect(picker).toHaveText(
      phase === "base"
        ? /^(Use base accent|使用基础主题色)$/u
        : active
          ? "Bench Teal"
          : unavailable,
    );

    await expect(root).toHaveAttribute(
      "data-accent",
      active ? "custom" : "lime",
    );

    await expect
      .poll(() => page.evaluate(matchesPrimary, themePalette(active)))
      .toBe(true);
    return listed?.archiveSha256;
  };
}
