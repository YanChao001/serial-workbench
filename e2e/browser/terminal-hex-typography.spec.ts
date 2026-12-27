import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { pasteLines } from "./automation-hex";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test("terminal typography rejects filtered values and invalid font lists before autosave", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 380, height: 680 });
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/settings?focus=terminalTypography");
  const group = page.locator("#settings-terminalTypography");
  const family = group.getByRole("textbox");
  const size = group.getByRole("spinbutton", {
    name: "Terminal font size (px)",
  });
  const height = group.getByRole("spinbutton", {
    name: "Terminal line height (%)",
  });
  const preview = group.getByRole("region");
  const apply = group.getByRole("button", {
    name: "Apply terminal typography",
  });
  const revert = group.getByRole("button", {
    name: "Revert terminal typography",
  });
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map(
        (write) => write.terminal.typography,
      ),
    );
  await expect(size).toHaveValue("14");
  const before = await writes();
  for (const [field, raw, description] of [
    [size, "1A8", /8 to 48/],
    [size, "2\n4", /8 to 48/],
    [height, "175%", /100 to 300/],
    [height, "1\r\n80", /100 to 300/],
    [family, "Cascadia\nCode", /128/],
    [family, "MONO,,", /128/],
  ] as const) {
    await field.press("Control+a");
    if (raw === "175%" || raw === "2\n4") await pasteLines(field, raw);
    else await page.keyboard.insertText(raw);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(description);
    await expect(apply).toBeDisabled();
    await expect(preview).toHaveAccessibleName(/applied settings/);
    await expect(preview).toHaveCSS("font-size", "14px");
    await expect(preview).toHaveCSS("line-height", "21px");
    if (raw === "1A8" || raw === "MONO,,")
      await group.screenshot({
        path: info.outputPath(
          raw === "1A8" ? "typed-size.png" : "typed-family.png",
        ),
      });
    await field.press("Enter");
    await field.press("Tab");
    await expect(field).not.toBeFocused();
    expect(await writes()).toEqual(before);
    await revert.click();
    await expect(group).toBeFocused();
  }
  const fonts = '"Test Mono", monospace';
  await family.fill(fonts);
  await expect(preview).toHaveCSS("font-family", fonts);
  await family.press("Tab");
  await expect(size).toBeFocused();
  await expect
    .poll(writes)
    .toEqual([...before, expect.objectContaining({ fontFamily: fonts })]);
  await size.press("Control+a");
  await page.keyboard.insertText("18");
  await size.press("ArrowUp");
  await expect(preview).toHaveCSS("font-size", "19px");
  await size.press("Tab");
  await expect(height).toBeFocused();
  await expect.poll(writes).toEqual([
    ...before,
    expect.objectContaining({ fontFamily: fonts }),
    expect.objectContaining({
      fontFamily: fonts,
      fontSize: 19,
      lineHeightPercent: 150,
    }),
  ]);
});

for (const gesture of ["composition", "repeat", "revert"] as const) {
  test(`terminal typography preserves the draft and focus during ${gesture}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 400, height: 680 });
    await seedWorkbenchFixture(page, {
      currentPage: "settings",
      language: "en",
      theme: "dark",
      sidebarCollapsed: true,
    });
    await page.goto("./#/settings?focus=terminalTypography");
    const group = page.locator("#settings-terminalTypography");
    const family = group.getByRole("textbox", { name: "Terminal font family" });
    const revert = group.getByRole("button", {
      name: "Revert terminal typography",
    });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (write) => write.terminal.typography?.fontFamily,
        ),
      );
    await expect(family).toHaveValue("ui-monospace");
    await family.focus();
    const before = await writes();
    if (gesture === "repeat") await page.keyboard.down("Enter");
    if (gesture === "composition")
      await family.dispatchEvent("compositionstart", { data: "" });
    await family.press("Control+a");
    await page.keyboard.insertText("Test Mono");
    await expect(revert).toBeVisible();
    if (gesture === "revert") {
      await revert.click();
      await expect(family).toHaveValue("ui-monospace");
      await expect(group).toBeFocused();
      expect(await writes()).toEqual(before);
      return;
    }
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.screenshot({
      path: info.outputPath("typography-" + gesture + ".png"),
      animations: "disabled",
    });
    expect(await writes()).toEqual(before);
    await expect(revert).toBeVisible();
    await expect(family).toBeFocused();
    if (gesture === "composition")
      await family.dispatchEvent("compositionend", { data: "Test Mono" });
    await family.press("Enter");
    await expect(revert).toHaveCount(0);
    await expect.poll(writes).toEqual([...before, "Test Mono"]);
    await expect(family).toBeFocused();
  });
}

test("terminal typography previews a valid draft before applying and retains the applied sample on error", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 680 });
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language: "zh",
    theme: "light",
    sidebarCollapsed: true,
  });
  await page.goto("./#/settings?focus=terminalTypography");
  const group = page.locator("#settings-terminalTypography");
  const size = group.getByRole("spinbutton", { name: "终端字号（px）" });
  const sample = group.getByRole("region", { name: /终端文本预览/ });
  const revert = group.getByRole("button", { name: "复原终端排版" });
  const apply = group.getByRole("button", { name: "应用终端排版" });
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map(
        (write) => write.terminal.typography?.fontSize,
      ),
    );
  await expect(size).toHaveValue("14");
  const before = await writes();
  await size.fill("48");
  await expect(sample).toHaveCSS("font-size", "48px");
  await expect(sample).toHaveCSS("line-height", "72px");
  await expect(size).toBeFocused();
  expect(
    await group.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await size.fill("7");
  await expect(apply).toBeDisabled();
  await expect(sample).toHaveAccessibleName(/当前已应用/);
  await expect(sample).toHaveCSS("font-size", "14px");
  await group.screenshot({ path: info.outputPath("typography-invalid.png") });
  await revert.click();
  await expect(size).toHaveValue("14");
  await expect(group).toBeFocused();
  await size.fill("18");
  await size.fill("14");
  await expect(revert).toHaveCount(0);
  expect(await writes()).toEqual(before);
  await size.fill("18");
  await expect(sample).toHaveCSS("font-size", "18px");
  await group.screenshot({ path: info.outputPath("typography-preview.png") });
  await apply.click();
  await expect(group).toBeFocused();
  await expect.poll(writes).toEqual([...before, 18]);
  await page.setViewportSize({ width: 880, height: 650 });
  const columns = await group
    .locator("input:not([type=hidden]):not([type=checkbox])")
    .evaluateAll((fields) =>
      fields.map((field) => field.getBoundingClientRect().left),
    );
  expect(columns).toHaveLength(3);
  expect(Math.max(...columns) - Math.min(...columns)).toBeLessThan(1);
  await size.fill("19");
  await revert.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(group).toBeFocused();
  await expect(size).toHaveValue("18");
  expect(await writes()).toEqual([...before, 18]);
  await expect(sample).toHaveCSS("font-size", "18px");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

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
