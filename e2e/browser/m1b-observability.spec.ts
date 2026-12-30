/// <reference lib="dom" />
import { pasteLines } from "./automation-hex";
import { writeFile } from "node:fs/promises";
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { FileMetadata } from "@serial-workbench/contracts";
import {
  fixtureDevice,
  seedWorkbenchFixture,
  observations,
  publishSessionChange,
} from "./workbench.fixture";
import {
  session,
  verification,
} from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

const captureTarget = {
  reference: {
    hostId: "workbench-gui-host",
    kind: "file",
    id: "capture-target",
    revision: "3",
  },
  name: "explicit-ui-fixture.swb",
  mime: "application/octet-stream",
  length: "4096",
};
const metadata: FileMetadata = {
  fileRef: captureTarget.reference,
  purpose: "capture_target",
  length: "4096",
  fingerprint: "c".repeat(64),
};
const failures = new WeakMap<Page, string[]>();
const consoleRecords = new WeakMap<Page, { type: string; text: string }[]>();
test.beforeEach(async ({ page }) => {
  consoleRecords.set(page, []);
  const errors: string[] = [];
  failures.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    consoleRecords
      .get(page)
      ?.push({ type: message.type(), text: message.text() });
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.url().includes("/assets/") && response.status() >= 400)
      errors.push(`${response.status()} ${response.url()}`);
  });
});
test.afterEach(async ({ page }, info) => {
  const errors = failures.get(page) ?? [];
  const fixture = await page.evaluate(() => window.workbenchFixture);
  const record = info.outputPath("explicit-runtime-and-ipc.json");
  await writeFile(
    record,
    JSON.stringify(
      { errors, console: consoleRecords.get(page) ?? [], fixture },
      null,
      2,
    ),
  );
  await info.attach("explicit-ui-runtime-and-ipc", {
    path: record,
    contentType: "application/json",
  });
  expect(errors).toEqual([]);
  expect(fixture.unexpectedCommands).toEqual([]);
});
async function openSession(page: Page) {
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
}
async function openTool(page: Page, name: string, fromMenu = false) {
  const trigger = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  const direct = page.getByRole("button", { name, exact: true });
  if (!fromMenu && (await direct.isVisible())) await direct.click();
  else {
    await trigger.focus();
    await trigger.press("ArrowDown");
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const dialog = page.getByRole("dialog", { name, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}
function metricValue(region: Locator, label: string) {
  return region
    .getByText(label, { exact: true })
    .locator("..")
    .locator("dd")
    .first();
}
async function workbenchRectangles(page: Page) {
  return page.evaluate(() =>
    [
      ".workbench-stream-log",
      ".workbench-draft-frame",
      ".workbench-send-button",
    ].map((selector) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`Missing layout region ${selector}`);
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}
async function scan(page: Page, selector: string, info: TestInfo) {
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const record = info.outputPath("accessibility.json");
  await writeFile(record, JSON.stringify(result, null, 2));
  await info.attach("accessibility", {
    path: record,
    contentType: "application/json",
  });
  expect(result.violations).toEqual([]);
}

test("terminal typography exposes four searchable controls and keyboard edits reach the sender without changing global typography", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, { currentPage: "settings", theme: "light" });
  await page.goto("./#/settings");
  const search = page.getByRole("searchbox", {
    name: "Search settings",
    exact: true,
  });
  await search.fill("terminal ligatures");
  await expect(
    page.getByRole("dialog", { name: "Search settings", exact: true }),
  ).toContainText("Terminal typography");
  await search.press("Enter");
  const group = page.locator("#settings-terminalTypography");
  await expect(group).toBeFocused();
  const family = group.getByRole("textbox", {
    name: "Terminal font family",
    exact: true,
  });
  const size = group.getByRole("spinbutton", {
    name: "Terminal font size (px)",
    exact: true,
  });
  const line = group.getByRole("spinbutton", {
    name: "Terminal line height (%)",
    exact: true,
  });
  const ligatures = group.getByRole("switch", {
    name: "Terminal ligatures",
    exact: true,
  });
  await expect(family).toHaveValue("ui-monospace");
  await expect(size).toHaveValue("14");
  await expect(line).toHaveValue("150");
  await expect(ligatures).not.toBeChecked();
  await family.fill("monospace");
  await family.press("Enter");
  await size.fill("20");
  await size.press("Enter");
  await line.fill("175");
  await line.press("Enter");
  await ligatures.focus();
  await ligatures.press("Space");
  await expect(ligatures).toBeChecked();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.settingsWrites.at(-1)?.terminal.typography,
      ),
    )
    .toEqual({
      fontFamily: "monospace",
      fontSize: 20,
      lineHeightPercent: 175,
      ligatures: true,
    });
  await size.fill("7");
  await size.press("Enter");
  await expect(size).toHaveAttribute("aria-invalid", "true");
  await expect(
    group.getByRole("button", {
      name: "Apply terminal typography",
      exact: true,
    }),
  ).toBeDisabled();
  await group
    .getByRole("button", { name: "Revert terminal typography", exact: true })
    .click();
  await expect(size).toHaveValue("20");
  await group.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("terminal-typography-880-light.png"),
  });
  await scan(page, "#settings-terminalTypography", info);
  await page
    .locator("#app-sidebar-navigation")
    .getByRole("link", { name: "Send & Receive", exact: true })
    .click();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(draft).toHaveCSS("font-family", "monospace");
  await expect(draft).toHaveCSS("font-size", "20px");
  await expect(draft).toHaveCSS("line-height", "35px");
  await expect(draft).toHaveCSS("font-variant-ligatures", "normal");
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "md");
});

test("Chinese terminal typography keeps the four fixed control labels in a large dark image window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    theme: "dark",
    language: "zh",
  });
  await page.goto("./#/settings");
  const group = page.locator("#settings-terminalTypography");
  await expect(
    group.getByRole("textbox", {
      name: "\u7ec8\u7aef\u5b57\u4f53",
      exact: true,
    }),
  ).toBeEditable();
  await expect(
    group.getByRole("spinbutton", {
      name: "\u7ec8\u7aef\u5b57\u53f7\uff08px\uff09",
      exact: true,
    }),
  ).toBeEditable();
  await expect(
    group.getByRole("spinbutton", {
      name: "\u7ec8\u7aef\u884c\u9ad8\uff08%\uff09",
      exact: true,
    }),
  ).toBeEditable();
  await expect(
    group.getByRole("switch", {
      name: "\u7ec8\u7aef\u8fde\u5b57",
      exact: true,
    }),
  ).toBeEnabled();
  await group.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("terminal-typography-1280-zh-dark.png"),
  });
  await scan(page, "#settings-terminalTypography", info);
});

for (const readOnly of [false, true])
  test(`explicit input samples are reads while output controls follow readOnly=${readOnly}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 880, height: 600 });
    await seedWorkbenchFixture(page, { theme: "dark", observations, readOnly });
    await openSession(page);
    let trigger = page.getByRole("button", {
      name: /^Connection parameters/,
    });
    await trigger.focus();
    await trigger.press("Enter");
    let dialog = page.getByRole("dialog", {
      name: "Connection parameters",
      exact: true,
    });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.queryInputs.filter(
              (query) => query.actionId === "session.inputs",
            ).length,
        ),
      )
      .toBe(0);
    await dialog.press("Escape");
    trigger = page.getByRole("button", {
      name: "Control lines and receipts",
      exact: true,
    });
    await trigger.click();
    dialog = page.getByRole("dialog", {
      name: "Control lines and receipts",
      exact: true,
    });
    const inputs = dialog.getByRole("region", {
      name: "Actual input samples",
      exact: true,
    });
    await expect(inputs.getByRole("columnheader")).toHaveText([
      "Signal",
      "CTS",
      "DSR",
      "RI",
      "CD",
    ]);
    const status = inputs
      .getByRole("row", { name: /^Status/ })
      .getByRole("cell");
    const changes = inputs
      .getByRole("row", { name: /^Changes/ })
      .getByRole("cell");
    await expect(status).toHaveText(["On", "Off", "On", "Off"]);
    await expect(status.first()).toHaveAccessibleName("On");
    const timestamp = "2026-11-08T12:00:01Z";
    const sampledAt = inputs.getByLabel("Sampled at", { exact: true });
    await expect(sampledAt).toHaveAttribute("datetime", timestamp);
    await expect(sampledAt).toHaveText(
      await page.evaluate(
        (value) =>
          new Date(value).toLocaleTimeString(undefined, {
            hourCycle: "h23",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            fractionalSecondDigits: 3,
          }),
        timestamp,
      ),
    );
    const detailsTrigger = inputs.getByRole("button", {
      name: "View details",
      exact: true,
    });
    await detailsTrigger.click();
    const details = page.getByRole("textbox", {
      name: "Actual input samples",
      exact: true,
    });
    await expect(details).toHaveValue(
      JSON.stringify(observations.inputs, null, 2),
    );
    await expect(details).not.toBeEditable();
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(detailsTrigger).toBeFocused();
    // Returning from the Popover can reveal its icon's keyboard tooltip. Move
    // through the real Tab order and verify that layer is gone before testing
    // the owning dialog's Escape and return-focus behavior.
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("button", {
        name: en["workbench.closeView"],
        exact: true,
      }),
    ).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    if (readOnly)
      await expect(
        dialog.getByRole("button", { name: "DTR on", exact: true }),
      ).toBeDisabled();
    else
      await expect(
        dialog.getByRole("button", { name: "DTR on", exact: true }),
      ).toBeEnabled();
    await expect(
      inputs.getByRole("button", { name: "Refresh inputs", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.queryInputs.filter(
              (q) => q.actionId === "session.inputs",
            ).length,
        ),
      )
      .toBeGreaterThanOrEqual(2);
    await expect(changes).toHaveText(["0", "0", "0", "0"]);
    if (observations.inputs === "unsupported")
      throw new Error("Expected modem inputs");
    await page.evaluate((sample) => {
      window.workbenchFixture.sessionInputSample = {
        ...sample,
        sampledMonoNs: "623456789",
        cts: false,
        cd: true,
      };
    }, observations.inputs);
    await expect(changes).toHaveText(["1", "0", "0", "1"]);
    await expect(status).toHaveText(["Off", "Off", "On", "On"]);
    const requests = await page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        (q) => q.actionId === "session.inputs",
      ),
    );
    for (const request of requests)
      expect(request.target).toEqual({
        hostId: "workbench-gui-host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      });
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (c) => c.actionId === "session.control",
        ),
      ),
    ).toEqual([]);
    await inputs.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`inputs-readonly-${readOnly}.png`),
    });
    if (!readOnly) {
      const receipts = dialog.getByRole("region", {
        name: en["workbench.tools.lastLineReceipts"],
      });
      await dialog.getByRole("button", { name: "DTR on", exact: true }).click();
      await expect(receipts).toContainText(
        "DTR · Requested: On · Effective: On · Confirmed",
      );
      await dialog
        .getByRole("button", { name: "RTS off", exact: true })
        .click();
      await expect(receipts).toContainText(
        "RTS · Requested: Off · Effective: Off · Confirmed",
      );
      await expect(receipts).toContainText("DTR · Requested: On");
      await dialog
        .getByRole("button", { name: "DTR off", exact: true })
        .click();
      await expect(receipts).toContainText(
        "DTR · Requested: Off · Effective: Off · Confirmed",
      );
      await expect(receipts).not.toContainText("DTR · Requested: On");
      await expect(receipts).toContainText("RTS · Requested: Off");
      await dialog.screenshot({ path: info.outputPath("line-receipts.png") });
    }
    await scan(page, '[role="dialog"]', info);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

for (const zh of [true, false])
  test(`manual outputs identify the managed line and keep an opposite confirmed value visible (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const { dialog, words } = await openSampleControls(page, zh, false);
    await page.setViewportSize({ width: zh ? 360 : 880, height: 600 });
    const dtr = dialog.getByRole("button", {
      name: words["workbench.tools.dtrOn"],
      exact: true,
    });
    const rts = dialog.getByRole("button", {
      name: words["workbench.tools.rtsOn"],
      exact: true,
    });
    const controls = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((c) => c.actionId === "session.control")
          .map((c) => c.params),
      );
    await publishSessionChange(page, 2, {
      configuration: { ...session().configuration, flowControl: "dsrDtr" },
    });
    await expect(dtr).toBeDisabled();
    await expect(rts).toBeEnabled();
    await expect(dtr).toHaveAccessibleDescription(/DSR\/DTR/);
    await expect(rts).toHaveAccessibleDescription("");
    await publishSessionChange(page, 3, {
      configuration: { ...session().configuration, flowControl: "rtsCts" },
    });
    await expect(rts).toBeDisabled();
    await expect(dtr).toBeEnabled();
    await expect(rts).toHaveAccessibleDescription(/RTS\/CTS/);
    await expect(dtr).toHaveAccessibleDescription("");
    expect(await controls()).toEqual([]);
    await page.evaluate(() => {
      window.workbenchFixture.controlReadback = false;
    });
    await dtr.focus();
    await page.keyboard.down("Enter");
    const receipts = dialog.getByRole("region", {
      name: words["workbench.tools.lastLineReceipts"],
    });
    await expect(receipts).toContainText(
      words["workbench.tools.controlMismatch"],
    );
    await expect(receipts).toContainText(words["workbench.tools.off"]);
    await expect(dtr).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const alert = page
      .getByRole("alert")
      .filter({ hasText: words["workbench.tools.rejected"] });
    await expect(alert).toContainText(words["workbench.tools.dtrOn"]);
    await expect(alert).toContainText(words["workbench.tools.off"]);
    await expect(alert).not.toContainText(
      words["workbench.tools.controlMismatch"],
    );
    await dialog.screenshot({ path: info.outputPath("managed-output.png") });
    await dialog.getByRole("tab").last().click();
    await expect(
      dialog.getByLabel(words["workbench.tools.controlReceipt"], {
        exact: true,
      }),
    ).toContainText(words["workbench.tools.controlMismatch"]);
    expect(await controls()).toEqual([{ line: "dtr", value: true }]);
  });

test("control lines require a fresh Enter after leaving the duration field", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { observations });
  await openSession(page);
  const panel = await openTool(page, "Control lines and receipts");
  const duration = panel.getByLabel(en["workbench.tools.breakDuration"], {
    exact: true,
  });
  const pulse = panel.getByRole("button", {
    name: en["workbench.tools.finiteBreak"],
  });
  const rts = panel.getByRole("button", { name: "RTS off", exact: true });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((c) =>
          ["session.break", "session.control"].includes(c.actionId),
        )
        .map((c) => c.params),
    );
  await expect(pulse).toBeEnabled();
  await panel.screenshot({ path: test.info().outputPath("controls-wide.png") });
  await expect(panel).toContainText("Virtual serial");
  await expect(panel).toContainText(
    "Host workbench-gui-host · Session session · Epoch 1",
  );
  expect(
    await pulse.evaluate((button) =>
      button.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
  ).toBe(false);
  await duration.fill("0");
  await expect(pulse).toBeDisabled();
  await expect(duration).toHaveAccessibleDescription(/1.*2147483647/);
  await duration.fill("100");
  await expect(pulse).toBeEnabled();
  await duration.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.press("Tab");
  await expect(pulse).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await calls()).toEqual([]);
  await duration.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.press("Shift+Tab");
  await expect(rts).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await calls()).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(calls).toEqual([{ line: "rts", value: false }]);
  await expect(
    panel.getByRole("region", { name: en["workbench.tools.lastLineReceipts"] }),
  ).toContainText("RTS · Requested: Off");
  await expect(rts).toBeFocused();
});

test("Chinese queue review keeps the scope distinct from direction on a narrow screen", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    observations,
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  const tool = page.getByRole("button", { name: "控制线与回执", exact: true });
  await expect(tool).toBeEnabled();
  await tool.click();
  await page.setViewportSize({ width: 360, height: 580 });
  const panel = page.getByRole("dialog", { name: "控制线与回执" });
  await expect(panel.getByRole("combobox", { name: "清理方向" })).toContainText(
    "双向",
  );
  await expect(panel.getByRole("combobox", { name: "清理范围" })).toContainText(
    "应用 + 驱动",
  );
  const trigger = panel.getByRole("button", { name: "清理队列" });
  await panel.screenshot({ path: info.outputPath("controls-narrow.png") });
  await trigger.focus();
  await expect(trigger).toBeInViewport();
  const observe = panel.getByRole("button", {
    name: zhCN["workbench.tools.osQueueWait"],
  });
  await expect(observe).toBeVisible();
  const [purgeBox, observeBox] = await Promise.all([
    trigger.boundingBox(),
    observe.boundingBox(),
  ]);
  expect(observeBox!.y - purgeBox!.y - purgeBox!.height).toBeGreaterThanOrEqual(
    8,
  );
  await expect(panel.getByRole("tab", { name: /回执/ })).toBeInViewport({
    ratio: 1,
  });
  await panel.screenshot({ path: info.outputPath("controls-queues.png") });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "清理队列中的数据？" });
  await expect(dialog).toContainText("RX + TX · 应用 + 驱动");
  await expect(dialog).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  const cancel = dialog.getByRole("button", { name: "取消", exact: true });
  await expect(cancel).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("purge-zh.png") });
  await scan(page, '[role="dialog"][data-state="open"]', info);
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.purge",
      ),
    ),
  ).toEqual([]);
});

async function delayPurge(page: Page) {
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.purgeGate = new Promise<void>((done) => {
      fixture.releasePurge = done;
    });
  });
}

test("purging queues preserves the receipt tab when a late result arrives", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { observations });
  await openSession(page);
  const panel = await openTool(page, "Control lines and receipts");
  await delayPurge(page);
  await panel
    .getByRole("button", { name: "Purge queues", exact: true })
    .click();
  const review = page.getByRole("dialog", { name: "Purge queued data?" });
  await review
    .getByRole("button", { name: "Purge queues", exact: true })
    .click();
  await expect(review).toBeHidden();
  const receipts = panel.getByRole("tab", { name: /^Receipt/ });
  await receipts.click();
  await expect(receipts).toBeFocused();
  await page.evaluate(() => {
    window.workbenchFixture.releasePurge?.();
  });
  await expect(panel).toContainText(
    "The driver did not report the discarded byte range.",
  );
  await expect(receipts).toBeFocused();
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          (c) => c.actionId === "session.purge",
        ).length,
    ),
  ).toBe(1);
});

test("idle parameters identify twin devices before opening a port", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
  });
  await page.goto("./#/");
  const trigger = page.getByRole("button", {
    name: zhCN["workbench.tools.parameters"],
    exact: true,
  });
  await trigger.click();
  const panel = page.getByRole("dialog", {
    name: zhCN["workbench.tools.parameters"],
    exact: true,
  });
  await expect(panel).toContainText("Virtual serial · device");
  await page.setViewportSize({ width: 380, height: 465 });
  await expect(
    panel.getByText("Virtual serial · device", { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("parameters-idle-zh.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) =>
          c.actionId === "session.open" || c.actionId === "session.configure",
      ),
    ),
  ).toEqual([]);
});

async function openTwinSession(page: Page) {
  await seedWorkbenchFixture(page, {
    observations,
    watchSessionChanges: true,
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial · device", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial · device", selected: true }),
  ).toBeVisible();
}

test("purging queues drops a held confirmation when the same port reopens", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Control lines and receipts");
  await page.setViewportSize({ width: 420, height: 540 });
  const purge = panel.getByRole("button", {
    name: "Purge queues",
    exact: true,
  });
  await purge.click();
  const review = page.getByRole("dialog", { name: "Purge queued data?" });
  const confirm = review.getByRole("button", {
    name: "Purge queues",
    exact: true,
  });
  await confirm.focus();
  await page.keyboard.down("Space");
  if (observations.inputs === "unsupported")
    throw new Error("Missing input samples");
  await publishSessionChange(
    page,
    2,
    { sessionEpoch: "2" },
    {
      ...observations.inputs,
      sessionEpoch: "2",
      cts: false,
      sampledAt: "2026-11-08T12:00:02Z",
      sampledMonoNs: "1123456789",
    },
  );
  await expect(review).toBeHidden();
  await page.keyboard.up("Space");
  await expect(panel).toContainText("Virtual serial · device");
  await expect(panel).toContainText("Epoch 2");
  await expect(
    panel
      .getByRole("region", { name: "Actual input samples", exact: true })
      .getByRole("row", { name: /^Status/ })
      .getByRole("cell"),
  ).toHaveText(["Off", "Off", "On", "Off"]);
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await panel.screenshot({ path: info.outputPath("purge-new-epoch.png") });
  await purge.click();
  await expect(
    review.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(purge).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.purge",
      ),
    ),
  ).toEqual([]);
});

test("twin devices invalidate queue review even when the session number and epoch stay the same", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Control lines and receipts");
  await page.setViewportSize({ width: 420, height: 540 });
  const purge = panel.getByRole("button", {
    name: "Purge queues",
    exact: true,
  });
  await expect(purge).toBeEnabled();
  await panel.screenshot({ path: info.outputPath("controls-twin.png") });
  await expect(panel).toContainText("Virtual serial · device");
  await purge.click();
  const review = page.getByRole("dialog", { name: "Purge queued data?" });
  await expect(
    review.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await review.screenshot({ path: info.outputPath("purge-twin.png") });
  await expect(review).toContainText("Virtual serial · device");
  await publishSessionChange(page, 2, { deviceId: "peer" });
  await expect(review).toBeHidden();
  await expect(panel).toContainText("Virtual serial · peer");
  await expect
    .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await publishSessionChange(page, 3);
  await expect(panel).toContainText("Virtual serial · device");
  await expect(review).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.purge",
      ),
    ),
  ).toEqual([]);
});

async function holdConfigurationCheck(page: Page, panel: Locator) {
  const baud = panel.getByRole("combobox", { name: "Baud rate" });
  await baud.fill("57600");
  const apply = panel.getByRole("button", { name: "Apply configuration" });
  await expect(apply).toBeEnabled();
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    const gate = new Promise<void>((resolve) => {
      fixture.releaseConfigureCheck = () => {
        delete fixture.holdConfigureCheck;
        delete fixture.releaseConfigureCheck;
        resolve();
      };
    });
    fixture.holdConfigureCheck = () => gate;
  });
  const count = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          (query) =>
            query.actionId === "action.check" &&
            query.params.actionId === "session.configure",
        ).length,
    );
  const before = await count();
  await apply.click();
  await expect.poll(count).toBeGreaterThan(before);
  return {
    baud,
    apply,
    release: () =>
      page.evaluate(() => window.workbenchFixture.releaseConfigureCheck?.()),
    calls: () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations.filter((c) =>
          ["session.configure", "operation.cancel", "session.tx"].includes(
            c.actionId,
          ),
        ),
      ),
  };
}

test("leaving an online configuration check cannot submit behind the draft prompt", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Connection parameters");
  const check = await holdConfigurationCheck(page, panel);
  await panel.screenshot({
    path: info.outputPath("checking-configuration.png"),
  });
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("dialog", {
    name: en["lifecycle.title"],
    exact: true,
  });
  await expect(prompt).toBeVisible();
  await check.release();
  await expect(
    prompt.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(prompt).toBeHidden();
  await expect(check.baud).toHaveValue("57600");
  await expect(check.apply).toBeEnabled();
  expect(await check.calls()).toEqual([]);
});

test("stop an online configuration check or revise the draft without writing", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Connection parameters");
  const stop = panel.getByRole("button", {
    name: en["workbench.stopWaiting"],
    exact: true,
  });
  await page.setViewportSize({ width: 380, height: 425 });
  const check = await holdConfigurationCheck(page, panel);
  await expect(stop).toHaveAccessibleDescription(
    en["workbench.tools.checkingConfiguration"],
  );
  await expect(stop).toBeFocused();
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(check.apply).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("checking-narrow.png") });
  await stop.press("Enter");
  await expect(check.apply).toBeFocused();
  await expect(check.baud).toHaveValue("57600");
  await check.release();
  const edited = await holdConfigurationCheck(page, panel);
  await expect(stop).toBeVisible();
  await edited.baud.fill("19200");
  await expect(stop).toBeHidden();
  await edited.release();
  await expect(edited.apply).toBeEnabled();
  await expect(edited.baud).toBeFocused();
  await expect(edited.baud).toHaveValue("19200");
  expect(await edited.calls()).toEqual([]);
});

test("online configuration check ends at submission and later edits stay local", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Connection parameters");
  const check = await holdConfigurationCheck(page, panel);
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.configurationReply = new Promise<void>((resolve) => {
      fixture.releaseConfigurationReply = resolve;
    });
  });
  await check.release();
  await expect.poll(check.calls).toEqual([
    expect.objectContaining({
      actionId: "session.configure",
      params: expect.objectContaining({
        requested: expect.objectContaining({ baudRate: "57600" }),
      }),
    }),
  ]);
  await expect(
    panel.getByRole("button", { name: en["workbench.stopWaiting"] }),
  ).toHaveCount(0);
  const submitted = panel.getByText(
    en["workbench.tools.applyingConfiguration"],
  );
  await expect(submitted).toBeVisible();
  await check.baud.fill("38400");
  await expect(submitted).toContainText("Baud rate 57600");
  await expect(check.apply).toBeDisabled();
  await panel.screenshot({
    path: info.outputPath("configuration-submitted.png"),
  });
  await page.evaluate(() =>
    window.workbenchFixture.releaseConfigurationReply?.(),
  );
  await expect(submitted).toBeHidden();
  await expect(check.baud).toBeFocused();
  await expect(check.baud).toHaveValue("38400");
  await expect(check.apply).toBeEnabled();
  expect(await check.calls()).toHaveLength(1);
});

test("online configuration check expires on a switch between twin devices", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Connection parameters");
  const check = await holdConfigurationCheck(page, panel);
  await publishSessionChange(page, 2, { deviceId: "peer" });
  await expect(panel).toContainText("Virtual serial · peer");
  await expect(check.baud).toHaveValue("115200");
  await check.baud.fill("38400");
  await check.release();
  await expect(check.baud).toBeFocused();
  await expect(check.apply).toBeEnabled();
  await panel.screenshot({ path: info.outputPath("configuration-peer.png") });
  await publishSessionChange(page, 3);
  await expect(panel).toContainText("Virtual serial · device");
  await expect(check.baud).toHaveValue("57600");
  await expect(check.apply).toBeEnabled();
  expect(await check.calls()).toEqual([]);
});

test("twin devices keep unsaved serial settings with their own target", async ({
  page,
}, info) => {
  await openTwinSession(page);
  const panel = await openTool(page, "Connection parameters");
  const baud = panel.getByRole("combobox", { name: "Baud rate" });
  await baud.fill("57600");
  await expect(
    panel.getByRole("button", { name: "Apply configuration" }),
  ).toBeEnabled();
  await panel.screenshot({ path: info.outputPath("parameters-twin.png") });
  await expect(panel).toContainText("Virtual serial · device");
  await publishSessionChange(page, 2, { deviceId: "peer" });
  await expect(panel).toContainText("Virtual serial · peer");
  await expect(baud).toHaveValue("115200");
  await expect(
    panel.getByRole("button", { name: "Apply configuration" }),
  ).toBeDisabled();
  await expect(
    panel.getByText("Unapplied changes on other devices: device"),
  ).toBeVisible();
  await panel.screenshot({ path: info.outputPath("parameters-other.png") });
  await expect
    .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("Escape");
  const review = page.getByRole("dialog", {
    name: en["lifecycle.title"],
    exact: true,
  });
  await expect(review).toContainText("Connection configuration · device");
  await expect(
    review.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  await publishSessionChange(page, 3);
  await expect(panel).toContainText("Virtual serial · device");
  await expect(baud).toHaveValue("57600");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.configure",
      ),
    ),
  ).toEqual([]);
});

test("purging queues binds confirmation to the selected port, scope and revision", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { observations, watchSessionChanges: true });
  await openSession(page);
  const panel = await openTool(page, "Control lines and receipts");
  const purge = panel.getByRole("button", {
    name: "Purge queues",
    exact: true,
  });
  const review = page.getByRole("dialog", { name: "Purge queued data?" });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((c) => c.actionId === "session.purge")
        .map(({ params, expectedRevision }) => ({ params, expectedRevision })),
    );
  await expect(purge).toBeEnabled();
  await purge.focus();
  await page.keyboard.down("Enter");
  await expect(review).toBeVisible({ timeout: 3000 });
  await expect(review).toContainText("Virtual serial");
  await expect(review).toContainText("RX + TX");
  await expect(review).toContainText("Application + Driver");
  await expect(
    review.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    review.getByRole("button", { name: "Purge queues", exact: true }),
  ).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(review).toBeVisible();
  expect(await calls()).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(purge).toBeFocused();
  await purge.click();
  await expect(review).toBeVisible();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(review).toBeHidden();
  await expect(purge).toBeDisabled();
  await publishSessionChange(page, 3);
  await expect(purge).toBeEnabled();
  await expect(review).toBeHidden();
  expect(await calls()).toEqual([]);
  await panel.getByRole("combobox", { name: "Purge direction" }).click();
  await page.getByRole("option", { name: "TX", exact: true }).click();
  await panel.getByRole("combobox", { name: "Purge scope" }).click();
  await page.getByRole("option", { name: "Driver", exact: true }).click();
  await purge.click();
  await expect(review).toContainText("TX");
  await expect(review).toContainText("Driver");
  await expect(review).not.toContainText("Application + Driver");
  await delayPurge(page);
  await review.screenshot({ path: info.outputPath("purge-driver.png") });
  await scan(page, '[role="dialog"][data-state="open"]', info);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(review).toBeHidden();
  await expect
    .poll(calls)
    .toEqual([
      { params: { direction: "tx", scope: "driver" }, expectedRevision: "3" },
    ]);
  await expect(purge).toBeDisabled();
  await expect(panel.getByRole("tabpanel")).toBeFocused();
  await page.evaluate(() => {
    window.workbenchFixture.releasePurge?.();
  });
  await expect(purge).toBeFocused();
  await panel.getByRole("tab", { name: /^Receipt/ }).click();
  await expect(panel).toContainText(
    "The driver did not report the discarded byte range.",
  );
});

async function waitControl(page: Page, state: "running" | "cancel_requested") {
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.controlOperation?.state),
    )
    .toBe(state);
}
async function settleWait(
  page: Page,
  outcome: "boundary" | "timeout" | "cancel" | "drain" | "unknown",
) {
  await page.evaluate((outcome) => {
    const fixture = window.workbenchFixture;
    const op = fixture.controlOperation;
    const request = fixture.invocations.find(
      (call) => call.requestId === op?.requestId,
    );
    if (!op || !request || !["running", "cancel_requested"].includes(op.state))
      throw Error("Missing pending wait");
    const anchor = request.params.throughOperationId;
    const isDrain = op.actionId === "tx.drain";
    if (
      isDrain !== (outcome === "drain" || outcome === "unknown") ||
      (!isDrain && typeof anchor !== "string")
    )
      throw Error("Wrong pending wait");
    fixture.controlOperation = {
      ...op,
      revision: "3",
      state:
        outcome === "timeout"
          ? "failed"
          : outcome === "unknown"
            ? "unknown"
            : outcome === "cancel"
              ? "cancelled"
              : "succeeded",
      result:
        outcome === "timeout"
          ? undefined
          : isDrain
            ? {
                kind: "drained",
                value: {
                  status: outcome === "unknown" ? "unknown" : "confirmed",
                },
              }
            : {
                kind: "boundary",
                value: { throughOperationId: String(anchor) },
              },
      error:
        outcome === "timeout" || outcome === "unknown"
          ? {
              code: outcome === "timeout" ? "QUEUE_TIMEOUT" : "WRITE_TIMEOUT",
              message: "controlled wait expired",
              retryable: false,
            }
          : undefined,
    };
  }, outcome);
}

for (const zh of [true, false])
  test(`session receipt history separates repeated controls and restores keyboard focus (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const { words, dialog } = await openSampleControls(page, zh, false);
    await page.setViewportSize({ width: zh ? 360 : 880, height: 600 });
    const history = dialog.getByRole("tab").last();
    await history.click();
    const list = dialog.getByRole("region", {
      name: words["workbench.tools.receipt"],
      exact: true,
    });
    await expect(list).toHaveText(words["workbench.tools.emptyReceipts"]);
    await dialog.screenshot({ path: info.outputPath("receipt-empty.png") });
    await dialog.getByRole("tab").first().click();
    for (let i = 0; i < 13; ++i) {
      const key =
        i === 0
          ? "workbench.tools.rtsOff"
          : i % 2
            ? "workbench.tools.dtrOn"
            : "workbench.tools.dtrOff";
      const button = dialog.getByRole("button", {
        name: words[key],
        exact: true,
      });
      await button.click();
      await expect(button).toBeEnabled();
    }
    const before = await page.evaluate(
      () => window.workbenchFixture.invocations.length,
    );
    const recent = dialog.getByRole("combobox", {
      name: words["workbench.tools.recentQueue"],
    });
    await recent.press("Enter");
    const options = page.getByRole("option");
    await expect(options).toHaveCount(12);
    await expect(options.first()).toContainText("line-" + before);
    await page.keyboard.press("Escape");
    await history.click();
    await expect(history).toContainText("13");
    const items = list.getByRole("article");
    await expect(items).toHaveCount(12);
    await expect(items.first()).toContainText("DTR");
    await expect(items.first().locator("time")).toHaveAttribute(
      "datetime",
      /01\.300Z$/,
    );
    await expect(list).not.toContainText("RTS");
    const expand = list.getByRole("button", {
      name: words["workbench.tools.showEarlierReceipts"],
    });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await dialog.screenshot({ path: info.outputPath("receipt-recent.png") });
    const trigger = items.first().getByRole("button");
    await trigger.focus();
    await trigger.press("Enter");
    const label = await trigger.getAttribute("aria-label");
    expect(label).toContain(words["common.details"]);
    expect(label).toContain(".300");
    const detail = page.getByRole("dialog", { name: label!, exact: true });
    await expect(detail).toBeVisible();
    await expect(detail.locator("time").first()).toContainText(".300");
    await expect(detail).toContainText("DTR");
    await expect(detail).toContainText(words["workbench.tools.off"]);
    await page.screenshot({ path: info.outputPath("receipt-details.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expand.press("Enter");
    const collapse = list.getByRole("button", {
      name: words["workbench.tools.hideEarlierReceipts"],
    });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await expect(collapse).toBeFocused();
    await expect(items).toHaveCount(13);
    await expect(items.last()).toContainText("RTS");
    await items.last().getByRole("button").focus();
    await expect(items.last()).toBeInViewport();
    await dialog.screenshot({ path: info.outputPath("receipt-earlier.png") });
    await collapse.press("Space");
    await expect(expand).toBeFocused();
    await expect(items).toHaveCount(12);
    expect(
      await list.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await scan(page, '[data-panel-id="session-controls"]', info);
    expect(
      await page.evaluate(() => window.workbenchFixture.invocations.length),
    ).toBe(before);
  });

for (const zh of [false, true])
  test(`application queue wait cancels only its own wait in a read-only session (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const { words, dialog } = await openSampleControls(page, zh);
    await page.setViewportSize({ width: zh ? 360 : 880, height: 600 });
    const anchor = dialog.getByLabel(
      words["workbench.tools.throughOperation"],
      { exact: true },
    );
    const start = dialog.getByRole("button", {
      name: words["workbench.tools.waitBoundary"],
      exact: true,
    });
    const drain = dialog.getByRole("button", {
      name: words["workbench.tools.drain"],
      exact: true,
    });
    await expect(dialog).toContainText(words["workbench.readOnly"]);
    await expect(
      dialog.getByText(words["workbench.readOnly"], { exact: true }),
    ).toHaveCount(0);
    await anchor.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("application-wait.png") });
    await expect(drain).toBeDisabled();
    await expect(start).toBeDisabled();
    await expect(anchor).toBeEditable();
    const queue = dialog.getByRole("group", {
      name: words["workbench.tools.waitBoundary"],
      exact: true,
    });
    const duration = queue.getByLabel(words["workbench.tools.queueWaitMs"]);
    await anchor.fill("bad id");
    await expect(anchor).toHaveAttribute("aria-invalid", "true");
    await expect(anchor).toHaveAccessibleDescription(
      words["workbench.tools.invalidBoundaryId"],
    );
    await expect(start).toBeDisabled();
    await anchor.fill("  transmit-9  ");
    await duration.fill("2147483648");
    await expect(duration).toHaveAttribute("aria-invalid", "true");
    await expect(start).toBeDisabled();
    await duration.fill("1250");
    await expect(start).toBeEnabled();
    await expect(start).toHaveAccessibleDescription(
      words["workbench.tools.boundaryHint"],
    );
    const before = await page.evaluate(
      () => window.workbenchFixture.invocations.length,
    );
    await start.focus();
    await page.keyboard.down("Enter");
    await waitControl(page, "running");
    const stop = dialog.getByRole("button", {
      name: words["workbench.tools.cancelBoundary"],
      exact: true,
    });
    await expect(stop).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(stop).toBeEnabled();
    await expect(anchor).toBeDisabled();
    await stop.press("Enter");
    await waitControl(page, "cancel_requested");
    await expect(stop).toBeDisabled();
    await expect(start).toBeDisabled();
    await expect(
      dialog.getByText(words["workbench.tools.cancelWaitPending"]),
    ).toBeInViewport();
    await dialog.screenshot({ path: info.outputPath("wait-cancelling.png") });
    const { calls, waitId } = await page.evaluate(
      (index) => ({
        calls: window.workbenchFixture.invocations.slice(index),
        waitId: window.workbenchFixture.controlOperation?.operationId,
      }),
      before,
    );
    expect(calls.map((c) => c.actionId)).toEqual([
      "tx.waitBoundary",
      "operation.cancel",
    ]);
    expect(calls[0]?.params).toEqual({
      throughOperationId: "transmit-9",
      queueWaitMs: "1250",
    });
    expect(calls[1]?.target.id).toBe(waitId);
    expect(waitId).not.toBe("transmit-9");
    await settleWait(page, "cancel");
    await expect(start).toBeFocused();
    const result = dialog.getByRole("status", {
      name: words["workbench.tools.waitBoundary"],
      exact: true,
    });
    await expect(result).toBeInViewport();
    await expect(result).toContainText(
      words["workbench.tools.boundaryCancelled"],
    );
    await expect(result).toContainText("transmit-9");
    await start.press("Enter");
    await waitControl(page, "running");
    await settleWait(page, "timeout");
    await expect(start).toBeFocused();
    await expect(result).toContainText(
      words["workbench.tools.boundaryTimeout"],
    );
    await expect(drain).toBeDisabled();
    await expect(start).toBeInViewport();
    await expect(result).toBeInViewport();
    await expect(result).toContainText("transmit-9");
    await anchor.fill("other-id");
    await expect(result).toContainText("transmit-9");
    await expect(
      page.getByText(words["nativeError.queueTimeout"], { exact: true }),
    ).toHaveCount(0);
    await dialog.screenshot({ path: info.outputPath("wait-timeout.png") });
    await dialog.getByRole("tab").last().click();
    await expect(dialog).toContainText(
      words["workbench.tools.boundaryTimeout"],
    );
    await expect(dialog).toContainText("transmit-9");
    expect(
      await page.evaluate(
        (index) =>
          window.workbenchFixture.invocations
            .slice(index)
            .map((c) => c.actionId),
        before,
      ),
    ).toEqual(["tx.waitBoundary", "operation.cancel", "tx.waitBoundary"]);
  });

test("driver drain reports an unknown outcome and returns focus", async ({
  page,
}, info) => {
  const { words, dialog } = await openSampleControls(page, false, false);
  const drain = dialog.getByRole("button", {
    name: words["workbench.tools.drain"],
    exact: true,
  });
  const timeout = dialog.getByLabel(words["workbench.tools.drainTimeout"], {
    exact: true,
  });
  const result = dialog.getByRole("status", {
    name: words["workbench.tools.drain"],
    exact: true,
  });
  await timeout.fill("0");
  await expect(drain).toBeDisabled();
  await timeout.fill("525");
  await expect(drain).toBeEnabled();
  await drain.press("Enter");
  await waitControl(page, "running");
  const stop = dialog.getByRole("button", {
    name: words["workbench.tools.cancelDrain"],
    exact: true,
  });
  await expect(stop).toBeFocused();
  await settleWait(page, "drain");
  await expect(drain).toBeFocused();
  await expect(result).toContainText(words["workbench.tools.drainComplete"]);
  await drain.press("Enter");
  await waitControl(page, "running");
  await expect(stop).toBeFocused();
  await stop.press("Enter");
  await waitControl(page, "cancel_requested");
  await expect(drain).toBeDisabled();
  await settleWait(page, "unknown");
  await expect(drain).toBeFocused();
  await expect(result).toContainText(words["workbench.tools.drainUnknown"]);
  await expect(result).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("driver-unknown.png") });
  const calls = await page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter((c) => c.actionId === "tx.drain")
      .map((c) => c.params),
  );
  expect(calls).toEqual([{ writeWaitMs: "525" }, { writeWaitMs: "525" }]);
});

test("a recent queued operation fills the boundary ID without repeating the command", async ({
  page,
}, info) => {
  const { words, dialog } = await openSampleControls(page, true, false);
  await page.setViewportSize({ width: 360, height: 600 });
  const anchor = dialog.getByLabel(words["workbench.tools.throughOperation"], {
    exact: true,
  });
  const start = dialog.getByRole("button", {
    name: words["workbench.tools.waitBoundary"],
    exact: true,
  });
  const dtr = dialog.getByRole("button", {
    name: words["workbench.tools.dtrOn"],
    exact: true,
  });
  await dtr.click();
  await expect(dtr).toBeEnabled();
  const recent = dialog.getByRole("combobox", {
    name: words["workbench.tools.recentQueue"],
  });
  await expect(recent).toBeVisible();
  await expect(anchor).toHaveValue("");
  await expect(start).toBeDisabled();
  const before = await page.evaluate(
    () => window.workbenchFixture.invocations.length,
  );
  await recent.focus();
  await recent.press("Enter");
  const option = page.getByRole("option", { name: /line-\d+/ });
  await expect(option).toBeVisible();
  const id = (await option.innerText()).match(/line-\d+/)?.[0];
  if (!id) throw Error("Missing queue anchor");
  await page.screenshot({ path: info.outputPath("wait-recent.png") });
  await page.keyboard.press("Enter");
  await expect(anchor).toHaveValue(id);
  await expect(recent).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.invocations.length),
  ).toBe(before);
  await start.press("Enter");
  await waitControl(page, "running");
  await settleWait(page, "boundary");
  await expect(start).toBeFocused();
  const group = dialog.getByRole("group", {
    name: words["workbench.tools.waitBoundary"],
    exact: true,
  });
  const result = dialog.getByRole("status", {
    name: words["workbench.tools.waitBoundary"],
    exact: true,
  });
  await expect(result).toContainText(words["workbench.tools.boundaryComplete"]);
  await expect(result).toContainText(id);
  await group.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("wait-complete.png") });
  await scan(page, '[data-panel-id="session-controls"]', info);
  await dialog.getByRole("tab").last().click();
  await expect(dialog).toContainText(id);
  expect(
    await page.evaluate(
      (index) =>
        window.workbenchFixture.invocations.slice(index).map((c) => c.actionId),
      before,
    ),
  ).toEqual(["tx.waitBoundary"]);
});

test("stopping a finite BREAK waits for the Host to confirm release", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { observations });
  await openSession(page);
  const dialog = await openTool(page, "Control lines and receipts");
  await dialog
    .getByLabel(en["workbench.tools.breakDuration"], { exact: true })
    .fill("60000");
  const send = dialog.getByRole("button", {
    name: en["workbench.tools.finiteBreak"],
  });
  await send.focus();
  await page.keyboard.down("Enter");
  const stop = dialog.getByRole("button", {
    name: en["workbench.tools.stopBreak"],
  });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(stop).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(stop).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.controlOperation?.state),
  ).toBe("running");
  await stop.press("Enter");
  await expect(stop).toBeDisabled();
  await expect(send).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.controlOperation?.state),
    )
    .toBe("cancel_requested");
  await expect(
    dialog.getByText(en["workbench.tools.stoppingBreak"]),
  ).toBeVisible();
  await expect(
    dialog.getByText(en["workbench.tools.stoppingBreak"]),
  ).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("break-stopping.png") });
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    const pulse = fixture.controlOperation;
    if (pulse?.state !== "cancel_requested")
      throw new Error("Missing cancel request");
    fixture.controlOperation = {
      ...pulse,
      revision: "3",
      state: "cancelled",
      result: {
        kind: "break",
        value: {
          assert: { at: "2026-11-08T01:00:00Z", status: "confirmed" },
          clear: { at: "2026-11-08T01:00:01Z", status: "confirmed" },
        },
      },
    };
  });
  await expect(stop).toHaveCount(0);
  await expect(send).toBeEnabled();
  await expect(send).toBeFocused();
  await dialog.getByRole("tab", { name: /^Receipt/ }).click();
  await expect(
    dialog.getByLabel("BREAK receipt").getByText("Confirmed", { exact: true }),
  ).toHaveCount(2);
});

async function openSampleControls(page: Page, zh: boolean, readOnly = true) {
  const words = zh ? zhCN : en;
  await seedWorkbenchFixture(page, {
    language: zh ? "zh" : "en",
    theme: zh ? "dark" : "light",
    observations,
    sidebarCollapsed: true,
    readOnly,
    watchSessionChanges: !readOnly,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: words["workbench.open"] + " Virtual serial",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: words["workbench.tools.controls"],
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: words["workbench.tools.controls"],
    exact: true,
  });
  return { words, dialog };
}

for (const zh of [true, false])
  test(`OS queue wait keeps its control and sample together when narrow (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const { words, dialog } = await openSampleControls(page, zh);
    await page.setViewportSize({ width: zh ? 360 : 380, height: 600 });
    const queue = dialog.getByRole("region", {
      name: words["workbench.tools.osQueue"],
    });
    const button = queue.getByRole("button");
    const status = queue.getByRole("status");
    const inputs = dialog.getByRole("region", {
      name: words["workbench.tools.inputSignals"],
    });
    await expect(button).toHaveAccessibleDescription(
      words["workbench.tools.osQueueHint"],
    );
    await expect(status).toHaveText(words["workbench.operation.unsampled"]);
    const stamp = "2026-11-08T12:00:01.125Z";
    await page.evaluate((observedAt) => {
      window.workbenchFixture.queueSample = {
        pendingBytes: "18446744073709551615",
        observedAt,
      };
    }, stamp);
    await expect(button).toBeEnabled();
    await queue.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const before = await page.evaluate(
      () => window.workbenchFixture.invocations,
    );
    await button.focus();
    const box = async () => ({
      button: await button.boundingBox(),
      inputsTop: (await inputs.boundingBox())?.y,
    });
    await dialog.screenshot({ path: info.outputPath("queue-ready.png") });
    const initial = await box();
    await button.press("Enter");
    const bytes = queue.getByText("18446744073709551615 B", { exact: true });
    await expect(bytes).toBeVisible();
    await expect(button).toHaveAccessibleName(
      words["workbench.tools.osQueueStop"],
    );
    await dialog.screenshot({ path: info.outputPath("queue-wait.png") });
    const waiting = await box();
    await button.press("Enter");
    await expect(status).toHaveText(words["workbench.tools.osQueueStopped"]);
    await expect(button).toBeFocused();
    await expect(bytes).toBeInViewport({ ratio: 1 });
    await expect(queue.locator("time")).toHaveAttribute("datetime", stamp);
    await expect(queue.locator("time")).toHaveText(/[.,]125$/);
    await dialog.screenshot({ path: info.outputPath("queue-stopped.png") });
    expect(waiting).toEqual(initial);
    expect(await box()).toEqual(initial);
    await button.press("Enter");
    await expect(status).toHaveText(words["workbench.tools.osQueueWatching"]);
    await expect(status).toHaveText(words["workbench.tools.osQueueTimeout"], {
      timeout: 10000,
    });
    await expect(bytes).toBeVisible();
    await expect(button).toBeFocused();
    expect(await box()).toEqual(initial);

    await page.evaluate(() => {
      window.workbenchFixture.queueSample = "busy";
    });
    await button.press("Enter");
    await expect(queue.getByRole("alert")).toHaveText(
      words["nativeError.hostBusy"],
    );
    await expect(bytes).toHaveCount(0);
    await expect(queue.locator("time")).toHaveText("—");
    await expect(button).toBeFocused();
    await dialog.screenshot({ path: info.outputPath("queue-error.png") });
    await page.evaluate((observedAt) => {
      window.workbenchFixture.queueSample = { pendingBytes: "0", observedAt };
    }, stamp);
    await button.press("Enter");
    await expect(status).toHaveText(words["workbench.tools.osQueueEmpty"]);
    await expect(queue.getByRole("alert")).toHaveCount(0);
    await expect(queue.getByText("0 B", { exact: true })).toBeVisible();
    expect(
      await queue.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.invocations),
    ).toEqual(before);
  });

test("a read-only session observes the OS queue on demand and stops at zero without draining", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { observations, readOnly: true });
  await openSession(page);
  const setPending = (pendingBytes: string) =>
    page.evaluate((bytes) => {
      window.workbenchFixture.queueSample = {
        pendingBytes: bytes,
        observedAt: new Date().toISOString(),
      };
    }, pendingBytes);
  const reads = () =>
    page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        (query) => query.actionId === "tx.queueStatus",
      ),
    );
  const inputCount = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          (query) => query.actionId === "session.inputs",
        ).length,
    );

  await setPending("37");
  const dialog = await openTool(page, en["workbench.tools.controls"]);
  const queue = dialog.getByRole("region", {
    name: en["workbench.tools.osQueue"],
  });
  const wait = queue.getByRole("button", {
    name: en["workbench.tools.osQueueWait"],
  });
  await expect(wait).toBeEnabled();
  await expect.poll(inputCount).toBeGreaterThanOrEqual(2);
  expect(await reads()).toEqual([]);

  await wait.focus();
  await page.keyboard.down("Enter");
  await expect(queue.getByText("37 B", { exact: true })).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(
    queue.getByRole("button", { name: en["workbench.tools.osQueueStop"] }),
  ).toBeEnabled();
  await setPending("0");
  await expect(queue.getByText("0 B", { exact: true })).toBeVisible();
  await expect(queue.getByRole("status")).toHaveText(
    en["workbench.tools.osQueueEmpty"],
  );
  await expect(wait).toBeEnabled();

  const completed = await reads();
  expect(completed.length).toBeGreaterThanOrEqual(2);
  for (const request of completed) {
    expect(request.params).toEqual({});
    expect(request.target).toEqual({
      hostId: "workbench-gui-host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    });
  }
  // Independent input sampling continues after queue observation has ended.
  const inputsAfterZero = await inputCount();
  await expect.poll(inputCount).toBeGreaterThanOrEqual(inputsAfterZero + 2);
  expect(await reads()).toHaveLength(completed.length);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        ["tx.drain", "tx.waitBoundary", "session.purge"].includes(actionId),
      ),
    ),
  ).toEqual([]);
});

for (const zh of [true, false])
  test(`input sample details keep the selected reading while live changes continue (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    if (observations.inputs === "unsupported")
      throw new Error("Expected modem inputs");
    const first = observations.inputs;
    const next = {
      ...first,
      cts: !first.cts,
      cd: !first.cd,
      sampledAt: "2026-11-08T12:00:01.625Z",
      sampledMonoNs: "1123456789",
    };
    const { dialog: panel } = await openSampleControls(page, zh);
    const inputs = panel.getByRole("region", {
      name: words["workbench.tools.inputSignals"],
    });
    await page.setViewportSize({ width: zh ? 360 : 380, height: 560 });
    const trigger = inputs.getByRole("button", {
      name: words["common.details"],
    });
    await expect(trigger).toBeEnabled();
    await inputs.scrollIntoViewIfNeeded();
    const box = () => trigger.boundingBox();
    await trigger.focus();
    const original = await box();
    await trigger.press("Enter");
    const details = page.getByRole("textbox", {
      name: words["workbench.tools.inputSignals"],
    });
    await expect(details).toHaveValue(JSON.stringify(first, null, 2));
    await expect(
      page.getByRole("dialog", {
        name: words["workbench.tools.inputSnapshot"],
        exact: true,
      }),
    ).toBeVisible();
    await details.press("Control+a");
    await page.evaluate((sample) => {
      window.workbenchFixture.sessionInputSample = sample;
    }, next);
    const counts = inputs.getByRole("row").filter({
      has: page.getByRole("rowheader", {
        name: words["workbench.tools.inputChanges"],
      }),
    });
    await expect(counts.getByRole("cell")).toHaveText(["1", "0", "0", "1"]);
    await page.screenshot({ path: info.outputPath("input-snapshot.png") });
    await expect(details).toHaveValue(JSON.stringify(first, null, 2));
    expect(
      await details.evaluate(
        (el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart,
      ),
    ).toBe(JSON.stringify(first, null, 2).length);
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await box()).toEqual(original);
    await expect(inputs.locator("time")).toHaveText(/[.,]625$/);
    await expect(inputs.locator("time")).toHaveAttribute(
      "datetime",
      next.sampledAt,
    );
    expect(
      await counts.getByRole("rowheader").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    ).toBe(1);
    await scan(page, ".workbench-input-samples", info);
    await panel.screenshot({ path: info.outputPath("input-samples.png") });
    await trigger.press("Enter");
    await expect(details).toHaveValue(JSON.stringify(next, null, 2));
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(
      await inputs.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.invocations),
    ).toEqual([]);
  });

test("unsupported input sampling displays unknown rather than inferred control-line state", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 744 });
  await seedWorkbenchFixture(page, {
    observations: { ...observations, inputs: "unsupported" },
  });
  await openSession(page);
  await page
    .getByRole("button", { name: "Control lines and receipts", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Control lines and receipts",
    exact: true,
  });
  const inputs = dialog.getByRole("region", {
    name: "Actual input samples",
    exact: true,
  });
  await expect(inputs).toContainText(
    "CTS / DSR / RI / CD sampling is unavailable",
  );
  await expect(
    inputs.getByRole("cell", { name: "Unknown", exact: true }),
  ).toHaveCount(4);
  await expect(
    inputs.getByRole("cell", { name: "—", exact: true }),
  ).toHaveCount(4);
  await expect(
    inputs.getByRole("button", { name: "Refresh inputs", exact: true }),
  ).toHaveCount(0);
  await expect(
    inputs.getByRole("button", { name: "View details", exact: true }),
  ).toBeDisabled();
  await expect(
    inputs.getByLabel("Sampled at", { exact: true }),
  ).not.toHaveAttribute("datetime");
  await expect(
    dialog.getByRole("button", { name: "DTR on", exact: true }),
  ).toBeEnabled();
  const requests = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      (q) => q.actionId === "session.inputs",
    ),
  );
  expect(requests).toHaveLength(1);
  expect(requests[0]?.target).toEqual({
    hostId: "workbench-gui-host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.control",
      ),
    ),
  ).toEqual([]);
  await inputs.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("inputs-unsupported.png") });
  await expect(
    page.getByText(en["workbench.tools.inputSignalsUnavailable"], {
      exact: true,
    }),
  ).toHaveCount(1, { timeout: 1000 });
});

test("runtime status separates waiting, slow samples and current data on a narrow Chinese screen", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 600 });
  await seedWorkbenchFixture(page, {
    observations,
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: /Virtual serial/ })
    .first()
    .click();
  const trigger = page
    .locator(".workbench-stream-totals")
    .getByRole("button", { name: zhCN["workbench.metrics"], exact: true });
  const hold = () =>
    page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.sessionMetricsGate = new Promise<void>((done) => {
        fixture.resumeSessionMetrics = done;
      });
    });
  const resume = () =>
    page.evaluate(() => window.workbenchFixture.resumeSessionMetrics?.());
  await hold();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.metrics"],
    exact: true,
  });
  const session = dialog.getByRole("region", {
    name: zhCN["workbench.sessionMetrics"],
    exact: true,
  });
  const memory = metricValue(dialog, zhCN["workbench.rss"]);
  const rate = metricValue(session, zhCN["workbench.rxBytesPerSecond"]);
  await expect(memory).toHaveText("104.86 MB");
  await dialog.screenshot({ path: info.outputPath("metrics-wait.png") });
  await expect(session).toHaveAttribute("aria-busy", "true");
  await expect(session.getByRole("status")).toBeVisible();
  await expect(rate).toHaveCount(0);
  await resume();
  await expect(rate).toHaveText("222 B/s");
  await expect(session).toHaveAttribute("aria-busy", "false");
  await expect(
    session.getByText("Virtual serial", { exact: true }),
  ).toBeVisible();
  await expect(rate).toBeInViewport();
  await expect(
    metricValue(session, zhCN["workbench.txAcceptedBytesPerSecond"]),
  ).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("metrics-active.png") });
  await hold();
  await expect(session.getByRole("status")).toHaveText(
    zhCN["workbench.metricWaiting"],
  );
  await dialog.screenshot({ path: info.outputPath("metrics-delayed.png") });
  await expect(rate).toHaveText("222 B/s");
  await page.evaluate((sample) => {
    window.workbenchFixture.sessionMetricsSample = {
      ...sample,
      rxBytesPerSecond: "567",
    };
  }, observations.metrics);
  await resume();
  await expect(rate).toHaveText("567 B/s");
  await expect(session.getByRole("status")).toHaveCount(0);
  const body = dialog.locator(".workbench-dialog-body");
  expect(
    await body.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await body.press("End");
  await expect(memory).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("metrics-memory.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.tx",
      ),
    ),
  ).toEqual([]);
});
test("a narrow live footer opens runtime status on demand and restores keyboard focus", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 620 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, observations });
  await page.goto("./#/");
  const footer = page.locator(".workbench-stream-totals");
  const inspect = footer.getByRole("button", {
    name: en["workbench.metrics"],
    exact: true,
  });
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(open).toBeEnabled();
  await expect(inspect).toHaveCount(0);
  await open.click();
  await expect(inspect).toBeInViewport();
  await expect(
    footer.getByRole("group", { name: en["workbench.displayedRxBytes"] }),
  ).toBeInViewport();
  await expect(
    footer.getByRole("group", { name: en["workbench.displayedTxBytes"] }),
  ).toBeInViewport();
  expect(
    await footer.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        (q) =>
          q.actionId === "host.metrics" || q.actionId === "session.metrics",
      ),
    ),
  ).toEqual([]);
  await inspect.focus();
  await inspect.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: en["workbench.metrics"],
    exact: true,
  });
  const session = dialog.getByRole("region", {
    name: en["workbench.sessionMetrics"],
    exact: true,
  });
  const received = metricValue(session, en["workbench.rxBytes"]);
  const line = metricValue(session, en["workbench.lineSettings"]);
  const rate = metricValue(session, en["workbench.rxBytesPerSecond"]);
  const memory = metricValue(dialog, en["workbench.rss"]);
  await expect(rate).toBeVisible();
  await expect(rate).toHaveText("222 B/s");
  await expect(line).toHaveText("115200 / 8N1");
  expect(
    await session.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await expect(received).toHaveAttribute("title", observations.metrics.rxBytes);
  await expect(memory).toHaveAttribute("title", "104857600");

  // 回放受控停录收据的精确队列读数。两项 MB 读数不同，峰值在释放后保留。
  const queue = metricValue(dialog, en["workbench.captureMemory"]);
  const active = {
    ...observations.hostMetrics,
    captureQueue: {
      usedBytes: "4403292",
      peakBytes: "4418360",
      limitBytes: "67108864",
    },
  };
  await page.evaluate((sample) => {
    window.workbenchFixture.hostMetricsSample = sample;
  }, active);
  await expect(queue).toHaveAttribute("title", "4403292 / 67108864");
  await expect(queue).toContainText("4.40 MB / 67.11 MB");
  const peak = queue.locator('span[title="4418360"]');
  await expect(peak).toHaveText("4.42 MB");
  expect(
    await queue.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await page.evaluate((sample) => {
    window.workbenchFixture.sessionMetricsSample = "denied";
    window.workbenchFixture.hostMetricsSample = {
      ...sample,
      captureQueue: { ...sample.captureQueue, usedBytes: "0" },
    };
  }, active);
  await expect(queue).toHaveAttribute("title", "0 / 67108864");
  await expect(queue).toContainText("0 B / 67.11 MB");
  await expect(peak).toBeVisible();
  await expect(session.locator("p")).toContainText(
    en["workbench.metricUnavailable"],
  );
  await expect(session.getByRole("status")).toContainText(
    en["workbench.metricDenied"],
  );
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(session.locator("p")).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("metrics-denied.png") });
  await expect(received).toHaveCount(0);
  await expect(rate).toHaveCount(0);
  await expect(line).toHaveCount(0);
  await expect(memory).toHaveText("104.86 MB");

  // 恢复会话采样，同时让 Host 返回另一实例的数据。两个读数独立失效。
  await page.evaluate(({ metrics, hostMetrics }) => {
    window.workbenchFixture.sessionMetricsSample = {
      ...metrics,
      rxBytes: "9007199254742443",
      rxBytesPerSecond: "444",
      observedAt: "2026-11-08T12:00:04Z",
      observedMonoNs: "2223456789",
    };
    window.workbenchFixture.hostMetricsSample = {
      ...hostMetrics,
      instanceEpoch: "2",
    };
  }, observations);
  await expect(rate).toHaveText("444 B/s");
  await expect(line).toHaveText("115200 / 8N1");
  await expect(received).toHaveAttribute("title", "9007199254742443");
  await expect(memory).toHaveCount(0);
  await expect(queue).toHaveCount(0);
  const hostStatus = dialog
    .getByRole("region", { name: en["workbench.hostMetrics"] })
    .locator("p");
  await expect(hostStatus).toContainText(en["workbench.metricUnavailable"]);
  await expect(hostStatus).toContainText(en["workbench.metricRetry"]);
  await page.evaluate((sample) => {
    window.workbenchFixture.hostMetricsSample = {
      ...sample,
      rssBytes: "110000000",
    };
  }, observations.hostMetrics);
  await expect(memory).toBeVisible();
  await expect(memory).toHaveAttribute("title", "110000000");
  await expect(rate).toBeVisible();
  await expect(rate).toHaveText("444 B/s");
  await expect(hostStatus).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(inspect).toBeFocused();
});

for (const theme of ["light", "dark"] as const)
  test(`session metrics display explicit exact counters and unavailable estimates in ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(
      theme === "light"
        ? { width: 1280, height: 820 }
        : { width: 880, height: 600 },
    );
    await seedWorkbenchFixture(page, { theme, observations });
    await openSession(page);
    const dialog = await openTool(page, en["workbench.tools.metrics"], true);
    const metrics = dialog.getByRole("region", {
      name: en["workbench.sessionMetrics"],
      exact: true,
    });
    const received = metricValue(metrics, en["workbench.rxBytes"]);
    await expect(received).toHaveText("9.01 PB");
    await expect(received).toHaveAttribute("title", "9007199254741999");
    const accepted = metricValue(metrics, en["workbench.txAcceptedBytes"]);
    await expect(accepted).toHaveText("9.01 PB");
    await expect(accepted).toHaveAttribute("title", "9007199254742000");
    const duration = metricValue(metrics, en["workbench.connectionDuration"]);
    await expect(duration).toHaveText("00:01:30");
    await expect(duration).toHaveAttribute("title", "90001");
    for (const [label, display, exact] of [
      [en["workbench.txUnknownBytes"], "111 B", "111"],
      [en["workbench.rxBytesPerSecond"], "222 B/s", "222"],
      [en["workbench.txAcceptedBytesPerSecond"], "333 B/s", "333"],
      [en["workbench.rxReadErrors"], "7", "7"],
      [en["workbench.txWriteErrors"], "8", "8"],
    ] as const) {
      const value = metricValue(metrics, label);
      await expect(value).toHaveText(display);
      await expect(value).toHaveAttribute("title", exact);
    }
    const updatedAt = metricValue(metrics, en["workbench.observedAt"]);
    await expect(updatedAt).toHaveAttribute(
      "title",
      observations.metrics.observedAt,
    );
    await expect(updatedAt.locator("time")).toHaveAttribute(
      "datetime",
      observations.metrics.observedAt,
    );
    await expect(metrics.getByText("Unavailable", { exact: true })).toHaveCount(
      2,
    );
    await expect(
      metrics.getByText(en["workbench.lineErrors"], { exact: true }),
    ).toBeVisible();
    await expect(
      metrics.getByText(en["workbench.lineReportScope"]),
    ).toHaveCount(0);
    const host = dialog.getByRole("region", {
      name: en["workbench.metrics"],
      exact: true,
    });
    const memory = metricValue(host, en["workbench.rss"]);
    await expect(memory).toHaveText("104.86 MB");
    await expect(memory).toHaveAttribute("title", "104857600");
    const peakMemory = metricValue(host, en["workbench.rssPeak"]);
    await expect(peakMemory).toHaveText("125.83 MB");
    await expect(peakMemory).toHaveAttribute("title", "125829120");
    for (const [label, display, exact] of [
      [en["workbench.sourceMemory"], "13 B / 40 B", "13 / 40"],
      [en["workbench.readerMemory"], "3 B / 10 B", "3 / 10"],
      [en["workbench.captureMemory"], "7 B / 16 B", "7 / 16"],
    ] as const) {
      const value = metricValue(host, label);
      await expect(value.locator(":scope > span").first()).toHaveText(display);
      await expect(value).toHaveCSS("white-space", "nowrap");
      await expect(value).toHaveAttribute("title", exact);
    }
    for (const [raw, display] of [
      ["20", "20 B"],
      ["5", "5 B"],
      ["8", "8 B"],
    ] as const)
      await expect(host.locator(`span[title="${raw}"]`)).toHaveText(display);
    await expect(
      host.getByRole("button", { name: "Refresh", exact: true }),
    ).toHaveCount(0);
    for (const actionId of ["host.metrics", "session.metrics"] as const)
      await expect
        .poll(() =>
          page.evaluate(
            (action) =>
              window.workbenchFixture.queryInputs.filter(
                (q) => q.actionId === action,
              ).length,
            actionId,
          ),
        )
        .toBeGreaterThanOrEqual(2);
    const requests = await page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        (q) =>
          q.actionId === "host.metrics" || q.actionId === "session.metrics",
      ),
    );
    for (const request of requests)
      expect(request.target).toEqual(
        request.actionId === "host.metrics"
          ? {
              hostId: "workbench-gui-host",
              kind: "host",
              id: "workbench-gui-host",
            }
          : {
              hostId: "workbench-gui-host",
              kind: "session",
              id: "session",
              sessionId: "session",
              sessionEpoch: "1",
            },
      );
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "session.control",
        ),
      ),
    ).toEqual([]);
    await expect(metricValue(metrics, en["workbench.frameCounts"])).toHaveText(
      en["workbench.metricUnavailable"],
    );
    const body = dialog.locator(".workbench-dialog-body");
    await expect(body).toBeFocused();
    await expect(
      metricValue(metrics, en["workbench.rxBytesPerSecond"]),
    ).toBeInViewport();
    const rx = await metricValue(
      metrics,
      en["workbench.rxBytesPerSecond"],
    ).boundingBox();
    const tx = await metrics
      .getByText(en["workbench.txAcceptedBytesPerSecond"], { exact: true })
      .boundingBox();
    if (!rx || !tx) throw new Error("Both rate readings must be visible");
    expect(Math.abs(rx.y - tx.y)).toBeLessThan(2);
    expect(tx.x - rx.x - rx.width).toBeGreaterThanOrEqual(16);
    await dialog.screenshot({ path: info.outputPath("runtime-first.png") });
    const shortcuts = [
      en["workbench.tools.inspectGaps"],
      en["workbench.capture"],
    ];
    for (const name of shortcuts) {
      await page.keyboard.press("Tab");
      await expect(
        dialog.getByRole("button", { name, exact: true }),
      ).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("button", {
        name: en["workbench.closeView"],
        exact: true,
      }),
    ).toBeFocused();
    for (const name of [...shortcuts].reverse()) {
      await page.keyboard.press("Shift+Tab");
      await expect(
        dialog.getByRole("button", { name, exact: true }),
      ).toBeFocused();
    }
    await page.keyboard.press("Shift+Tab");
    await expect(body).toBeFocused();
    // 内容能完整展示时，在同一弹窗缩短窗口验证键盘滚动。
    await page.setViewportSize({ width: 880, height: 440 });
    expect(
      await body.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    const frame = await dialog.boundingBox();
    const rectangles = await workbenchRectangles(page);
    await body.press("Home");
    await expect
      .poll(() => body.evaluate((element) => element.scrollTop))
      .toBe(0);
    await body.press("PageDown");
    await expect
      .poll(() => body.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expect(dialog).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(frame);
    expect(await workbenchRectangles(page)).toEqual(rectangles);
    await page.screenshot({
      path: info.outputPath(`session-metrics-${theme}.png`),
    });
    await scan(page, '[role="dialog"]', info);
  });

test("driver line reports distinguish zero from missing data in a narrow window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 480, height: 640 });
  const lineErrorReports = {
    framing: "3",
    parity: "0",
    overrun: "4",
    rxOverflow: "1",
    breakSignal: "9007199254740993",
  };
  await seedWorkbenchFixture(page, {
    observations: {
      ...observations,
      metrics: { ...observations.metrics, lineErrorReports },
    },
  });
  await openSession(page);
  const dialog = await openTool(page, en["workbench.tools.metrics"], true);
  const metrics = dialog.getByRole("region", {
    name: en["workbench.sessionMetrics"],
    exact: true,
  });
  const reports = metricValue(metrics, en["workbench.lineErrors"]);
  await reports.scrollIntoViewIfNeeded();
  await expect(
    reports.getByText(en["workbench.lineReportScope"]),
  ).toBeVisible();
  await expect(reports.getByText("0", { exact: true })).toBeVisible();
  await expect(reports.getByTitle(lineErrorReports.breakSignal)).toHaveText(
    "9,007,199,254,740,993",
  );
  expect(
    await reports.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("driver-reports.png") });
});

test("Chinese gap guide keeps a narrow no-gap status and returns focus without sending", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
    observations,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: /Virtual serial/ })
    .first()
    .click();
  const trigger = page
    .locator(".workbench-stream-totals")
    .getByRole("button", { name: zhCN["workbench.metrics"], exact: true });
  await trigger.press("Enter");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.inspectGaps"] })
    .press("Enter");
  const guide = page.getByRole("dialog", {
    name: zhCN["workbench.tools.diagnostics"],
  });
  await expect(guide.getByText(zhCN["workbench.guide.noGap"])).toBeInViewport();
  await expect(
    guide.getByRole("button", { name: zhCN["workbench.metrics"], exact: true }),
  ).toBeInViewport();
  expect(
    await guide
      .locator(".workbench-dialog-body")
      .evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("gap-zh.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("runtime status links missing data, recording and manual verification without starting an action", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 620 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, observations });
  await openSession(page);
  const trigger = page
    .locator(".workbench-stream-totals")
    .getByRole("button", { name: en["workbench.metrics"], exact: true });
  const dialog = (name: string) =>
    page.getByRole("dialog", { name, exact: true });
  const metrics = dialog(en["workbench.metrics"]);
  const capture = dialog(en["workbench.capture"]);
  const guide = dialog(en["workbench.tools.diagnostics"]);
  const click = (panel: Locator, name: string) =>
    panel.getByRole("button", { name, exact: true }).click();
  await trigger.press("Enter");
  const inspect = metrics.getByRole("button", {
    name: en["workbench.tools.inspectGaps"],
  });
  await expect(inspect).toBeInViewport();
  await expect(metrics.locator(".workbench-dialog-body")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(inspect).toBeFocused();
  await inspect.press("Enter");
  await expect(
    guide.getByRole("combobox", { name: en["workbench.guide.check"] }),
  ).toContainText(en["workbench.guide.lossProblem"]);
  await expect(
    guide.getByRole("combobox", { name: en["workbench.guide.check"] }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    guide.getByRole("button", { name: en["workbench.tools.hex"], exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    guide.getByRole("combobox", { name: en["workbench.guide.check"] }),
  ).toBeFocused();
  await click(guide, en["workbench.metrics"]);
  await click(metrics, en["workbench.capture"]);
  await click(capture, en["workbench.metrics"]);
  await click(metrics, en["workbench.capture"]);
  await page.setViewportSize({ width: 360, height: 530 });
  await expect(
    capture.getByRole("button", {
      name: en["workbench.tools.playback"],
      exact: true,
    }),
  ).toBeInViewport();
  expect(
    await capture
      .locator(".workbench-dialog-body")
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("inspect-capture.png") });
  await click(capture, en["workbench.tools.playback"]);
  const tools = dialog(en["workbench.tools.captureTools"]);
  await expect(
    tools.getByRole("tab", { name: en["workbench.tools.playback"] }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    tools.getByRole("button", {
      name: en["workbench.tools.selectCapture"],
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    tools.getByRole("button", {
      name: en["workbench.tools.verify"],
      exact: true,
    }),
  ).toBeDisabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.filePickerCalls),
  ).toEqual([]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("capture."),
      ),
    ),
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath("inspect-recovery.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});
for (const language of ["en", "zh"] as const) {
  test(`capture disarms replacement after read-only recovery (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const labels = zh ? zhCN : en;
    const filename = zh
      ? "固件验证-电源板-".repeat(9) + captureTarget.name
      : captureTarget.name;
    await page.setViewportSize({
      width: zh ? 410 : 880,
      height: zh ? 560 : 600,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      watchSessionChanges: true,
      captureTarget: { ...captureTarget, name: filename },
      fileMetadata: metadata,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: zh ? /Virtual serial/ : "Open Virtual serial",
      })
      .click();
    await expect(
      page.getByRole("tab", { name: "Virtual serial", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: zh ? "工作区菜单" : "Workspace menu",
        exact: true,
      })
      .press("ArrowDown");
    const name = labels["workbench.tools.captureTools"];
    await page.getByRole("menuitem", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    const begin = dialog.getByRole("button", {
      name: labels["workbench.tools.startCapture"],
      exact: true,
    });
    const confirm = dialog.getByRole("checkbox", {
      name: labels["workbench.tools.confirmReplacement"],
      exact: true,
    });
    await dialog
      .getByRole("combobox", { name: labels["workbench.tools.writeMode"] })
      .click();
    await page
      .getByRole("option", {
        name: labels["workbench.tools.replace"],
        exact: true,
      })
      .click();
    await dialog
      .getByRole("button", {
        name: labels["workbench.tools.selectTarget"],
        exact: true,
      })
      .click();
    await confirm.check();
    await expect(begin).toBeEnabled();
    const file = dialog.getByText(filename, { exact: true });
    await expect(file).toBeInViewport({ ratio: 1 });
    const box = await confirm.boundingBox();
    const text = await file.boundingBox();
    if (!box || !text) throw new Error("Missing replacement controls");
    if (zh) expect(text.y).toBeGreaterThanOrEqual(box.y + box.height);
    else expect(text.x).toBeGreaterThan(box.x + box.width);
    await dialog.screenshot({
      path: info.outputPath("replace-ready-" + language + ".png"),
    });
    await publishSessionChange(page, 2, { readOnly: true });
    await expect(begin).toBeDisabled();
    await expect(confirm).toBeDisabled();
    await expect(confirm).not.toBeChecked();
    await expect(begin).toHaveAccessibleDescription(
      labels["workbench.tools.recordingReadOnly"],
    );
    await dialog.screenshot({
      path: info.outputPath("replace-readonly-" + language + ".png"),
    });
    await publishSessionChange(page, 3);
    await expect(confirm).toBeEnabled();
    await expect(confirm).not.toBeChecked({ timeout: 2000 });
    await expect(begin).toBeDisabled();
    await expect(begin).toHaveAccessibleDescription(
      /Virtual serial.*session.*1/,
    );
    await expect(confirm).toHaveAccessibleDescription(
      /explicit-ui-fixture.swb/,
    );
    await expect(
      dialog.getByRole("textbox", {
        name: labels["workbench.tools.recordingFile"],
      }),
    ).toHaveValue(filename);
    await dialog.screenshot({
      path: info.outputPath("replace-restored-" + language + ".png"),
    });
    await confirm.press("Space");
    await expect(begin).toBeEnabled();
    await dialog
      .getByRole("tab", {
        name: labels["workbench.tools.advanced"],
        exact: true,
      })
      .click();
    await expect(begin).toHaveAccessibleDescription(
      /Virtual serial.*session.*1.*explicit-ui-fixture.swb/,
    );
    await expect(begin).toBeInViewport({ ratio: 1 });
    await expect(
      dialog.getByRole("textbox", {
        name: labels["workbench.tools.capacityMiB"],
      }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.screenshot({
      path: info.outputPath("replace-advanced-" + language + ".png"),
    });
    await scan(page, '[role="dialog"]', info);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (c) => c.actionId === "capture.start",
        ),
      ),
    ).toEqual([]);
  });
}

test("long capture replacement keeps the selected twin and confirmation visible on Advanced", async ({
  page,
}, info) => {
  const filename = "controller-run-".repeat(11) + "station-17.swb";
  await seedWorkbenchFixture(page, {
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
    captureTarget: { ...captureTarget, name: filename },
    fileMetadata: metadata,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial · device", exact: true })
    .click();
  await page.getByRole("combobox", { name: "Choose device" }).click();
  await page
    .getByRole("option", { name: "Virtual serial · peer", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open Virtual serial · peer", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial · peer", selected: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 520 });
  const dialog = await openTool(page, en["workbench.tools.captureTools"]);
  await dialog.getByRole("combobox", { name: "Write mode" }).click();
  await page.getByRole("option", { name: "Replace", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Select capture destination" })
    .click();
  const start = dialog.getByRole("button", { name: "Start capture" });
  const check = dialog.getByRole("checkbox", { name: "Confirm replacement" });
  await expect(check).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("capture-twins.png") });
  const advanced = dialog.getByRole("tab", { name: "Advanced" });
  await advanced.click();
  const source = dialog.getByText(
    /Source · Virtual serial · peer · Session second-session · Epoch 1/,
  );
  await expect(source).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("capture-twins-advanced.png"),
  });
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(
    /peer.*second-session.*Replace.*station-17.swb.*Review replacement/,
  );
  await expect(source).toBeInViewport({ ratio: 1 });
  const locate = dialog.getByRole("button", {
    name: "Review replacement…",
  });
  await expect(locate).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByTitle("Replace · " + filename).locator("bdi"),
  ).toHaveText(/17\.swb$/);
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await locate.press("Enter");
  await expect(check).toBeFocused({ timeout: 1800 });
  await expect(check).not.toBeChecked();
  await expect(start).toBeDisabled();
  await expect(dialog.getByText(filename, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await check.press("Space");
  await expect(start).toBeEnabled();
  await advanced.click();
  await expect(locate).toHaveCount(0);
  await expect(start).toHaveAccessibleDescription(
    /peer.*second-session.*Replace.*station-17.swb/,
  );
  await expect(start).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("capture-twins-ready.png") });
  await scan(page, '[role="dialog"]', info);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "capture.start",
      ),
    ),
  ).toEqual([]);
});

test("capture limits send exact MiB bytes and replacement requires confirmation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, {
    theme: "light",
    captureTarget,
    fileMetadata: metadata,
  });
  await page.goto("./#/");
  const unboundDialog = await openTool(page, "Capture and replay tools");
  await unboundDialog
    .getByRole("button", { name: "Select capture destination", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.filePickerCalls))
    .toEqual([
      { role: "captureTarget", generation: "1", captureNameHint: null },
    ]);
  await writeFile(
    info.outputPath("capture-picker-without-session.json"),
    JSON.stringify(
      await page.evaluate(() => window.workbenchFixture.filePickerCalls),
      null,
      2,
    ),
  );
  await expect(
    unboundDialog.getByRole("button", {
      name: en["workbench.tools.startCapture"],
      exact: true,
    }),
  ).toHaveAccessibleDescription(en["workbench.tools.recordingUnavailable"]);
  await unboundDialog.press("Escape");
  await expect(unboundDialog).toHaveCount(0);
  await openSession(page);
  const capture = page.getByRole("button", { name: "Capture", exact: true });
  await page.getByRole("textbox", { name: "Send draft", exact: true }).focus();
  // A programmatic click opens the tool without moving focus first.
  await capture.dispatchEvent("click");
  const captureDialog = page.getByRole("dialog", {
    name: "Capture",
    exact: true,
  });
  await expect(captureDialog).toBeVisible();
  await captureDialog.press("Escape");
  await expect(capture).toBeFocused();

  const dialog = await openTool(page, "Capture and replay tools");
  const start = dialog.getByRole("group", {
    name: "Start capture",
    exact: true,
  });
  const begin = dialog.getByRole("button", {
    name: "Start capture",
    exact: true,
  });
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  const advanced = dialog.getByRole("tabpanel", {
    name: "Advanced",
    exact: true,
  });
  const capacity = advanced.getByRole("textbox", {
    name: "Capacity (MiB)",
    exact: true,
  });
  const reserve = advanced.getByRole("textbox", {
    name: "Disk reserve (MiB)",
    exact: true,
  });
  await expect(capacity).toHaveValue("1024");
  await expect(reserve).toHaveValue("128");
  await dialog.getByRole("tab", { name: "Recording", exact: true }).click();
  await start
    .getByRole("button", { name: "Select capture destination", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.filePickerCalls))
    .toEqual([
      { role: "captureTarget", generation: "1", captureNameHint: null },
      {
        role: "captureTarget",
        generation: "1",
        captureNameHint: { deviceName: "Virtual serial", baudRate: "115200" },
      },
    ]);
  const recordingFile = start.getByRole("textbox", {
    name: "Recording file",
    exact: true,
  });
  await expect(recordingFile).toHaveValue("explicit-ui-fixture.swb");
  await expect(recordingFile).not.toBeEditable();
  await expect(dialog).toHaveAccessibleName("Capture and replay tools");
  const writeMode = start.getByRole("combobox", {
    name: "Write mode",
    exact: true,
  });
  await writeMode.click();
  const options = page.getByRole("listbox");
  await expect(options).toHaveAttribute("data-slot", "select-content");
  await options.getByRole("option", { name: "Replace", exact: true }).click();
  await expect(writeMode).toHaveText("Replace");
  await expect(recordingFile).toHaveValue("");
  await expect(begin).toBeDisabled();
  await expect(start.getByRole("checkbox")).toBeDisabled();
  await start
    .getByRole("button", { name: "Select capture destination", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.filePickerCalls.at(-1)),
    )
    .toEqual({
      role: "captureExistingTarget",
      generation: "1",
      captureNameHint: null,
    });
  await expect(
    start.getByRole("checkbox", {
      name: en["workbench.tools.confirmReplacement"],
    }),
  ).toBeEnabled();
  await expect(start.getByText("c".repeat(64), { exact: true })).toHaveCount(0);
  await dialog
    .getByRole("tab", { name: en["workbench.tools.playback"] })
    .click();
  const playback = dialog.getByRole("tabpanel");
  const recoveryDestination = playback.getByRole("textbox", {
    name: en["workbench.tools.recoveryDestinationFile"],
  });
  await expect(recoveryDestination).toHaveCount(0);
  await page.evaluate(
    ({ file, verification }) => {
      window.workbenchFixture.captureSources = [
        {
          ...file,
          reference: { ...file.reference, id: "capture-input" },
          name: "source.swb",
          mime: "application/octet-stream",
        },
      ];
      window.workbenchFixture.captureVerification = verification;
    },
    { file: captureTarget, verification },
  );
  await playback
    .getByRole("button", {
      name: en["workbench.tools.selectCapture"],
      exact: true,
    })
    .click();
  await expect(recoveryDestination).toHaveCount(0);
  await playback
    .getByRole("button", { name: en["workbench.tools.verify"], exact: true })
    .click();
  await expect(recoveryDestination).toHaveValue("");
  await playback
    .getByRole("button", {
      name: en["workbench.tools.selectRecoveryTarget"],
      exact: true,
    })
    .click();
  await expect(recoveryDestination).toHaveValue("explicit-ui-fixture.swb");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.filePickerCalls.at(-1)?.role),
    )
    .toBe("captureTarget");
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  for (const input of [capacity, reserve]) {
    const original = await input.inputValue();
    await pasteLines(input, "1\n2");
    await expect(input).toHaveValue("1 2");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(begin).toBeDisabled();
    await input.fill(original);
  }
  await capacity.fill("2.5");
  await expect(capacity).toHaveAttribute("aria-invalid", "true");
  await expect(reserve).toHaveAttribute("aria-invalid", "false");
  await expect(capacity).toHaveAccessibleDescription(/1.*17592186044415/);
  await dialog.getByRole("tab", { name: "Recording", exact: true }).click();
  await expect(begin).toHaveAccessibleDescription(/Advanced/);
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  await dialog.screenshot({ path: info.outputPath("capture-capacity.png") });
  await expect(begin).toBeDisabled();
  await capacity.fill("2");
  await reserve.fill("1");
  await expect(capacity).toHaveAttribute("aria-invalid", "false");
  await expect(reserve).toHaveAttribute("aria-invalid", "false");
  await expect(begin).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "capture.start",
      ),
    ),
  ).toEqual([]);
  await dialog.getByRole("tab", { name: "Recording", exact: true }).click();
  await start
    .getByRole("checkbox", { name: "Confirm replacement", exact: true })
    .check();
  await expect(begin).toBeEnabled();
  await expect(start.getByRole("checkbox")).toHaveAccessibleDescription(
    /explicit-ui-fixture.swb/,
  );
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  await expect(begin).toHaveAccessibleDescription(
    /Replace.*explicit-ui-fixture.swb/,
  );
  await dialog.getByRole("tab", { name: "Recording", exact: true }).click();
  await start.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("capture-mib-replacement.png"),
  });
  await scan(page, '[role="dialog"]', info);
  await begin.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (c) => c.actionId === "capture.start",
        ),
      ),
    )
    .toHaveLength(1);
  const call = await page.evaluate(() =>
    window.workbenchFixture.invocations.find(
      (c) => c.actionId === "capture.start",
    ),
  );
  expect(call?.params).toMatchObject({
    mode: "raw",
    writeMode: "replace",
    sessionRefs: [
      {
        hostId: "workbench-gui-host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
    ],
    storageLimits: { capacityBytes: "2097152", reserveBytes: "1048576" },
    expectedFingerprint: "c".repeat(64),
    targetRef: captureTarget.reference,
  });
  expect(call?.target).toEqual({
    hostId: "workbench-gui-host",
    kind: "file",
    id: "capture-target",
  });
});
