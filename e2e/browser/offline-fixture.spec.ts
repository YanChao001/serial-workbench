import { expect, test, type Page } from "@playwright/test";
import { repeatEnterAfterTab } from "./keyboard";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function mockNative(page: Page) {
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (typeof native !== "object" || native === null)
      throw new Error("Missing native bridge");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw new Error("Missing native invoke");
    const requests: unknown[] = [];
    const state: { requests: unknown[]; release?: () => void } = { requests };
    Reflect.set(window, "offlineFixtureTest", state);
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
        switch (Reflect.get(intent, "kind")) {
          case "create":
            if (requests.length === 1) {
              return new Promise<null>((resolve) => {
                state.release = () => resolve(null);
              });
            }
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
  expect(
    await page.evaluate(() => {
      const state: unknown = Reflect.get(window, "offlineFixtureTest");
      return state && typeof state === "object"
        ? Reflect.get(state, "requests")
        : undefined;
    }),
  ).toEqual([]);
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
  await page.waitForFunction(() => {
    const state: unknown = Reflect.get(window, "offlineFixtureTest");
    if (typeof state !== "object" || state === null) return false;
    const release: unknown = Reflect.get(state, "release");
    if (typeof release !== "function") return false;
    release();
    return true;
  });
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
  const calls: unknown = await page.evaluate(() => {
    const state: unknown = Reflect.get(window, "offlineFixtureTest");
    if (typeof state !== "object" || state === null)
      throw new Error("Missing fixture");
    return Reflect.get(state, "requests");
  });
  expect(calls).toHaveLength(2);
  const payload = Array.isArray(calls) && calls[0];
  expect(payload).toEqual({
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
