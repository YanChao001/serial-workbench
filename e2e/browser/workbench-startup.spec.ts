/// <reference lib="dom" />
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("cold workbench opens a virtual port after loading its initial scripts", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {});
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const before = (await cdp.send("Performance.getMetrics")).metrics;
  await page.goto("./#/", { waitUntil: "commit" });
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await open.click({ trial: true });
  await expect(
    page.getByRole("textbox", { name: "Send draft", exact: true }),
  ).toBeEditable();
  const navigation = await page.evaluate(() => {
    const readyMs = performance.now();
    const scripts = performance
      .getEntriesByType("resource")
      .filter(
        (item): item is PerformanceResourceTiming =>
          item instanceof PerformanceResourceTiming &&
          new URL(item.name).pathname.endsWith(".js"),
      )
      .map(({ name, decodedBodySize }) => ({
        file: new URL(name).pathname.split("/").at(-1),
        bytes: decodedBodySize,
      }));
    return {
      readyMs,
      jsBytes: scripts.reduce((sum, item) => sum + item.bytes, 0),
      scripts,
    };
  });
  const after = (await cdp.send("Performance.getMetrics")).metrics;
  const elapsed = (name: string) => {
    const start = before.find((item) => item.name === name)?.value;
    const end = after.find((item) => item.name === name)?.value;
    return start === undefined || end === undefined
      ? undefined
      : (end - start) * 1000;
  };
  const compileMs = elapsed("V8CompileDuration");
  const record = {
    ...navigation,
    // Chromium 的部分构建只有累计脚本时长，不单独计入模块编译。
    compileMs: compileMs || null,
    scriptMs: elapsed("ScriptDuration"),
  };
  await writeFile(
    info.outputPath("cold-start.json"),
    JSON.stringify(record, null, 2),
  );
  const scripts = navigation.scripts.map(({ file }) => file);
  expect(navigation.jsBytes).toBeGreaterThan(0);
  expect(scripts.some((file) => file?.startsWith("host-validators-"))).toBe(
    true,
  );
  for (const group of ["workbench-notices-", "operation-progress-"]) {
    expect(scripts.filter((file) => file?.startsWith(group))).toHaveLength(1);
  }
  for (const tool of [
    "workbench-tools-",
    "metrics-panel-",
    "encoding-detection-",
    "protocol-fields-",
    "field-chart-model-",
    "stream-chart-selection-",
    "capture-tail-panel-",
    "replay-panel-",
    "replay-peer-panel-",
    "activity-panel-",
    "workbench-log-panel-",
    "send-history-tool-",
    "command-library-panel-",
    "tcp-connection-parameters-",
    "udp-connection-parameters-",
    "websocket-connection-parameters-",
    "rfc2217-connection-parameters-",
    "plugin-transport-parameters-",
  ]) {
    expect(
      scripts.some((file) => file?.startsWith(tool)),
      tool,
    ).toBe(false);
  }
  await open.click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
});

for (const [name, chunk, trigger] of [
  ["Activity", "activity-panel", "Activity"],
  ["Logs", "workbench-log-panel", "Workspace menu"],
] as const) {
  test(`closing a loading ${name} dialog restores focus and allows reopening`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {});
    let release!: () => void;
    const allowed = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**/assets/${chunk}-*.js`, async (route) => {
      await allowed;
      await route.continue();
    });
    const button = page.getByRole("button", { name: trigger, exact: true });
    const dialog = page.getByRole("dialog", { name, exact: true });
    const open = async () => {
      await button.click();
      if (name === "Logs")
        await page.getByRole("menuitem", { name, exact: true }).click();
    };
    try {
      await page.goto("./#/");
      await open();
      await expect(dialog.getByRole("status")).toHaveText("Loading…");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
    } finally {
      release();
    }
    await open();
    await expect(
      dialog.getByText(name === "Logs" ? "All modules" : "No tasks", {
        exact: true,
      }),
    ).toBeVisible();
  });
}
