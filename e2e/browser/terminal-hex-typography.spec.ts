import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function choose(page: Page, name: string, option: string) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

for (const settings of [
  { family: "serif", size: 20, lineHeight: 175, scale: 1, width: 900 },
  {
    family: '"Courier New", monospace',
    size: 24,
    lineHeight: 125,
    scale: 1.5,
    width: 740,
  },
]) {
  test.describe(`HEX typography at ${settings.scale}x`, () => {
    test.use({ deviceScaleFactor: settings.scale });

    test(`holds HEX columns and native byte selection with ${settings.family}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: settings.width, height: 640 });
      await seedWorkbenchFixture(page, {
        language: "en",
        currentPage: "settings",
        sidebarCollapsed: true,
      });
      await page.goto("./#/settings");
      const typography = page.locator("#settings-terminalTypography");
      const family = typography.getByRole("textbox", {
        name: "Terminal font family",
      });
      const size = typography.getByRole("spinbutton", {
        name: "Terminal font size (px)",
      });
      const height = typography.getByRole("spinbutton", {
        name: "Terminal line height (%)",
      });
      await family.fill(settings.family);
      await family.press("Enter");
      await size.fill(String(settings.size));
      await size.press("Enter");
      await height.fill(String(settings.lineHeight));
      await height.press("Enter");
      await typography
        .getByRole("switch", { name: "Terminal ligatures" })
        .click();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.workbenchFixture.settingsWrites.at(-1)?.terminal
                .typography,
          ),
        )
        .toEqual({
          fontFamily: settings.family,
          fontSize: settings.size,
          lineHeightPercent: settings.lineHeight,
          ligatures: true,
        });

      await page
        .locator("#app-sidebar-navigation")
        .getByRole("link", { name: "Serial Workbench", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      const stimulus = workbenchStreamItems().find(
        (item) => item.kind === "source" && item.event.kind === "rx",
      );
      if (stimulus?.kind !== "source") throw new Error("Missing RX fixture");
      const offset = 9_007_199_254_741_022n;
      const bytes = Buffer.from("1111111111111111ffffffffffffffff", "hex");
      await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
        kind: "source",
        event: {
          ...stimulus.event,
          payload: {
            byteStart: String(offset),
            byteEnd: String(offset + BigInt(bytes.length)),
            bytesBase64: bytes.toString("base64"),
          },
        },
      });
      const terminal = page.getByRole("region", {
        name: "Receive",
        exact: true,
      });
      const row = terminal.getByRole("log").locator('[data-direction="rx"]');
      const body = row.locator(".workbench-stream-content");
      await expect(body).toHaveCSS("font-family", settings.family);
      await expect(body).toHaveCSS("font-variant-ligatures", "normal");
      await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
      await terminal
        .getByRole("button", { name: "Display options", exact: true })
        .click();
      await choose(page, "HEX bytes per line", "8");
      await choose(page, "HEX bytes per group", "4");
      await page.getByRole("switch", { name: "Show HEX addresses" }).click();
      const ascii = page.getByRole("switch", { name: "Show ASCII column" });
      await ascii.click();
      await ascii.press("Escape");
      await terminal
        .getByRole("button", { name: "Record location", exact: true })
        .click();
      const numbers = page.getByRole("switch", { name: "Show record numbers" });
      await numbers.click();
      await numbers.press("Escape");
      const badges = row.locator(".workbench-stream-location");
      await expect(badges).toContainText("Line 1");
      await expect(badges).toContainText("Packet 1");
      await expect(badges).toContainText("Event " + stimulus.event.eventSeq);

      const hex = row.locator("[data-hex-source]");
      await expect(hex).toHaveCSS("font-size", settings.size + "px");
      await expect(hex).toHaveCSS(
        "line-height",
        (settings.size * settings.lineHeight) / 100 + "px",
      );
      await expect(hex).toHaveCSS("font-variant-ligatures", "none");
      if (settings.family !== "serif")
        await expect(hex).toHaveCSS("font-family", settings.family);
      const measure = () =>
        hex.evaluate((element) => {
          const node = element.firstChild;
          if (!node?.textContent) throw new Error("Missing HEX text node");
          const nextLine = node.textContent.indexOf("\n") + 1;
          if (nextLine === 0) throw new Error("Missing second HEX line");
          const bounds = (index: number) => {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            return range.getBoundingClientRect();
          };
          const columns = [18, 27, 37].map((index) => ({
            first: bounds(index).x,
            second: bounds(nextLine + index).x,
          }));
          const start = bounds(33);
          const end = bounds(nextLine + 19);
          const coordinates = (rect: DOMRect, ratio: number) => ({
            x: rect.x + rect.width * ratio,
            y: rect.y + rect.height / 2,
          });
          return {
            columns,
            lineStep: end.y - start.y,
            from: coordinates(start, 0.15),
            to: coordinates(end, 0.85),
            fontFamily: getComputedStyle(element).fontFamily,
            verifiedFamily: getComputedStyle(element).getPropertyValue(
              "--workbench-hex-font",
            ),
            sharedFamily:
              getComputedStyle(element).getPropertyValue("--font-mono"),
          };
        });
      await info.attach("initial column geometry", {
        body: JSON.stringify(await measure(), null, 2),
        contentType: "application/json",
      });
      await expect
        .poll(async () =>
          Math.max(
            ...(await measure()).columns.map(({ first, second }) =>
              Math.abs(first - second),
            ),
          ),
        )
        .toBeLessThanOrEqual(0.25);
      const geometry = await measure();
      expect(geometry.lineStep).toBeCloseTo(
        (settings.size * settings.lineHeight) / 100,
        1,
      );
      await page.mouse.move(geometry.from.x, geometry.from.y);
      await page.mouse.down();
      await page.mouse.move(geometry.to.x, geometry.to.y, { steps: 5 });
      await page.mouse.up();
      await terminal
        .getByRole("button", { name: "Byte selection", exact: true })
        .click();
      const selection = page.getByRole("dialog", {
        name: "Byte selection",
        exact: true,
      });
      await expect(selection).toContainText(`[${offset + 7n}, ${offset + 9n})`);
      await choose(page, "Selection format", "HEX");
      await selection
        .getByRole("button", { name: "Copy", exact: true })
        .click();
      await expect(selection.getByRole("status")).toHaveText(
        "Copied to clipboard",
      );
      const copied = await page.evaluate(() =>
        window.workbenchFixture.copiedLanInfo.at(-1),
      );
      expect(copied).toBe("11 FF");
      await page.keyboard.press("Escape");
      await terminal.screenshot({
        path: info.outputPath("hex-typography.png"),
      });
      await writeFile(
        info.outputPath("hex-typography.json"),
        JSON.stringify({ settings, geometry, copied }, null, 2) + "\n",
      );
    });
  });
}
