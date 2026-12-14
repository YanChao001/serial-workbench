/// <reference lib="dom" />
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

function scriptSnapshot(start: number) {
  const readyMs = performance.now() - start;
  const scripts = performance
    .getEntriesByType("resource")
    .filter(
      (item): item is PerformanceResourceTiming =>
        item instanceof PerformanceResourceTiming &&
        new URL(item.name).pathname.endsWith(".js") &&
        item.startTime >= start,
    )
    .map((item) => ({
      file: new URL(item.name).pathname.split("/").at(-1),
      bytes: item.decodedBodySize,
    }));
  return {
    readyMs,
    scripts,
    jsBytes: scripts.reduce((sum, item) => sum + item.bytes, 0),
  };
}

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
  const navigation = await page.evaluate(scriptSnapshot, 0);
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
    "command-actions-",
    "shortcut-reference-",
    "workbench-tools-",
    "workspace-editor-",
    "command-sequence-tool-",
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

test("connection parameters load without workspace and command editors", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.goto("./#/");
  const button = page.getByRole("button", {
    name: "Connection parameters",
    exact: true,
  });
  await button.click({ trial: true });
  const start = await page.evaluate(() => performance.now());
  await button.click();
  await expect(
    page.getByRole("combobox", { name: "Baud rate", exact: true }),
  ).toBeVisible();
  const record = await page.evaluate(scriptSnapshot, start);
  await writeFile(
    info.outputPath("parameters.json"),
    JSON.stringify(record, null, 2),
  );
  expect(
    record.scripts.some(({ file }) => file?.startsWith("workbench-tools-")),
  ).toBe(true);
  expect(
    record.scripts.filter(
      ({ file }) =>
        file?.startsWith("workspace-editor-") ||
        file?.startsWith("command-sequence-tool-"),
    ),
  ).toEqual([]);
});

for (const [name, chunk, trigger] of [
  ["Workspace", "workspace-editor", "Workspace"],
  ["Activity", "activity-panel", "Activity"],
  ["Logs", "workbench-log-panel", "Workspace menu"],
] as const) {
  test(`closing a loading ${name} dialog restores focus and allows reopening`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {});
    const { release, requests } = await holdWorkbenchChunk(page, chunk);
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
      await expect.poll(requests).toBe(1);
      await expect(dialog.getByRole("status")).toHaveText("Loading…");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
    } finally {
      release();
    }
    await open();
    if (name === "Workspace") {
      await expect(
        dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
      ).toBeVisible();
      return;
    }
    await expect(
      dialog.getByText(name === "Logs" ? "All modules" : "No tasks", {
        exact: true,
      }),
    ).toBeVisible();
  });
}
