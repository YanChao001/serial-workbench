import { expect, test, type Page } from "@playwright/test";
import { getLocale } from "../../src/i18n/registry";
import { createTranslator } from "../../src/i18n/translate";
import { repeatEnterAfterTab } from "./keyboard";
import { seedWorkbenchFixture } from "./workbench.fixture";

declare global {
  interface Window {
    offlineFixtureTest: {
      requests: unknown[];
      holdExport?: boolean;
      release?: () => void;
    };
  }
}

async function mockNative(page: Page) {
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (typeof native !== "object" || native === null)
      throw new Error("Missing native bridge");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw new Error("Missing native invoke");
    const requests: unknown[] = [];
    const state: Window["offlineFixtureTest"] = { requests };
    window.offlineFixtureTest = state;
    const sourceSha256 = "a".repeat(64);
    const parserPins = {
      nodeVersion: "26.13.0",
      framing: {
        id: "swb.reference.framing",
        version: "0.1.0",
        archiveSha256: "b".repeat(64),
      },
    };
    const saved = {
      schemaVersion: 1,
      engineVersion: 2,
      sourceSha256,
      recordCount: 8,
      parserPins,
    };
    Reflect.set(
      native,
      "invoke",
      async (command: string, args: Record<string, unknown> = {}) => {
        if (command !== "offline_fixture")
          return invoke.call(native, command, args);
        const intent = args.intent;
        if (typeof intent !== "object" || intent === null)
          throw new Error("Missing fixture intent");
        requests.push(intent);
        const kind = Reflect.get(intent, "kind");
        if (
          (kind === "create" && requests.length === 1) ||
          (kind === "export" && state.holdExport)
        ) {
          state.holdExport = false;
          return new Promise<null>((resolve) => {
            state.release = () => {
              delete state.release;
              resolve(null);
            };
          });
        }
        switch (kind) {
          case "create":
            return {
              kind: "created",
              name: "flight-control.json",
              receipt: saved,
            };
          case "export":
            return { kind: "exported", name: "副本.json", receipt: saved };
          case "run":
            return {
              kind: "run",
              name: "录制夹具.json",
              receipt: {
                schemaVersion: 1,
                engineVersion: 2,
                sourceSha256,
                parserPins,
                seed: "42",
                virtualTimeNs: "1045",
                completedTurns: 2,
                comparedResponseRecords: 4,
                comparedFrames: 1,
                ok: false,
                failure: {
                  code: "field_mismatch",
                  path: "definition.protocol.expectedFrames[1].readings[0]",
                  recordOrdinal: "4",
                },
              },
            };
          default:
            throw new Error("Unexpected fixture intent");
        }
      },
    );
  });
}

async function cancelPicker(page: Page) {
  await page.waitForFunction(() => {
    const { release } = window.offlineFixtureTest;
    if (!release) return false;
    release();
    return true;
  });
}

async function open(page: Page, language: "en" | "zh") {
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "en" ? "light" : "dark",
    sidebarCollapsed: language === "zh",
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await mockNative(page);
  const title = language === "en" ? "Offline fixture" : "离线录制夹具";
  await page
    .getByRole("button", {
      name: language === "en" ? "Workspace menu" : "工作区菜单",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title });
}

test("keeps an invalid suffix and requires a fresh press before opening a recording", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const tool = await open(page, "en");
  const create = tool.getByRole("button", { name: "Create from recording…" });
  const seed = tool.getByRole("textbox", { name: "Seed" });
  const assertions = tool.getByRole("textbox", { name: "Assertions (JSON)" });
  const invalid = "184467440737095516159";
  await seed.fill("");
  await page.keyboard.insertText(invalid);
  await expect(seed).toHaveValue(invalid);
  await create.click();
  await expect(seed).toBeFocused();
  await expect(seed).toHaveAccessibleDescription(/18446744073709551615/);
  await tool.screenshot({
    path: info.outputPath("fixture-invalid-number.png"),
  });
  expect(
    await assertions.evaluate(
      (node) => node.scrollWidth <= node.clientWidth + 1,
    ),
  ).toBe(true);
  await seed.fill("18446744073709551615");
  const original = await assertions.inputValue();
  await assertions.fill(original.replace("AQID", "?"));
  await create.click();
  await expect(assertions).toBeFocused();
  await expect(assertions).toHaveAccessibleDescription(
    /turns\[0\].requestBase64/,
  );
  await assertions.fill(original);
  await repeatEnterAfterTab(page, assertions, create);
  await expect(create).toBeEnabled();
  expect(await page.evaluate(() => window.offlineFixtureTest.requests)).toEqual(
    [],
  );
});

test("creates a fixture through the desktop bridge, retaining its draft when selection is cancelled", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 744 });
  const tool = await open(page, "en");
  const create = tool.getByRole("button", { name: "Create from recording…" });
  const assertions = tool.getByRole("textbox", { name: "Assertions (JSON)" });
  const tick = tool.getByRole("textbox", { name: "Tick (ns)" });
  await expect(
    tool.getByRole("radio", { name: "Create", exact: true }),
  ).toBeFocused();
  await tick.fill("0");
  await create.click();
  await expect(tick).toBeFocused();
  await expect(tick).toHaveAccessibleDescription(/1.*18446744073709551615/);
  await tick.fill("25");
  const draft = await assertions.inputValue();
  await create.click();
  await expect(create).toBeDisabled();
  await expect(
    tool.getByText("Waiting for the file selection or fixture result…"),
  ).toBeVisible();
  await cancelPicker(page);
  await expect(tool.getByText("File selection cancelled.")).toBeVisible();
  await expect(assertions).toHaveValue(draft);
  await expect(tick).toHaveValue("25");
  await expect(create).toBeFocused();
  await tool.getByRole("button", { name: "Close view" }).click();
  const unsaved = page.getByRole("dialog", { name: "Unfinished work" });
  await expect(unsaved).toBeVisible();
  await unsaved.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(tick).toHaveValue("25");
  await create.click();
  await expect(
    tool.getByText("Fixture created", { exact: true }),
  ).toBeVisible();
  const calls = await page.evaluate(() => window.offlineFixtureTest.requests);
  expect(calls).toHaveLength(2);
  expect(calls[0]).toEqual({
    kind: "create",
    definition: JSON.stringify({
      schemaVersion: 1,
      virtualPort: "recorded",
      clock: { startNs: "1000", tickNs: "25" },
      seed: "42",
      preambleBase64: [],
      turns: [{ requestBase64: "AQID", responsesBase64: ["T0sK"] }],
    }),
  });
  await tool.screenshot({ path: info.outputPath("fixture-create-wide.png") });
  await tick.fill("27");
  await expect(tool.getByText("Fixture created", { exact: true })).toBeHidden();
  await tick.fill("25");
  await tool.getByRole("button", { name: "Close view" }).click();
  await expect(tool).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Workspace menu", exact: true }),
  ).toBeFocused();
});

for (const language of ["zh", "en"] as const) {
  test(`cancelling a fixture export keeps the failure location (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(getLocale(language).messages);
    await page.setViewportSize({ width: 410, height: 460 });
    const tool = await open(page, language);
    await tool.getByRole("radio", { name: t("fixture.filesTab") }).click();
    const run = tool.getByRole("button", { name: t("fixture.run") });
    const copy = tool.getByRole("button", { name: t("fixture.export") });
    const failure = tool.getByText(t("fixture.failed"), { exact: true });
    const success = tool.getByText(t("fixture.exported"), { exact: true });
    const cancelExport = async () => {
      await page.evaluate(() => {
        window.offlineFixtureTest.holdExport = true;
      });
      await copy.press("Enter");
      await expect(run).toBeDisabled();
      await expect(copy).toBeDisabled();
      await expect(copy).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(tool.getByText(t("fixture.working"))).toBeVisible();
      await cancelPicker(page);
      await expect(tool.getByText(t("fixture.cancelled"))).toBeVisible();
      await expect(copy).toBeFocused();
      await expect(success).toBeHidden();
    };
    await page.setViewportSize({ width: 1120, height: 740 });
    const checkHeight = async () => {
      const space = await tool
        .locator("[data-offline-fixture]")
        .evaluate(
          (section) =>
            section.parentElement!.clientHeight - section.clientHeight,
        );
      expect(space).toBeLessThanOrEqual(20);
      expect(space).toBeGreaterThanOrEqual(0);
    };
    await checkHeight();
    await page.setViewportSize({ width: 410, height: 460 });
    await run.click();
    await expect(failure).toBeVisible();
    await page.setViewportSize({ width: 1120, height: 740 });
    await checkHeight();
    await tool.screenshot({
      path: info.outputPath("failure-wide-" + language + ".png"),
    });
    await page.setViewportSize({ width: 410, height: 460 });
    await cancelExport();
    await tool.screenshot({
      path: info.outputPath("cancel-" + language + ".png"),
    });
    await expect(failure).toBeVisible();
    await expect(tool.getByText("录制夹具.json")).toBeVisible();
    await expect(
      tool.getByText(t("fixture.record", { ordinal: "4" })),
    ).toBeVisible();
    await expect(
      tool.getByText("definition.protocol.expectedFrames[1].readings[0]"),
    ).toBeVisible();
    await copy.press("Enter");
    await expect(success).toBeVisible();
    await expect(failure).toBeHidden();
    await cancelExport();
    await expect(tool.getByText("副本.json")).toBeHidden();
    expect(
      await page.evaluate(() => window.offlineFixtureTest.requests),
    ).toEqual([
      { kind: "run" },
      { kind: "export" },
      { kind: "export" },
      { kind: "export" },
    ]);
  });
}

test("shows a located assertion failure and exports a copy in a narrow Chinese window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 460 });
  const tool = await open(page, "zh");
  await tool.getByRole("radio", { name: "夹具文件", exact: true }).click();
  await tool.getByRole("button", { name: "打开并运行…" }).click();
  await expect(tool.getByText("断言失败", { exact: true })).toBeVisible();
  await expect(tool.getByText("录制序号 4", { exact: true })).toBeVisible();
  await expect(
    tool.getByText("definition.protocol.expectedFrames[1].readings[0]", {
      exact: true,
    }),
  ).toBeVisible();
  await tool.getByText("执行器及签名摘要", { exact: true }).click();
  await expect(tool.getByText("Node 26.13.0", { exact: true })).toBeVisible();
  await expect(tool.getByText("b".repeat(64), { exact: true })).toBeVisible();
  expect(
    await tool.evaluate(
      (dialog) => dialog.scrollWidth <= dialog.clientWidth + 1,
    ),
  ).toBe(true);
  await expect(
    page.getByText("设置未保存，仅本次会话生效，请重试。"),
  ).toBeHidden();
  await tool.screenshot({ path: info.outputPath("fixture-run-narrow.png") });
  await tool.getByRole("button", { name: "导出副本…" }).click();
  await expect(tool.getByText("副本已导出", { exact: true })).toBeVisible();
  await expect(tool.getByText("副本.json", { exact: true })).toBeVisible();
});
