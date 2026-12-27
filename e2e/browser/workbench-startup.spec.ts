/// <reference lib="dom" />
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";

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
    "manual-send-recording-",
    "command-sequence-inputs-",
    "command-sequence-model-",
    "command-actions-",
    "shortcut-reference-",
    "code-block-",
    "highlight-rule-controls-",
    "workbench-tools-",
    "transfer-panel-",
    "workspace-editor-",
    "command-sequence-tool-",
    "test-suite-tool-",
    "rule-trigger-tool-",
    "rule-trigger-model-",
    "metrics-panel-",
    "operation-panel-",
    "transfer-receipts-",
    "transfer-progress-",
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

test("manual recording opens on demand without dispatching a send", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const button = page.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  await button.click({ trial: true });
  const start = await page.evaluate(() => performance.now());
  await button.click();
  await expect(
    page.getByRole("button", { name: "Start recording", exact: true }),
  ).toBeEnabled();
  const record = await page.evaluate(scriptSnapshot, start);
  await writeFile(
    info.outputPath("manual-recording.json"),
    JSON.stringify(record, null, 2),
  );
  expect(
    record.scripts.filter(({ file }) =>
      file?.startsWith("manual-send-recording-"),
    ),
  ).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("manual recording can close during loading without losing focus or starting a recording", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  const { release, requests } = await holdWorkbenchChunk(
    page,
    "manual-send-recording",
  );
  const trigger = page.getByRole("button", {
    name: "Record manual sends",
    exact: true,
  });
  const option = page.getByRole("checkbox", {
    name: "Store sent bytes as input references",
  });
  try {
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    await expect(trigger).toBeEnabled();
    expect(requests()).toBe(0);
    await trigger.press("Enter");
    await expect.poll(requests).toBe(1);
    await expect(option).toBeFocused();
    await option.press("Space");
    await expect(option).toBeChecked();
    await expect(
      page.getByRole("status").filter({ hasText: "Loading…" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Start recording", exact: true }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  } finally {
    release();
  }
  await trigger.press("Enter");
  await expect(
    page.getByRole("button", { name: "Start recording", exact: true }),
  ).toBeEnabled();
  await expect(option).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Stop recording", exact: true }),
  ).toHaveCount(0);
  expect(requests()).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("manual recording recovers from an interrupted script download", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.route(
    "**/assets/manual-send-recording-*.js",
    (route) => route.abort(),
    { times: 1 },
  );
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Record manual sends", exact: true })
    .click();
  await expect(
    page.getByText("Couldn’t load manual recording.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start recording", exact: true }),
  ).toBeEnabled();
});

test("file transfer opens independently without selecting a file or sending", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  const item = page.getByRole("menuitem", {
    name: "File transfer",
    exact: true,
  });
  await item.click({ trial: true });
  const start = await page.evaluate(() => performance.now());
  await item.click();
  const dialog = page.getByRole("dialog", {
    name: "File transfer",
    exact: true,
  });
  await expect(
    dialog.getByRole("button", { name: "Select source file", exact: true }),
  ).toBeEnabled();
  const record = await page.evaluate(scriptSnapshot, start);
  await writeFile(
    info.outputPath("transfer.json"),
    JSON.stringify(record, null, 2),
  );
  expect(
    record.scripts.some(({ file }) => file?.startsWith("transfer-panel-")),
  ).toBe(true);
  expect(
    record.scripts.filter(
      ({ file }) =>
        file?.startsWith("workbench-tools-") ||
        file?.startsWith("manual-send-recording-") ||
        file?.startsWith("firmware-tool-"),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "transfer.file",
      ),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.filePickerCalls),
  ).toHaveLength(0);
});

test("connection parameters load without unrelated editors and automation panels", async ({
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
        file?.startsWith("transfer-panel-") ||
        file?.startsWith("capture-tools-") ||
        file?.startsWith("diagnostic-panel-") ||
        file?.startsWith("framing-tool-") ||
        file?.startsWith("manual-send-recording-") ||
        file?.startsWith("workspace-editor-") ||
        file?.startsWith("command-sequence-tool-") ||
        file?.startsWith("test-suite-tool-") ||
        file?.startsWith("rule-trigger-tool-"),
    ),
  ).toEqual([]);
});

for (const [name, chunk, trigger, editor] of [
  ["Workspace", "workspace-editor", "Workspace"],
  ["Activity", "activity-panel", "Activity"],
  ["Logs", "workbench-log-panel", "Workspace menu"],
  ["Tasks", "operation-panel", "Workspace menu"],
  ["Capture and replay tools", "capture-tools", "Capture and replay tools"],
  ["Troubleshooting", "diagnostic-panel", "Workspace menu"],
  [
    "Test suites",
    "test-suite-tool",
    "Workspace menu",
    "Test suite definition (JSON)",
  ],
  [
    "Rule triggers",
    "rule-trigger-tool",
    "Workspace menu",
    "Rule definition (JSON)",
  ],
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
      if (trigger === "Workspace menu")
        await page.getByRole("menuitem", { name, exact: true }).click();
    };
    try {
      await page.goto("./#/");
      if (editor)
        await page
          .getByRole("button", { name: "Open Virtual serial", exact: true })
          .click();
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
    expect(requests()).toBe(1);
    if (editor) {
      await expect(
        dialog.getByRole("textbox", { name: editor, exact: true }),
      ).toBeVisible();
      return;
    }
    if (name === "Capture and replay tools") {
      await expect(
        dialog.getByRole("tab", { name: "Playback and repair" }),
      ).toBeVisible();
      return;
    }
    if (name === "Troubleshooting") {
      await expect(
        dialog.getByRole("combobox", { name: "Problem to check" }),
      ).toBeVisible();
      return;
    }
    if (name === "Workspace") {
      await expect(
        dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
      ).toBeVisible();
      return;
    }
    if (name === "Activity") {
      await expect(dialog.getByRole("status")).toHaveText(
        en["workbench.emptyActivity"],
      );
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(button).toBeFocused();
      return;
    }
    await expect(
      dialog.getByText(
        name === "Logs" ? "All modules" : en["workbench.emptyTasks"],
        {
          exact: true,
        },
      ),
    ).toBeVisible();
  });
}
