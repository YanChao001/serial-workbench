import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { chromium, expect as playwrightExpect } from "@playwright/test";
import { customAccentPalette } from "../src/lib/accent-colors.ts";

const expect = playwrightExpect.configure({ timeout: 15000 });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const lines = input[Symbol.asyncIterator]();
const accent = "#1A6A73";
const palette = customAccentPalette(accent);
const fallback = {
  light: "oklch(0.51 0.13 130)",
  dark: "oklch(0.78 0.17 130)",
};

async function command(phase) {
  const line = await lines.next();
  assert.ok(!line.done, "Missing theme phase");
  const value = JSON.parse(line.value);
  assert.equal(value.phase, phase);
  return value;
}

let stage = "pair";
let browser;
try {
  const { url, pairingCode } = await command("selected");
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
  assert.ok(pairingCode);
  browser = await chromium.launch({ headless: true });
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
        listed = result.value.themes.some(
          (item) =>
            item.themeId === "swb.reference.theme.bench-teal" &&
            item.accent === accent,
        );
      }
    });
  });
  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/u);
  await pairing.fill(pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/u }).click();
  await expect(pairing).toHaveCount(0);
  stage = "settings";
  await page.getByRole("link", { name: /^(Settings|设置)$/u }).click();
  const picker = page.getByRole("combobox", {
    name: /^(Plugin theme|插件主题)$/u,
  });
  const unavailable =
    /^(Theme unavailable\. Using base accent\.|插件主题不可用，正在使用基础主题色。)$/u;
  const root = page.locator("html");
  for (const phase of [
    "selected",
    "disabled",
    "reenabled",
    "uninstalled",
    "reinstalled",
    "restored",
    "revoked",
    "done",
  ]) {
    stage = phase;
    if (phase !== "selected") await command(phase);
    if (phase === "reinstalled") {
      // Both states have an empty catalog. Require a fresh read after reinstall.
      listed = undefined;
      await page.reload();
    }
    if (phase !== "done") {
      const active = ["selected", "reenabled", "restored"].includes(phase);
      stage = phase + " catalog";
      await expect.poll(() => listed).toBe(active);
      stage = phase + " picker";
      await expect(picker).toBeVisible();
      await expect(picker).toHaveText(active ? "Bench Teal" : unavailable);
      stage = phase + " accent";
      await expect(root).toHaveAttribute(
        "data-accent",
        active ? "custom" : "lime",
      );
      stage = phase + " pixel";
      await expect
        .poll(() =>
          root.evaluate(
            (element, colors) => {
              const mode = element.classList.contains("dark")
                ? "dark"
                : "light";
              const primary = getComputedStyle(element)
                .getPropertyValue("--primary")
                .trim();
              const context = document.createElement("canvas").getContext("2d");
              const pixel = (color) => {
                context.fillStyle = color;
                context.fillRect(0, 0, 1, 1);
                return context.getImageData(0, 0, 1, 1).data.join(",");
              };
              return pixel(primary) === pixel(colors[mode]);
            },
            active ? palette : fallback,
          ),
        )
        .toBe(true);
    }
    process.stdout.write(JSON.stringify({ phase }) + "\n");
  }
} catch {
  console.error("Paired browser theme check failed during", stage);
  process.exitCode = 1;
} finally {
  input.close();
  process.stdin.pause();
  await browser?.close();
}
