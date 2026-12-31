import {
  confirmWhilePressed,
  holdEnter,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { auditAccessibility } from "./accessibility";
import { pasteLines } from "./automation-hex";
import { buildOfflineFraming } from "../../scripts/test-fixtures/offline-plugin.mjs";
import { readAnomalyPeer, scanAnomalyFrames } from "./framing-anomaly-peer";
import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import type { Operation, StreamItem } from "@serial-workbench/contracts";
import { builtinAutomation } from "./json-fixtures";
import {
  validateActionSpec,
  validateNodePackageManifest,
} from "../../packages/contracts/src/generated/validators.mjs";
import {
  decodeModbusFrame,
  encodeModbusFrame,
} from "../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { xyCaptureFixture } from "./xy-capture.fixture";
import {
  fixtureDevice,
  observations,
  publishSessionChange,
  replaceRawReader,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { rxSource, workbenchStreamItems } from "./workbench-stream.fixture";

import {
  codecDigest,
  codecLocators,
  codecSource,
  frameHex,
} from "../script-codec-scenario";
import { openVerifiedFrame } from "./verified-frame.fixture";

test("the selected frame reaches the managed worker and returns its decoded result", async ({
  page,
}, info) => {
  // Tauri 给启动样式添加 nonce，运行时编辑器样式也必须能在这份策略下加载。
  await page.route("**/", async (route) => {
    const response = await route.fetch();
    const nonce = crypto.randomUUID();
    await route.fulfill({
      response,
      headers: {
        ...response.headers(),
        "content-security-policy": `style-src 'self' 'nonce-${nonce}'`,
      },
      body: (await response.text()).replace(
        "<style>",
        `<style nonce="${nonce}">`,
      ),
    });
  });
  await page.exposeFunction("confirmedFrameCodec", async (intent: unknown) => {
    // 仅执行事先确定的样例。页面提交的内容只用来核对确认意图。
    const sample = {
      language: "js",
      source: codecSource,
      sourceSha256: codecDigest,
    };
    expect(intent).toMatchObject(sample);
    const worker = new Worker(
      new URL(
        "../../crates/host/src/node_backend/script-worker.mjs",
        import.meta.url,
      ),
      { workerData: sample },
    );
    try {
      const [result] = await once(worker, "message");
      expect(result).toEqual({
        kind: "completed",
        logs: ["a5 01 02 00 a6"],
        value: { channel: 1, reading: 2 },
      });
      return result;
    } finally {
      await worker.terminate();
    }
  });
  const script: unknown = builtinAutomation.contributes.actions.find(
    (entry) => entry.actionId === "swb.builtin.automation.script",
  );
  if (!validateActionSpec(script))
    throw new Error("Missing signed script action");
  const { dialog } = await openVerifiedFrame(
    page,
    frameHex.split(" ").map((byte) => Number.parseInt(byte, 16)),
    { script, fixedOnly: true },
  );
  const range = "Bytes 0 to 5 (exclusive), events 3 to 4 (exclusive)";
  await expect(page.locator(codecLocators.length)).toHaveValue("5");
  const frame = page.locator(codecLocators.frame);
  await expect(frame.locator("span").filter({ hasText: range })).toBeVisible();
  await frame.getByRole("button", { name: "Use in script" }).click();
  await expect(
    frame.getByRole("button", { name: "Selected for script" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("button", { name: en["workbench.tools.more"] })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: "Run script", exact: true }).click();
  const tool = page.getByRole("dialog", { name: "Run script", exact: true });
  await expect(tool.getByText(range, { exact: true })).toBeVisible();
  await tool
    .getByRole("button", { name: "Insert snippet", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Frame codec", exact: true })
    .click();
  const editor = tool.locator(".script-source-editor");
  await expect(
    editor.locator(".cm-line").filter({ hasText: "encode(2, -300)" }),
  ).toBeAttached();
  await page.screenshot({ path: info.outputPath("script-nonce.png") });
  await expect(editor.locator(".cm-scroller")).toHaveCSS("display", "flex");
  await expect(editor.locator(".cm-selectionBackground").first()).toBeVisible();
  await expect(
    editor.locator(".cm-line").filter({ hasText: "encode(2, -300)" }),
  ).toBeInViewport();
  await tool.getByRole("button", { name: "Insert session frame" }).click();
  await page.locator(codecLocators.review).click();
  const confirmation = page.locator(codecLocators.confirm);
  await page.locator(codecLocators.sourceToggle).click();
  expect(await confirmation.locator("details pre code").textContent()).toBe(
    codecSource,
  );
  await expect(page.locator(codecLocators.digest)).toBeVisible();
  await expect(page.locator(codecLocators.digest)).toHaveText(codecDigest);
  await confirmation
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  await expect(tool.getByRole("status")).toHaveText("Completed");
  const output = page.locator(codecLocators.output);
  const details = page.locator(codecLocators.hostTrigger);
  await details.press("Enter");
  await expect(page.locator(codecLocators.host)).toContainText(
    "Host workbench-gui-host · Session session · Epoch 1",
  );
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();
  await expect(output.getByRole("listitem")).toHaveText("a5 01 02 00 a6");
  await expect(output.locator("pre")).toHaveText(
    '{\n  "channel": 1,\n  "reading": 2\n}',
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.confirmedScripts),
  ).toMatchObject([{ language: "js", sourceSha256: codecDigest }]);
});

test("a verified session frame populates a codec or inserts at the cursor without execution", async ({
  page,
}) => {
  const actionId = "swb.builtin.automation.script";
  const script: unknown = builtinAutomation.contributes.actions.find(
    (entry) => entry.actionId === actionId,
  );
  if (!validateActionSpec(script))
    throw new Error("Missing signed script action");
  const { dialog } = await openVerifiedFrame(page, [0xa5, 1, 2, 0, 0xa6], {
    script,
  });
  await dialog.getByRole("button", { name: "Use in script" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("button", { name: en["workbench.tools.more"] })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: "Run script", exact: true }).click();
  const tool = page.getByRole("dialog", { name: "Run script", exact: true });
  const insert = tool.getByRole("button", { name: "Insert session frame" });
  const editor = tool.getByRole("textbox", { name: "Source code" });
  const literal = "Uint8Array.of(0xa5, 0x01, 0x02, 0x00, 0xa6)";
  await insert.click();
  await expect(editor).toBeFocused();
  await editor.press("Control+End");
  await expect(editor).toContainText(literal);
  await expect(editor).toContainText("return decode(bytes)");
  await editor.press("Control+z");
  await expect(editor).toHaveText("");

  const snippets = tool.getByRole("button", {
    name: "Insert snippet",
    exact: true,
  });
  await expect(snippets).toHaveAttribute("aria-haspopup", "menu");
  await snippets.press("ArrowDown");
  // 模态菜单展开后，触发器所在的对话框暂时从无障碍树隐藏。
  await expect(
    page
      .locator("[role=dialog] button[aria-haspopup=menu]")
      .filter({ hasText: /^Insert snippet$/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await page
    .getByRole("menuitem", { name: "Frame codec", exact: true })
    .click();
  await expect(editor).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("encode(2, -300)");
  await insert.click();
  await expect(editor).toContainText("const bytes = " + literal + ";");
  await expect(editor).toContainText("return decode(bytes)");
  await editor.press("Control+z");
  await expect(editor).toContainText("const bytes = encode(2, -300);");
  await editor.press("Control+z");
  await expect(editor).toHaveText("");

  const prefix = "export default () => ";
  await editor.fill(prefix + "null;");
  await editor.press("Control+End");
  await editor.press("ArrowLeft");
  for (let i = 0; i < 4; i++) await editor.press("Shift+ArrowLeft");
  await insert.click();
  await expect(editor).toHaveText(prefix + literal + ";");
  await editor.press("Control+z");
  await expect(editor).toHaveText(prefix + "null;");
  expect(
    await page.evaluate(
      (id) => ({
        native: window.workbenchFixture.confirmedScripts,
        generic: window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ),
      }),
      actionId,
    ),
  ).toEqual({ native: [], generic: [] });
});

test("workspace field columns survive reload and apply to a live table", async ({
  page,
}) => {
  const { dialog } = await openVerifiedFrame(page, undefined, {
    prepareWorkspace: async () => {
      await page
        .getByRole("button", { name: "Workspace", exact: true })
        .click();
      const editor = page.getByRole("dialog", {
        name: "Workspace",
        exact: true,
      });
      await editor.getByText("Field table columns", { exact: true }).click();
      const width = editor.getByRole("textbox", { name: "Value width (px)" });
      await width.fill("192");
      await editor.getByRole("checkbox", { name: "Show unit" }).click();
      expect(
        await page.evaluate(() => window.workbenchFixture.workspaceWrites),
      ).toEqual([]);
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.workbenchFixture.workspaceWrites.at(-1)?.layout
                .fieldColumns,
          ),
        )
        .toEqual({ valueWidth: 192, hideUnit: true });
      await expect(
        editor.getByText("Workspace saved", { exact: true }),
      ).toBeVisible();
      await page.reload();
    },
  });
  await dialog.getByLabel(en["workbench.fields.definition"]).fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: [
        {
          id: "temperature",
          kind: "integer",
          byteOffset: 1,
          width: 1,
          order: "big",
          unit: "°C",
        },
      ],
    }),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fieldTable.follow"] })
    .click();
  const table = dialog.getByRole("table", {
    name: en["workbench.fieldTable.title"],
  });
  await expect(
    table.getByRole("rowheader", { name: "temperature" }),
  ).toBeVisible();
  await expect(
    table.getByRole("columnheader", { name: "Unit", exact: true }),
  ).toHaveCount(0);
  await expect(table).not.toContainText("°C");
  await expect(table).toContainText(en["workbench.fieldTable.complete"]);
  const value = table.getByRole("columnheader", { name: "Value", exact: true });
  for (const width of [420, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    await expect
      .poll(async () => (await value.boundingBox())?.width)
      .toBeCloseTo(192, 0);
  }
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("structured field table follows verified frames, reports quality and drops the source after a gap", async ({
  page,
}, info) => {
  const { dialog, emit, rx, fileRef, sample, action, anchorPage } =
    await openVerifiedFrame(page);
  const definition = dialog.getByLabel(en["workbench.fields.definition"]);
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: [
        {
          id: "temperature",
          kind: "integer",
          byteOffset: 1,
          width: 1,
          order: "big",
          unit: "°C",
          calibration: {
            kind: "table",
            revision: "temp-1",
            interpolation: "exact",
            points: [
              { raw: "24", value: "24.6" },
              { raw: "73", value: "73.1" },
            ],
          },
        },
        {
          id: "sum",
          kind: "checksum",
          byteOffset: 2,
          order: "big",
          algorithm: "sum",
          coverageStart: 1,
          coverageEnd: 2,
        },
      ],
    }),
  );
  const follow = dialog.getByRole("button", {
    name: en["workbench.fieldTable.follow"],
  });
  await follow.click();
  const table = dialog.getByRole("table", {
    name: en["workbench.fieldTable.title"],
  });
  const row = table.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "temperature", exact: true }),
  });
  await expect(row).toContainText("24.6");
  await expect(row).toContainText("°C");
  await expect(row).toContainText(en["workbench.fieldTable.complete"]);
  await table.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("structured-fields-narrow.png"),
  });

  await emit([rx(4, 3, [0x00, 0xaa, 73])]);
  await expect(
    dialog.getByText(en["workbench.fieldTable.waiting"]),
  ).toBeVisible();
  await expect(row).toContainText("24.6");
  await emit([rx(5, 6, [73])]);
  await expect(row).toContainText("73.1");
  await emit([rx(6, 7, [0xaa, 43, 43])]);
  await expect(row).toContainText(en["workbench.fieldTable.unmapped"]);
  await emit([rx(7, 10, [0xaa, 24, 25])]);
  await expect(row).toContainText(en["workbench.fieldTable.checksumFailed"]);
  await expect(
    dialog.getByText("RX Bytes [10, 13)", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1240, height: 760 });
  await table.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("structured-fields-wide.png"),
  });

  await emit([
    {
      kind: "reader_gap",
      gap: {
        hostId: fileRef.hostId,
        instanceEpoch: sample.event.instanceEpoch,
        sessionId: sample.event.sessionId,
        sessionEpoch: sample.event.sessionEpoch,
        reason: "reader_overflow",
        missingEventRange: { start: "8", end: "9" },
      },
    },
    rx(9, 13, [0xaa, 73, 73]),
  ]);
  await expect(table).toHaveCount(0);
  await expect(
    dialog.getByText(en["workbench.fieldTable.sourceChanged"], { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (item) => item.actionId === id,
        ).length,
      action.actionId,
    ),
  ).toBe(1);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    anchorPage("live-field-after-gap", 9, 13, [0xaa, 73, 73]),
  );
  await dialog
    .getByLabel(en["workbench.framing.start"], { exact: true })
    .fill("9");
  await dialog
    .getByLabel(en["workbench.framing.end"], { exact: true })
    .fill("10");
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();
  await expect(
    dialog.getByRole("region", { name: en["workbench.framing.results"] }),
  ).toContainText("AA 49 49");
  await follow.click();
  await expect(row).toContainText("73.1");
  await dialog
    .getByRole("button", { name: en["workbench.fieldTable.reveal"] })
    .click();
  await page
    .getByRole("button", { name: en["lifecycle.discard"], exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString().trim()))
    .toBe("AA 49 49");
});

async function openLossDiagnostics(page: Page) {
  await page
    .getByRole("button", { name: en["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", {
      name: en["workbench.tools.diagnostics"],
      exact: true,
    })
    .click();
  const guide = page.getByRole("dialog", {
    name: en["workbench.tools.diagnostics"],
    exact: true,
  });
  await guide
    .getByRole("combobox", { name: en["workbench.guide.check"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.guide.lossProblem"],
      exact: true,
    })
    .click();
  return guide;
}

async function revokeReceiveAccess(page: Page) {
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.deniedRawSessions.push("session");
      return fixture.endRaw(
        { code: "PERMISSION_DENIED", message: "Revoked", retryable: false },
        "session",
      );
    }),
  ).toBe(1);
}

async function openFramingRange(
  page: Page,
  language: "zh" | "en",
  receive: boolean,
) {
  const action = framingAction();
  const body = Buffer.from(JSON.stringify({ frames: [], incompleteBytes: 0 }));
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
    observations,
    framing: {
      action,
      page: {
        fileRef: {
          hostId: "workbench-gui-host",
          kind: "plugin_result",
          id: "empty-framing",
          revision: "1",
        },
        offset: "0",
        nextOffset: String(body.length),
        totalBytes: String(body.length),
        bytesBase64: body.toString("base64"),
        fingerprint: createHash("sha256").update(body).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  const t = language === "zh" ? zhCN : en;
  await page
    .getByRole("button", {
      name: language === "zh" ? "打开 Virtual serial" : "Open Virtual serial",
    })
    .click();
  if (receive) {
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await page.evaluate(
      (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
      rxSource(),
    );
    await expect(page.getByRole("log")).toContainText("OK");
  }
  await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: t["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: t["workbench.tools.framing"],
  });

  return { action, dialog, t };
}

for (const language of ["zh", "en"] as const) {
  test(`framing range keeps the committed target during preedit (${language})`, async ({
    page,
  }, info) => {
    const { action, dialog, t } = await openFramingRange(page, language, true);
    await page.setViewportSize({
      width: language === "zh" ? 420 : 890,
      height: 560,
    });
    const start = dialog.getByLabel(t["workbench.framing.start"], {
      exact: true,
    });
    const end = dialog.getByLabel(t["workbench.framing.end"], { exact: true });
    const recent = dialog.getByRole("button", {
      name: t["workbench.framing.useReceived"],
    });
    const scan = dialog.getByRole("button", {
      name: t["workbench.framing.scan"],
      exact: true,
    });
    const calls = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations
            .filter((call) => call.actionId === id)
            .map((call) => call.params),
        action.actionId,
      );
    await expect(start).toHaveValue("3");
    await expect(end).toHaveValue("4");
    await start.fill("1");
    await end.fill("50");
    await start.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("8");
      await expect(start).toHaveValue("18");
      await recent.hover();
      await page.screenshot({
        path: info.outputPath("range-preedit.png"),
        animations: "disabled",
      });
      await page.mouse.down();
      try {
        await commit("7");
      } finally {
        await page.mouse.up();
      }
    });
    await expect(start).toHaveValue("17");
    await expect(end).toHaveValue("50");
    await expect(start).toBeFocused();
    await end.press("End");
    await withComposition(page, async (compose) => {
      await compose("0");
      await expect(end).toHaveValue("500");
      await scan.hover();
      await confirmWhilePressed(page, scan, () => compose(""));
    });
    await expect(end).toHaveValue("50");
    await expect(end).toBeFocused();
    expect(await calls()).toEqual([]);
    await scan.press("Enter");
    const summary = dialog
      .getByRole("region", { name: t["workbench.framing.results"] })
      .getByRole("status");
    await expect(summary).toBeFocused();
    expect(await calls()).toEqual([
      {
        startEventSeq: "17",
        endEventSeq: "50",
        maxFrameLength: 4096,
        fixedLength: 8,
      },
    ]);
    const header = dialog.getByLabel(t["workbench.framing.header"], {
      exact: true,
    });
    await header.focus();
    await withComposition(page, async (compose) => {
      await compose("x");
      await expect(header).toHaveValue("x");
      await expect(header).toHaveAttribute("aria-invalid", "false");
      await expect(summary).not.toContainText(t["workbench.framing.previous"]);
      await expect(scan).toBeDisabled();
      await compose("");
    });
    await expect(header).toHaveValue("");
    await expect(scan).toBeEnabled();
    await expect(summary).not.toContainText(t["workbench.framing.previous"]);
    await recent.click();
    await expect(start).toHaveValue("3");
    await expect(end).toHaveValue("4");
    await expect(summary).toContainText(t["workbench.framing.previous"]);
    await page.setViewportSize({ width: 420, height: 560 });
    await start.fill("18446744073709551614");
    await end.fill("18446744073709551615");
    await end.press("End");
    await expect(scan).toBeEnabled();
    await page.screenshot({
      path: info.outputPath("range-long.png"),
      animations: "disabled",
    });
    for (const field of [start, end]) {
      expect(
        await field.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await expect(field).toHaveJSProperty("scrollLeft", 0);
    }
    expect(await calls()).toHaveLength(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("framing preserves the typed range without RX and validates active boundaries", async ({
  page,
}, info) => {
  const { action, dialog } = await openFramingRange(page, "zh", false);
  await page.setViewportSize({ width: 420, height: 560 });
  const scan = dialog.getByRole("button", { name: "扫描帧", exact: true });
  const start = dialog.getByLabel(zhCN["workbench.framing.start"], {
    exact: true,
  });
  const end = dialog.getByLabel(zhCN["workbench.framing.end"], { exact: true });
  await start.fill("9007199254740993");
  await end.fill("9007199254742018");
  await expect(end).toHaveAccessibleDescription(/1024/);
  await end.fill("9007199254742017");
  await dialog.getByRole("button", { name: "使用已接收范围" }).click();
  await expect(
    dialog.getByText(zhCN["workbench.framing.noRange"]),
  ).toBeVisible();
  await expect(start).toHaveValue("9007199254740993");
  await expect(end).toHaveValue("9007199254742017");
  const mode = async (key: "markers" | "length" | "delimiter" | "silence") => {
    await dialog
      .getByRole("combobox", { name: zhCN["workbench.framing.mode"] })
      .click();
    await page
      .getByRole("option", {
        name: zhCN[`workbench.framing.${key}`],
        exact: true,
      })
      .click();
  };
  const limit = dialog.getByLabel(zhCN["workbench.framing.limit"], {
    exact: true,
  });
  const footer = dialog.getByLabel(zhCN["workbench.framing.footer"], {
    exact: true,
  });
  await mode("markers");
  await expect(scan).toBeDisabled();
  await expect(footer).toHaveAccessibleDescription(/HEX/);
  await footer.fill("0A");
  await limit.fill("2");
  await mode("length");
  const offset = dialog.getByLabel(zhCN["workbench.framing.offset"], {
    exact: true,
  });
  await offset.fill("1");
  await expect(offset).toHaveAttribute("aria-invalid", "true");
  await expect(scan).toBeDisabled();
  await offset.fill("0");
  await expect(scan).toBeEnabled();
  await mode("delimiter");
  await expect(limit).toHaveAccessibleDescription(/3 字节/);
  await dialog.getByLabel(zhCN["workbench.framing.delimiterHex"]).fill("0A");
  await expect(scan).toBeEnabled();
  await mode("silence");
  await expect(footer).toHaveCount(0);
  await expect(scan).toBeDisabled();
  const gap = dialog.getByLabel(zhCN["workbench.framing.idle"], {
    exact: true,
  });
  await gap.fill("6000012");
  await expect(gap).toHaveValue("6000012");
  await expect(gap).toHaveAccessibleDescription(/60000/);
  const rightEdge = await end.boundingBox();
  const submitBox = await scan.boundingBox();
  expect(
    Math.abs(submitBox!.x + submitBox!.width - rightEdge!.x - rightEdge!.width),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("framing-idle-zh.png") });
  expect(
    await dialog
      .locator(".workbench-dialog-body")
      .evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await gap.fill("60000");
  await expect(scan).toBeEnabled();
  await scan.press("Enter");
  const results = dialog.getByRole("region", {
    name: zhCN["workbench.framing.results"],
  });
  await expect(results.getByRole("status")).toBeFocused();
  await expect(results).toContainText("帧数 0");
  const evidence = await page.evaluate((id) => {
    const { invocations, sentBytes } = window.workbenchFixture;
    return {
      scans: invocations
        .filter((call) => call.actionId === id)
        .map((call) => call.params),
      sentBytes,
      writes: invocations.filter((call) => call.actionId === "session.tx"),
    };
  }, action.actionId);
  expect(evidence).toEqual({
    scans: [
      {
        startEventSeq: "9007199254740993",
        endEventSeq: "9007199254742017",
        maxFrameLength: 2,
        idleTimeoutMs: 60000,
      },
    ],
    sentBytes: [],
    writes: [],
  });
  await results.getByRole("button", { name: "返回分帧参数" }).click();
  await expect(start).toBeFocused();
  await mode("markers");
  await expect(footer).toHaveValue("0A");
});

test("long framing results keep a summary and render only the requested preview page", async ({
  page,
}, info) => {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-framing/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid framing manifest");
  const action = manifest.contributes.parsers[0];
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (!action || sample?.kind !== "source")
    throw new Error("Missing framing and RX fixtures");

  const { hostId, sessionId, sessionEpoch, eventSeq } = sample.event;
  const eventEnd = String(BigInt(eventSeq) + 1n);
  const start = 9_007_199_254_741_100n;
  const long = Buffer.concat([
    Buffer.alloc(256, 0xa1),
    Buffer.alloc(256, 0xb2),
    Buffer.alloc(88, 0xc3),
  ]);
  const short = Buffer.from([0xde, 0xad]);
  const raw = Buffer.concat([long, short, Buffer.from([0xe1, 0xe2])]);
  const frame = (bytes: Buffer, offset: bigint) => ({
    bytesBase64: bytes.toString("base64"),
    source: {
      hostId,
      sessionId,
      sessionEpoch,
      direction: "rx",
      byteStart: String(offset),
      byteEnd: String(offset + BigInt(bytes.length)),
      eventStart: eventSeq,
      eventEnd,
    },
  });
  const body = Buffer.from(
    JSON.stringify({
      frames: [frame(long, start), frame(short, start + BigInt(long.length))],
      incompleteBytes: 2,
    }),
  );
  await page.setViewportSize({ width: 420, height: 460 });
  await seedWorkbenchFixture(page, {
    language: "en",
    observations,
    framing: {
      action,
      page: {
        fileRef: {
          hostId,
          kind: "plugin_result",
          id: "long-framing-preview",
          revision: "1",
        },
        offset: "0",
        nextOffset: String(body.length),
        totalBytes: String(body.length),
        bytesBase64: body.toString("base64"),
        fingerprint: createHash("sha256").update(body).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const received = {
    ...sample.event,
    kind: "rx",
    payload: {
      bytesBase64: raw.toString("base64"),
      byteStart: String(start),
      byteEnd: String(start + BigInt(raw.length)),
    },
  };
  await page.evaluate(
    (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
    received,
  );
  const status = page
    .locator(".workbench-stream-totals")
    .getByRole("button", { name: en["workbench.metrics"], exact: true });
  await status.press("Enter");
  const metrics = page.getByRole("dialog", {
    name: en["workbench.metrics"],
    exact: true,
  });
  const frames = metrics.getByRole("button", {
    name: en["workbench.tools.framing"],
  });
  const sessionMetrics = metrics.getByRole("region", {
    name: en["workbench.sessionMetrics"],
    exact: true,
  });
  const sessionCount = sessionMetrics
    .getByText(en["workbench.frameCounts"], { exact: true })
    .locator("..")
    .locator("dd");
  await expect(frames).toBeVisible();
  await expect(sessionCount).toHaveText(en["workbench.metricUnavailable"]);
  expect(
    await sessionMetrics.evaluate(
      (node) => node.scrollWidth <= node.clientWidth,
    ),
  ).toBe(true);
  await frames.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await expect(dialog).toBeVisible();
  const scans = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      action.actionId,
    );
  expect(await scans()).toBe(0);
  const scanButton = dialog.getByRole("button", {
    name: en["workbench.framing.scan"],
  });
  const marker = dialog.getByLabel(en["workbench.framing.header"], {
    exact: true,
  });
  const stop = dialog.getByLabel(en["workbench.framing.end"], { exact: true });
  const savedEnd = await stop.inputValue();
  const frameLength = dialog.getByLabel(en["workbench.framing.fixedLength"], {
    exact: true,
  });
  await expect(
    dialog.getByLabel(en["workbench.framing.start"], { exact: true }),
  ).toBeFocused();
  await expect(scanButton).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: info.outputPath("framing-start-narrow.png"),
  });
  await page.setViewportSize({ width: 1240, height: 760 });
  await dialog.screenshot({ path: info.outputPath("framing-start-wide.png") });
  const invalidMarker = "AB".padEnd(128) + "G";
  await marker.focus();
  await page.keyboard.insertText(invalidMarker);
  await expect(marker).toHaveValue(invalidMarker);
  await expect(marker).toHaveAccessibleDescription(/128 characters/);
  await expect(scanButton).toBeDisabled();
  await marker.press("Enter");
  await marker.fill("");
  await stop.selectText();
  await page.keyboard.insertText("184467440737095516150");
  await expect(stop).toHaveValue("184467440737095516150");
  await expect(stop).toHaveAccessibleDescription(/positive event/);
  await expect(scanButton).toBeDisabled();
  await stop.fill(savedEnd);
  await pasteLines(marker, "A\r\nB");
  await expect(marker).toHaveValue("A B");
  await expect(marker).toHaveAccessibleDescription(/complete HEX/);
  await expect(scanButton).toBeDisabled();
  expect(
    Math.abs(
      (await marker.boundingBox())!.y - (await scanButton.boundingBox())!.y,
    ),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("framing-error.png") });
  await auditAccessibility(page, info, "framing-invalid");
  await pasteLines(marker, "AA\nBB");
  await expect(scanButton).toBeEnabled();
  const escapeByte = dialog.getByLabel(en["workbench.framing.escape"], {
    exact: true,
  });
  await escapeByte.fill("bb");
  await expect(escapeByte).toHaveAccessibleDescription(/escape byte/);
  await expect(scanButton).toBeDisabled();
  await escapeByte.clear();
  await marker.clear();
  await expect(marker).toHaveValue("");
  await pasteLines(frameLength, "1\n2");
  await expect(frameLength).toHaveValue("1 2");
  await expect(scanButton).toBeDisabled();
  await frameLength.fill("8");
  await expect(frameLength).toHaveValue("8");
  await expect(scanButton).toBeEnabled();
  await frameLength.dispatchEvent("compositionstart", { data: "" });
  await frameLength.press("Enter");
  await frameLength.dispatchEvent("compositionend", { data: "" });
  expect(await scans()).toBe(0);
  await page.setViewportSize({ width: 420, height: 460 });
  await frameLength.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(
      dialog.getByRole("status").filter({ hasText: "Frames 2" }),
    ).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  expect(await scans()).toBe(1);
  const results = dialog.getByRole("region", {
    name: en["workbench.framing.results"],
  });
  const summaryText = "Frames 2 · Unframed bytes 2 · This page";
  const counts = results.getByText(summaryText, {
    exact: true,
  });
  await expect(counts).toBeVisible();
  const end = dialog.getByLabel(en["workbench.framing.end"], { exact: true });
  const originalEnd = await end.inputValue();
  const request = results.getByText(/^Requested events /);
  const originalRequest = await request.innerText();
  const rangeButton = results.getByRole("button", {
    name: new RegExp("Show bytes in receive view.*Bytes " + start + " to "),
  });
  await expect(rangeButton).toBeVisible();
  expect(
    await rangeButton.evaluate(
      (node) =>
        node.scrollWidth <= node.clientWidth + 1 &&
        node.scrollHeight <= node.clientHeight + 1,
    ),
  ).toBe(true);
  await end.fill((BigInt(originalEnd) + 1n).toString());
  await expect(
    results.getByText(en["workbench.framing.previous"]),
  ).toBeVisible();
  await expect(counts).toBeVisible();
  await expect(request).toHaveText(originalRequest);
  expect(
    await results.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await end.fill(originalEnd);
  await expect(results.getByText(en["workbench.framing.previous"])).toHaveCount(
    0,
  );
  expect(await scans()).toBe(1);
  await expect(results.getByText("DE AD", { exact: true })).toBeVisible();
  await expect(results).not.toContainText("A1 A1");
  const escapes = dialog.getByText(en["workbench.escape.title"], {
    exact: true,
  });
  await escapes.click();
  const importFrame = dialog.getByRole("combobox", {
    name: en["workbench.escape.sample"],
  });
  await importFrame.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(importFrame).toBeFocused();
  await importFrame.click();
  await page
    .getByRole("option", {
      name: `Bytes [${start + 600n}, ${start + 602n})`,
      exact: true,
    })
    .click();
  const escapedInput = dialog.getByRole("textbox", {
    name: en["workbench.escape.input"],
  });
  await expect(escapedInput).toHaveValue("DE AD");
  await expect(escapedInput).toBeFocused();
  await expect(escapedInput).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("slip-import.png") });
  await expect(importFrame).toBeDisabled();
  await end.fill("0");
  await expect(importFrame).toHaveCount(0);
  await expect(escapedInput).toHaveValue("DE AD");
  await results.getByRole("button", { name: "Back to settings" }).click();
  await expect(end).toBeFocused();
  await end.fill(originalEnd);
  await dialog
    .getByRole("button", { name: en["workbench.escape.encode"] })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: en["workbench.escape.output"] }),
  ).toHaveValue("C0 DE AD C0");
  await escapedInput.clear();
  await escapes.click();
  const summary = results.getByRole("button", {
    name: "Long record · 600 B",
    exact: true,
  });
  await expect(summary).toBeVisible();
  await expect(summary.locator("svg")).toBeVisible();
  await summary.screenshot({ path: info.outputPath("frame-closed.png") });
  await holdEnter(page, summary);
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  const preview = results.locator("pre");
  const next = results.getByRole("button", {
    name: en["workbench.longRecordNext"],
  });
  const previous = results.getByRole("button", {
    name: en["workbench.longRecordPrevious"],
  });
  await expect(preview).toHaveText("A1 ".repeat(255) + "A1");
  await expect(previous).toBeDisabled();
  await preview.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  await holdEnter(page, next);
  await expect(next).toBeFocused();
  await expect(preview).toHaveText("B2 ".repeat(255) + "B2");
  expect(await preview.evaluate((node) => node.scrollTop)).toBe(0);
  await dialog.screenshot({
    path: info.outputPath("framing-preview-narrow.png"),
  });
  await page.setViewportSize({ width: 1240, height: 760 });
  await next.press("Enter");
  await expect(next).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(preview).toHaveText("C3 ".repeat(87) + "C3");
  await expect(
    results.getByText(`Byte offset [${start + 512n}, ${start + 600n}) · 3/3`),
  ).toBeVisible();
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(preview).toHaveText("B2 ".repeat(255) + "B2");
  await summary.press("Enter");
  await expect(preview).toHaveCount(0);
  await expect(summary).toBeFocused();
  await summary.press("Enter");
  await expect(preview).toHaveText("B2 ".repeat(255) + "B2");
  expect(await scans()).toBe(1);
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();
  await expect.poll(scans).toBe(2);
  await expect(
    dialog.getByRole("button", { name: en["workbench.framing.scan"] }),
  ).toBeEnabled();
  await expect(counts).toBeVisible();
  await expect(results.getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(status).toBeFocused();

  await page.setViewportSize({ width: 420, height: 460 });
  await status.press("Enter");
  const loss = metrics.getByRole("button", {
    name: en["workbench.tools.inspectGaps"],
  });
  await loss.click();
  const guide = page.getByRole("dialog", {
    name: en["workbench.tools.diagnostics"],
    exact: true,
  });
  const pageLabel = guide.getByText(en["workbench.guide.framingPage"], {
    exact: true,
  });
  await expect(pageLabel).toBeVisible();
  await expect(pageLabel.locator("..").locator("dd")).toContainText(
    summaryText,
  );
  await expect(
    guide.getByText(en["workbench.guide.slaveTask"], { exact: true }),
  ).toHaveCount(0);
  expect(
    await guide
      .locator(".workbench-diagnostics")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await status.press("Enter");
  await expect(frames).toBeVisible();
  await expect(sessionCount).toHaveText(en["workbench.metricUnavailable"]);
  await revokeReceiveAccess(page);
  await expect(loss).toHaveCount(0);
  await expect(frames).toHaveCount(0);
  await expect(sessionCount).toHaveText(en["workbench.metricUnavailable"]);
  await expect(
    metrics.getByText("115200 / 8N1", { exact: true }),
  ).toBeVisible();
  await expect(metrics.getByText("222 B/s", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(metrics).toBeHidden();
  await openLossDiagnostics(page);
  await expect(
    guide.getByText(en["workbench.diagnostics.permissionDenied"]),
  ).toBeVisible();
  await expect(pageLabel).toHaveCount(0);
  await expect(guide).not.toContainText(summaryText);
  expect(await scans()).toBe(2);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

function fixtureResult(
  id: string,
  pdu?: object,
  options: {
    exceptionCode?: number;
    ignoredFrames?: number;
    txSeq?: number;
    offset?: number;
    retryStopped?: "partial_frame" | "lease_budget";
    late?: boolean;
  } = {},
) {
  const { txSeq = 6, offset = 12, exceptionCode, ignoredFrames = 0 } = options;
  const receivedNs = options.late ? "1150000000" : "105000000";
  const wire = pdu && encodeModbusFrame("rtu", "response", { unitId: 1, pdu });
  const fileRef = {
    hostId: "workbench-gui-host",
    kind: "plugin_result",
    id,
    revision: "1",
  };
  const point = (eventSeq: string, monoNs: string) => ({
    eventSeq,
    monoNs,
    clockId: "register-clock",
    source: "host_read",
    resolutionNs: "1000000",
  });
  const response = wire && {
    bytesBase64: Buffer.from(wire).toString("base64"),
    source: {
      hostId: fileRef.hostId,
      sessionId: "session",
      sessionEpoch: "1",
      direction: "rx",
      eventStart: String(txSeq + 1),
      eventEnd: String(txSeq + 2),
      byteStart: String(offset),
      byteEnd: String(offset + wire.length),
    },
    timing: {
      clockId: "register-clock",
      txMonoNs: "100000000",
      rxMonoNs: receivedNs,
      elapsedNs: options.late ? "1050000000" : "5000000",
    },
    ...(exceptionCode !== undefined && { exceptionCode }),
  };
  const outcome =
    !response || options.late
      ? "response_timeout"
      : exceptionCode === undefined
        ? "matched"
        : "device_exception";
  const attempt = {
    operationId: `${id}-tx`,
    outcome,
    ignoredFrames,
    ...(options.late ? { lateResponse: response } : { response }),
    trace: {
      tx: point(String(txSeq), "100000000"),
      ...(response && {
        rxFirst: point(String(txSeq + 1), receivedNs),
        rxLast: point(String(txSeq + 1), receivedNs),
      }),
    },
  };
  const body = Buffer.from(
    JSON.stringify({
      ...attempt,
      attempts: [attempt],
      retryStopped: options.retryStopped,
    }),
  );
  return {
    fileRef,
    offset: "0",
    nextOffset: String(body.length),
    totalBytes: String(body.length),
    atEnd: true,
    bytesBase64: body.toString("base64"),
    fingerprint: createHash("sha256").update(body).digest("hex"),
  };
}

function modbusMasterAction() {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-modbus/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid master manifest fixture");
  const action = manifest.contributes.actions.find(
    (item) => item.actionId === "swb.reference.modbus.transaction",
  );
  if (!action) throw new Error("Missing Modbus catalog action");
  return action;
}

async function openModbusTool(
  page: Page,
  result: ReturnType<typeof fixtureResult>,
  readOnly = false,
  language: "zh" | "en" = "en",
  tool: "registers" | "timeline" = "registers",
  twinDevices = false,
) {
  const t = language === "zh" ? zhCN : en;
  const action = modbusMasterAction();
  await page.setViewportSize({ width: 720, height: 650 });
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
    readOnly,
    watchOperations: true,
    watchSessionChanges: twinDevices,
    secondDevice: twinDevices
      ? { ...fixtureDevice, deviceId: "peer" }
      : undefined,
    framing: {
      action,
      page: result,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${t["workbench.open"]} Virtual serial${twinDevices ? " · device" : ""}`,
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: t["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: t["workbench.tools.framing"],
  });
  await dialog
    .getByRole("button", { name: t["nav.modbusMaster"], exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const panel = page.locator('[data-tool-page="master"]');
  const view = panel.locator(`[data-protocol-tool="${tool}"]`);
  if (tool === "timeline") await view.locator("summary").click();
  if (tool === "registers") {
    await expect(view.locator("[data-modbus-toggle]")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  } else await expect(view).toHaveJSProperty("open", true);
  return {
    view: tool === "registers" ? view.or(page.locator(".modbus-popup")) : view,
    panel,
  };
}

for (const language of ["zh", "en"] as const) {
  test(`dedicated workspace pages keep one live session and its draft (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    const action = modbusMasterAction();
    await page.setViewportSize({
      width: language === "zh" ? 1400 : 900,
      height: language === "zh" ? 924 : 680,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      framing: {
        action,
        page: fixtureResult("nav-read", {
          functionCode: 3,
          values: Array.from({ length: 64 }, (_, i) => (i * 41 + 17) % 4096),
        }),
      },
    });
    await page.goto("./#/");
    const bar = page.locator("#app-sidebar");
    const go = async (
      key:
        | "nav.terminal"
        | "nav.modbusMaster"
        | "nav.modbusSlave"
        | "nav.overview"
        | "nav.plugins",
    ) => {
      const link = bar.getByRole("link", { name: t[key], exact: true });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
    };
    const photo = async (name: string) =>
      page.screenshot({
        animations: "disabled",
        path: info.outputPath(name + "-" + language + ".png"),
      });
    await go("nav.modbusMaster");
    await expect(
      page.getByText(t["workbench.modbus.connect"], { exact: true }),
    ).toBeVisible();
    await photo("before-open");
    await go("nav.overview");
    await page
      .getByRole("button", {
        name: t["workbench.open"] + " Virtual serial",
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP 42");
    const node = await draft.elementHandle();

    await page
      .getByRole("button", { name: t["workbench.freeze"], exact: true })
      .click();
    await go("nav.terminal");
    const screen = page.getByRole("region", {
      name: t["workbench.ansiScreen"],
      exact: true,
    });
    await expect(screen).toBeVisible();
    await expect(draft).toBeHidden();
    await expect(page.locator(".workbench")).toHaveCount(1);
    const keys = screen.getByRole("switch", {
      name: t["workbench.ansiKeyboard"],
    });
    await expect(keys).toBeDisabled();
    await page
      .getByRole("button", { name: t["workbench.resume"], exact: true })
      .click();
    await expect(keys).toBeEnabled();
    await expect(screen.locator(".workbench-ansi-screen")).toBeVisible();
    await expect
      .poll(() =>
        screen
          .locator(".workbench-ansi-screen")
          .evaluate((el) => el.clientHeight),
      )
      .toBeGreaterThan(language === "zh" ? 680 : 455);
    const terminalTools = screen.locator(".workbench-ansi-tools");
    await expect
      .poll(() =>
        terminalTools.evaluate((e) => e.getBoundingClientRect().height),
      )
      .toBeLessThan(44);
    await expect(screen.locator(".workbench-ansi-history")).toContainText(
      /\d+ × \d+/,
    );
    await photo("terminal-page");
    const find = screen.locator(".workbench-ansi-search");
    await find.press("Enter");
    await expect(
      page.getByRole("textbox", { name: t["workbench.ansiSearch"] }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(find).toBeFocused();
    const historyTool = screen.locator(".workbench-ansi-history");
    await historyTool.click();
    await expect(historyTool).toHaveAttribute("aria-expanded", "true");
    await historyTool.click();
    await keys.click();
    await expect(keys).toBeChecked();
    await photo("terminal-armed");
    await expect
      .poll(async () => (await terminalTools.boundingBox())!.height)
      .toBeLessThan(44);
    const settingsTrigger = terminalTools.getByRole("button", {
      name: t["workbench.ansiInputSettings"],
    });
    await settingsTrigger.press("Enter");
    const inputOptions = page.getByRole("dialog", {
      name: t["workbench.ansiInputSettings"],
    });
    await expect(inputOptions.getByRole("switch")).toHaveCount(3);
    await expect(
      inputOptions.getByText(t["workbench.ansiKeyboardExit"]),
    ).toBeVisible();
    await photo("terminal-input-options");
    await page.keyboard.press("Escape");
    await expect(settingsTrigger).toBeFocused();
    const shell = terminalTools.getByRole("button", {
      name: t["workbench.ansiShell"],
    });
    await shell.click();
    const shellOptions = page.getByRole("dialog", {
      name: t["workbench.ansiShell"],
    });
    await expect(
      shellOptions.getByRole("button", {
        name: t["workbench.ansiShellInsert"],
      }),
    ).toBeEnabled();
    await photo("terminal-shell-options");
    await page.keyboard.press("Escape");
    await expect(shell).toBeFocused();
    await expect(keys).toBeChecked();
    await go("nav.plugins");
    await expect(screen).toBeHidden();
    await go("nav.terminal");
    await expect(keys).not.toBeChecked();
    await go("nav.modbusMaster");
    const settings = page.getByRole("button", {
      name: t["workbench.registers.settings"],
    });
    const address = page.getByRole("spinbutton", {
      name: t["workbench.registers.address"],
      exact: true,
    });
    const tools = page.locator(
      '.modbus-panel[data-protocol-tool="registers"] .workbench-toolbar',
    );
    const target = tools.locator(".modbus-target");
    await expect(target).toContainText("FC03");
    await expect(address).toBeHidden();
    await expect(screen).toBeHidden();
    await expect(draft).toBeHidden();
    await photo("master-default");
    if (language === "zh") {
      await page.setViewportSize({ width: 1120, height: 739 });
      await expect
        .poll(() => tools.evaluate((el) => el.getBoundingClientRect().height))
        .toBeLessThan(45);
      await photo("master-scaled");
      await page.setViewportSize({ width: 1400, height: 924 });
    }
    const grid = page.locator('[data-tool-page="master"] .modbus-grid');
    const top = async () => grid.evaluate((el) => el.getBoundingClientRect().y);
    const initial = await top();
    await settings.click();
    await expect(address).toBeVisible();
    await expect.poll(top).toBe(initial);
    await photo("master-settings");
    await auditAccessibility(page, info, "read-settings-" + language);
    await address.fill("42");
    const count = page.getByRole("spinbutton", {
      name: t["workbench.registers.count"],
      exact: true,
    });
    await count.fill("16");
    await count.press("Escape");
    await expect(settings).toBeFocused();
    await expect(address).toBeHidden();
    await expect(target).toContainText("42 × 16");
    const preview = page.getByRole("table", {
      name: t["workbench.registers.preview"],
    });
    await expect(preview.getByRole("rowheader")).toHaveCount(16);
    await expect(
      page.getByText(t["workbench.registers.unread"], { exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("textbox", { name: t["workbench.registers.writeValue"] }),
    ).toBeHidden();
    await expect(preview).toHaveCount(2);
    await expect(preview.getByRole("columnheader")).toHaveCount(6);
    await photo("master-grid");
    await expect(
      preview.getByRole("rowheader", { name: "42", exact: true }),
    ).toBeInViewport();
    await preview
      .getByRole("button", {
        name:
          t["workbench.fieldTable.writeRegister"].replace("{address}", "45") +
          " · —",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("spinbutton", {
        name: t["workbench.registers.writeAddress"],
        exact: true,
      }),
    ).toHaveValue("45");
    await expect(
      page.getByRole("textbox", { name: t["workbench.registers.writeValue"] }),
    ).toBeFocused();
    await expect(
      page.getByRole("dialog", { name: t["workbench.registers.edit"] }),
    ).toBeVisible();
    await expect.poll(top).toBe(initial);
    await expect
      .poll(() => tools.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await expect
      .poll(() => tools.evaluate((el) => el.getBoundingClientRect().height))
      .toBeLessThan(45);
    await photo("master-page");
    await page
      .getByRole("button", { name: t["workbench.registers.edit"], exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: t["workbench.registers.writeValue"] }),
    ).toBeHidden();
    await settings.click();
    await count.fill("64");
    await count.press("Escape");
    await expect(
      page.getByRole("table", { name: t["workbench.registers.preview"] }),
    ).toHaveCount(4);
    await photo("master-banks");
    await settings.click();
    await count.fill("16");
    await count.press("Escape");
    await go("nav.overview");
    await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
    await page
      .getByRole("menuitem", { name: t["workbench.tools.framing"] })
      .click();
    const framing = page.getByRole("dialog", {
      name: t["workbench.tools.framing"],
    });
    const shortcut = framing.getByRole("button", {
      name: t["nav.modbusMaster"],
      exact: true,
    });
    await expect(
      framing.locator(
        '[data-protocol-tool="registers"],[data-protocol-tool="timeline"],[data-protocol-tool="server"]',
      ),
    ).toHaveCount(0);
    await shortcut.focus();
    await photo("framing-master");
    await shortcut.press("Enter");
    await expect(framing).toBeHidden();
    await expect(
      page.locator('[data-protocol-tool="registers"] [data-modbus-toggle]'),
    ).toBeFocused();
    await expect(target).toContainText("42 × 16");
    await photo("shared-master");
    await page.goBack();
    await expect(draft).toHaveValue("KEEP 42");
    await go("nav.plugins");
    await expect(
      page.getByRole("searchbox", { name: t["plugins.searchLabel"] }),
    ).toBeVisible();
    await go("nav.modbusMaster");
    await expect(target).toContainText("42 × 16");
    await go("nav.modbusSlave");
    await expect(
      page.locator('[data-protocol-tool="server"] [data-modbus-toggle]'),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(address).toBeHidden();
    await expect(draft).toBeHidden();
    await photo("slave-page");
    const model = page.getByRole("textbox", {
      name: t["workbench.modbusServer.model"],
      exact: true,
    });
    await page
      .getByRole("button", { name: t["workbench.modbusServer.create"] })
      .click();
    const create = page
      .getByRole("dialog")
      .getByRole("button", { name: t["workbench.modbusServer.create"] });
    await photo("slave-create");
    const start = page.getByRole("spinbutton", {
      name: t["workbench.registers.address"],
      exact: true,
    });
    await start.fill("65535");
    await expect(create).toBeDisabled();
    await start.fill("0");
    await create.click();
    await expect(
      page.getByRole("button", { name: t["workbench.modbusServer.rebuild"] }),
    ).toBeFocused();
    const map = page.getByRole("table", {
      name: t["workbench.modbusServer.map"],
    });
    await expect(map.getByRole("rowheader")).toHaveCount(16);
    const edit = map.getByRole("button", {
      name: t["workbench.modbusServer.edit"].replace("{address}", "3") + " · 0",
      exact: true,
    });
    await edit.press("Enter");
    const editor = page.getByRole("dialog");
    const input = editor.getByRole("spinbutton");
    await input.fill("65536");
    const save = editor.getByRole("button", {
      name: t["workbench.modbusServer.apply"],
    });
    await expect(save).toBeDisabled();
    await input.fill("4660");
    await save.click();
    await expect(editor).toBeHidden();
    await expect(map.getByText("1234", { exact: true })).toBeVisible();
    const edited = map.getByRole("button", {
      name:
        t["workbench.modbusServer.edit"].replace("{address}", "3") + " · 4660",
      exact: true,
    });
    await expect(edited).toBeFocused();
    await expect(model).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: t["workbench.modbus.requestFrame"] }),
    ).toBeHidden();
    await photo("slave-values");
    await auditAccessibility(page, info, "slave-values-" + language);
    const rebuild = page.getByRole("button", {
      name: t["workbench.modbusServer.rebuild"],
    });
    await rebuild.click();
    await expect(
      editor.getByText(t["workbench.modbusServer.replaceHint"]),
    ).toBeVisible();
    await photo("slave-rebuild");
    await page.keyboard.press("Escape");
    await expect(rebuild).toBeFocused();
    await expect(map.getByText("1234", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: t["workbench.modbusServer.advanced"] })
      .click();
    expect(
      JSON.parse(await model.inputValue()).tables.holdingRegisters[0].values[3],
    ).toBe(4660);
    const ink = page
      .locator(".workbench-json-source")
      .filter({ has: model })
      .locator(".workbench-json-ink");
    await expect(ink.locator('[data-token="property"]').first()).toBeVisible();
    expect(await ink.textContent()).toBe(await model.inputValue());
    await photo("slave-json");
    const advancedToggle = page.getByRole("button", {
      name: t["workbench.modbusServer.advanced"],
    });
    await advancedToggle.click();
    await rebuild.click();
    await editor.getByRole("combobox").click();
    await page
      .getByRole("option", {
        name: t["workbench.modbusServer.area.coils"],
        exact: true,
      })
      .click();
    await editor
      .getByRole("spinbutton", {
        name: t["workbench.registers.address"],
        exact: true,
      })
      .fill("41");
    await editor
      .getByRole("spinbutton", {
        name: t["workbench.registers.count"],
        exact: true,
      })
      .fill("33");
    await editor
      .getByRole("button", {
        name: t["workbench.modbusServer.replace"],
        exact: true,
      })
      .click();
    await expect(editor).toBeHidden();
    await expect(model).toBeHidden();
    await expect(map.getByRole("rowheader")).toHaveCount(32);
    await page
      .getByRole("combobox", {
        name: t["workbench.registers.address"],
        exact: true,
      })
      .click();
    await page.getByRole("option", { name: /73.*73/ }).click();
    await expect(map.getByRole("rowheader")).toHaveCount(1);
    await map
      .getByRole("button", {
        name:
          t["workbench.modbusServer.edit"].replace("{address}", "73") + " · 0",
        exact: true,
      })
      .click();
    await input.fill("2");
    await expect(save).toBeDisabled();
    await input.fill("1");
    await save.click();
    await expect(editor).toBeHidden();
    await advancedToggle.click();
    expect(
      JSON.parse(await model.inputValue()).tables.coils[0].values[32],
    ).toBe(true);
    await model.fill('{"unitId":5}');
    await expect(map).toHaveCount(0);
    await go("nav.modbusMaster");
    await expect(target).toContainText("42 × 16");
    await page.setViewportSize({ width: 420, height: 640 });
    const panel = page.locator('[data-tool-page="master"]');
    await expect
      .poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await photo("narrow-master");
    await settings.click();
    await expect(address).toHaveValue("42");
    await photo("narrow-settings");
    await address.press("Escape");
    await page.setViewportSize({
      width: language === "zh" ? 1400 : 900,
      height: language === "zh" ? 924 : 680,
    });
    await go("nav.overview");
    await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
    await page
      .getByRole("menuitem", { name: t["workbench.tools.framing"] })
      .click();
    await framing
      .getByRole("button", { name: t["nav.modbusSlave"], exact: true })
      .press("Space");
    await expect(
      page.locator('[data-protocol-tool="server"] [data-modbus-toggle]'),
    ).toBeFocused();
    await expect(model).toBeHidden();
    await advancedToggle.click();
    await expect(model).toHaveValue('{"unitId":5}');
    await go("nav.overview");
    await expect(draft).toHaveValue("KEEP 42");
    expect(await draft.evaluate((el, previous) => el === previous, node)).toBe(
      true,
    );
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.workspaceWrites,
        window.workbenchFixture.rawSubscriptions.length,
      ]),
    ).toEqual([[], [], 1]);
    expect(await modbusCalls(page, "transaction")).toHaveLength(0);
    expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
    await photo("traffic-page");
    await go("nav.modbusMaster");
    await settings.click();
    await count.fill("64");
    await count.press("Escape");
    await page
      .getByRole("button", {
        name: t["workbench.registers.read"].replace("{code}", "03"),
      })
      .click();
    const loaded = page.getByRole("table", {
      name: t["workbench.registers.lastRead"],
    });
    await expect(loaded).toHaveCount(4);
    await expect(
      loaded.first().getByText("0011", { exact: true }),
    ).toBeVisible();
    const cells = loaded.getByRole("button");
    await cells.nth(15).press("ArrowDown");
    await expect(cells.nth(16)).toBeFocused();
    await cells.nth(16).press("End");
    await expect(cells.last()).toBeFocused();
    await cells.last().press("Home");
    await expect(cells.first()).toBeFocused();
    await expect(
      page.getByRole("textbox", { name: t["workbench.registers.writeValue"] }),
    ).toBeHidden();
    expect(await modbusCalls(page, "transaction")).toHaveLength(1);
    await photo("master-read");
  });
}

test("large type keeps Modbus and terminal tools within the work area", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 520 });
  await seedWorkbenchFixture(page, {
    language: "en",
    framing: {
      action: modbusMasterAction(),
      page: fixtureResult("layout-read", { functionCode: 3, values: [42] }),
    },
    theme: "light",
    sharedSettings: { fontSize: "lg" },
    motion: "reduced",
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const photo = (name: string) =>
    page.screenshot({
      path: info.outputPath(name + ".png"),
      animations: "disabled",
    });
  await photo("receive");
  const receive = page.locator(".workbench-receive-toolbar:visible");
  const reference = (await receive.boundingBox())!;
  const first = (await receive.locator("button").first().boundingBox())!;
  for (const name of ["master", "slave", "terminal"] as const) {
    await page.goto("./#/" + (name === "terminal" ? name : "modbus/" + name));
    const terminal = name === "terminal";
    const tools = page.locator(
      terminal
        ? ".workbench-ansi-tools"
        : `[data-tool-page="${name}"] .modbus-panel .workbench-toolbar`,
    );
    await expect(tools).toBeVisible();
    const button =
      name === "master"
        ? page.getByRole("button", {
            name: en["workbench.registers.settings"],
            exact: true,
          })
        : terminal
          ? tools.locator(".workbench-ansi-search")
          : page.getByRole("button", {
              name: en["workbench.modbusServer.create"],
            });
    await expect(button).toBeVisible();
    await photo(name);
    const bar = (await tools.boundingBox())!;
    expect.soft(bar.x).toBeCloseTo(reference.x, 0);
    expect.soft(bar.y).toBeCloseTo(reference.y, 0);
    expect.soft(bar.width).toBeCloseTo(reference.width, 0);
    const leading = (await tools
      .locator("button:visible")
      .first()
      .boundingBox())!;
    expect.soft(leading.y).toBeCloseTo(first.y, 0);
    expect.soft(leading.height).toBeCloseTo(first.height, 0);
    expect.soft(bar.height).toBeLessThanOrEqual(reference.height);
    if (!terminal) {
      expect.soft(leading.width).toBeCloseTo(leading.height, 0);
      const icons = await tools
        .locator("button:visible")
        .evaluateAll((buttons) =>
          buttons.map((el) => el.getBoundingClientRect().y),
        );
      for (const y of icons) expect.soft(y).toBeCloseTo(first.y, 0);
    }
    const body = page.locator(
      terminal
        ? ".workbench-ansi-body"
        : `[data-tool-page="${name}"] .modbus-content`,
    );
    const surface = (await body.boundingBox())!;
    expect(surface.y).toBeCloseTo(bar.y + bar.height, 0);
    expect(surface.height).toBeGreaterThan(260);
    await button.press("Enter");
    await expect(
      terminal
        ? page.getByRole("textbox", { name: en["workbench.ansiSearch"] })
        : page.getByRole("dialog"),
    ).toBeVisible();
    await photo(name + "-panel");
    const popup = (await page.getByRole("dialog").boundingBox())!;
    expect(popup.x).toBeGreaterThanOrEqual(0);
    expect(popup.y).toBeGreaterThanOrEqual(0);
    expect(popup.x + popup.width).toBeLessThanOrEqual(440);
    expect(popup.y + popup.height).toBeLessThanOrEqual(520);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    await expect.poll(() => body.boundingBox()).toEqual(surface);
  }
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
});

test("register watch keeps its PDU address through incomplete settings and settles a stopped read", async ({
  page,
}, info) => {
  const result = fixtureResult("held-framing-operation", {
    functionCode: 3,
    values: [42],
  });
  const { view, panel } = await openModbusTool(page, result);
  await page.setViewportSize({ width: 420, height: 535 });
  await page
    .getByRole("button", {
      name: en["workbench.registers.settings"],
      exact: true,
    })
    .click();
  const address = view.getByRole("spinbutton", {
    name: en["workbench.registers.address"],
    exact: true,
  });
  const unit = view.getByRole("spinbutton", {
    name: en["workbench.registers.unit"],
  });
  const base = view.getByRole("combobox", {
    name: en["workbench.registers.base"],
  });
  await pasteLines(address, "1\n02");
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(address).toHaveAccessibleDescription(/address range/);
  await address.fill("102");
  await unit.press("ArrowDown");
  await expect(unit).toHaveValue("1");
  await unit.fill("");
  await expect(unit).toHaveAttribute("aria-invalid", "true");
  await base.click();
  await page
    .getByRole("option", { name: en["workbench.registers.one"], exact: true })
    .click();
  await expect(address).toHaveValue("103");
  await expect(address).toHaveAttribute("max", "65536");
  await unit.fill("1");
  await expect(unit).not.toHaveAttribute("aria-invalid", "true");
  await address.focus();
  const table = view.getByRole("combobox", {
    name: en["workbench.registers.table"],
  });
  await expect
    .poll(() =>
      table
        .locator('[data-slot="select-value"]')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  const narrowTable = await table.boundingBox();
  const narrowBase = await base.boundingBox();
  if (!narrowTable || !narrowBase) throw new Error("Missing register controls");
  expect(narrowBase.y).toBeGreaterThanOrEqual(
    narrowTable.y + narrowTable.height,
  );
  const format = view.getByRole("combobox", {
    name: en["workbench.registers.format"],
  });
  await expect(format).toBeVisible();
  await page.setViewportSize({ width: 650, height: 535 });
  await expect
    .poll(async () => {
      const left = await base.boundingBox();
      const right = await format.boundingBox();
      return (
        left && right && left.y === right.y && left.x + left.width <= right.x
      );
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath("rebased-register.png") });
  await page.keyboard.press("Escape");
  const watch = view.getByRole("button", {
    name: en["workbench.registers.watch"],
  });
  const stop = view.getByRole("button", {
    name: en["workbench.registers.stop"],
  });
  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  await watch.press("Enter");
  await expect(stop).toBeFocused();
  const calls = () => modbusCalls(page, "transaction");
  await expect.poll(async () => (await calls()).length).toBe(1);
  const request = (await calls())[0]!;
  expect(
    decodeModbusFrame(
      "rtu",
      "request",
      Buffer.from(String(request.params.requestBase64), "base64"),
    ).packet.pdu,
  ).toEqual({ functionCode: 3, address: 102, quantity: 1 });
  await page.setViewportSize({ width: 900, height: 680 });
  await page
    .locator("#app-sidebar")
    .getByRole("link", { name: en["nav.overview"], exact: true })
    .click();
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  await page
    .getByRole("dialog", { name: en["workbench.tools.framing"] })
    .getByRole("button", { name: en["nav.modbusMaster"], exact: true })
    .click();
  await expect(stop).toBeEnabled();
  await expect(view.locator(".modbus-target")).toContainText("103 × 1");
  expect(await calls()).toHaveLength(1);
  await page.screenshot({ path: info.outputPath("return-running.png") });
  await page.setViewportSize({ width: 420, height: 535 });
  await stop.press("Enter");
  const stopping = view.getByRole("button", {
    name: en["workbench.registers.stopPending"],
  });
  await expect(stopping).toBeDisabled();
  await expect(stopping).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(stopping).toBeFocused();
  const waiting = view.getByText(en["workbench.registers.stopping"]);
  await waiting.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(waiting).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("waiting-register.png") });
  await page.evaluate((file) => {
    const fixture = window.workbenchFixture;
    const held = fixture.lastFramingOperation();
    if (!held || held.state !== "running")
      throw Error("Expected a pending register operation");
    fixture.emitPeerOperations(
      [
        {
          ...held,
          state: "succeeded",
          settledAt: held.acceptedAt,
          result: {
            kind: "reference",
            value: { resultRef: { ...file.fileRef, kind: "plugin_result" } },
          },
        },
      ],
      file,
    );
  }, result);
  await expect(view.getByRole("table")).toContainText("42");
  await expect(watch).toBeEnabled();
  await expect(watch).toBeFocused();
  await expect(waiting).toHaveCount(0);
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await panel.screenshot({ path: info.outputPath("stopped-register.png") });
  await auditAccessibility(page, info, "stopped-register");
  expect(await calls()).toHaveLength(1);
});

for (const language of ["en", "zh"] as const) {
  test(`register review separates station edits and same-name device replacements (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const { view } = await openModbusTool(
      page,
      fixtureResult("register-unit-ack", {
        functionCode: 6,
        address: 101,
        value: 42,
      }),
      false,
      language,
      "registers",
      true,
    );
    await page.setViewportSize(
      zh ? { width: 420, height: 480 } : { width: 1010, height: 680 },
    );
    const number = (name: string) =>
      view.getByRole("spinbutton", { name, exact: true });
    const unit = number(t["workbench.registers.unit"]);
    const target = number(t["workbench.registers.writeAddress"]);
    const value = view.getByRole("textbox", {
      name: t["workbench.registers.writeValue"],
    });
    const trigger = view.getByRole("button", { name: /FC06$/ });
    const review = page.getByRole("dialog", { name: /FC06$/ });
    const confirm = review.getByRole("button", {
      name: t["workbench.registers.confirm"],
    });
    const calls = () => modbusCalls(page, "transaction");
    await page
      .getByRole("button", {
        name: t["workbench.registers.settings"],
        exact: true,
      })
      .click();
    await unit.fill("7");
    await number(t["workbench.registers.address"]).fill("100");
    await number(t["workbench.registers.count"]).fill("2");
    await page
      .getByRole("button", { name: t["workbench.registers.edit"], exact: true })
      .click();
    await target.fill("101");
    await value.fill("17");
    await trigger.click();
    await expect(
      review.getByRole("button", { name: t["common.cancel"] }),
    ).toBeFocused();
    await expect(review).toContainText(
      "Virtual serial · device · RTU · " + (zh ? "单元 " : "Unit ") + "7",
    );
    await expect(review).toContainText("PDU 101");
    await expect(review).toContainText("0011");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page
      .getByRole("button", {
        name: t["workbench.registers.settings"],
        exact: true,
      })
      .click();
    await unit.fill("1");
    await page
      .getByRole("button", { name: t["workbench.registers.edit"], exact: true })
      .click();
    await expect(value).toHaveValue("");
    await expect(target).toHaveValue("100");
    await expect(trigger).toBeDisabled();
    await value.fill("23");
    await trigger.click();
    await expect(review).toContainText("PDU 100");
    await expect(review).toContainText("0017");
    await confirm.focus();
    await page.screenshot({
      path: info.outputPath("register-before-" + language + ".png"),
    });
    await page.keyboard.down("Space");
    try {
      await publishSessionChange(page, 2, { deviceId: "peer" });
      await expect(review).toHaveCount(0);
      await expect(value).toHaveValue("");
      await expect(trigger).toBeDisabled();
    } finally {
      await page.keyboard.up("Space");
    }
    expect(await calls()).toHaveLength(0);
    const peer =
      "Virtual serial · peer · RTU · " + (zh ? "单元 " : "Unit ") + "1";
    await expect(
      view.getByRole("group", { name: peer, exact: true }),
    ).toBeFocused();
    await page.screenshot({
      path: info.outputPath("register-reset-" + language + ".png"),
    });
    await auditAccessibility(page, info, "register-reset-" + language);
    await page.keyboard.press("Tab");
    await expect(target).toBeFocused();
    await target.fill("101");
    await value.focus();
    await withComposition(page, async (compose, commit) => {
      await compose("8");
      await expect(value).toHaveValue("8");
      await trigger.hover();
      await expect(view.getByText("0008", { exact: true })).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath("register-preedit-" + language + ".png"),
      });
      await confirmWhilePressed(page, trigger, async () => {
        await expect(review).toBeHidden();
        await expect(value).toBeFocused();
        await commit("42");
      });
    });
    await expect(value).toHaveValue("42");
    await target.selectText();
    await withComposition(page, async (compose, commit) => {
      await compose("100");
      await expect(target).toHaveValue("100");
      await expect(value).toHaveValue("42");
      await trigger.hover();
      await confirmWhilePressed(page, trigger, async () => {
        await expect(target).toBeFocused();
        await commit("101");
      });
    });
    await expect(target).toHaveValue("101");
    await expect(review).toBeHidden();
    expect(await calls()).toHaveLength(0);
    await trigger.click();
    await expect(review).toContainText(peer);
    await expect(review).toContainText("PDU 101");
    await expect(review).toContainText("002A");
    await page.screenshot({
      path: info.outputPath("register-peer-" + language + ".png"),
    });
    await confirm.click();
    await expect(
      view.getByText(t["workbench.registers.writeConfirmed"], { exact: false }),
    ).toBeVisible();
    const writes = await calls();
    expect(writes).toHaveLength(1);
    expect(
      decodeModbusFrame(
        "rtu",
        "request",
        Buffer.from(String(writes[0]!.params.requestBase64), "base64"),
      ).packet,
    ).toMatchObject({
      unitId: 1,
      pdu: { functionCode: 6, address: 101, value: 42 },
    });
    await value.focus();
    await withComposition(page, async (compose) => {
      await compose("9");
      await expect(trigger).toBeDisabled();
      await publishSessionChange(page, 3, { deviceId: "device" });
    });
    await expect(value).toHaveValue("");
    await expect(target).toHaveValue("100");
    await expect(
      view.getByText(t["workbench.registers.writeConfirmed"], { exact: false }),
    ).toHaveCount(0);
    await expect(
      view.getByRole("group", { name: t["workbench.registers.readback"] }),
    ).toHaveCount(0);
    expect(await calls()).toHaveLength(1);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`register toolbar ignores pending station and address for read and watch (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    const { view, panel } = await openModbusTool(
      page,
      fixtureResult("target-ime", { functionCode: 3, values: [1] }),
      false,
      language,
    );
    await page.setViewportSize({ width: 750, height: 610 });
    await panel
      .getByRole("button", {
        name: t["workbench.registers.settings"],
        exact: true,
      })
      .click();
    const summary = panel.locator(".modbus-target");
    const unit = view.getByRole("spinbutton", {
      name: t["workbench.registers.unit"],
    });
    const start = view.getByRole("spinbutton", {
      name: t["workbench.registers.address"],
      exact: true,
    });
    const read = panel.locator("[data-modbus-read]").first();
    const watch = panel.locator("[data-modbus-read]").last();
    const original = await summary.getAttribute("title");
    await unit.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("2");
      await expect(unit).toHaveValue("12");
      await page.screenshot({
        path: info.outputPath("station-candidate-" + language + ".png"),
      });
      await expect(summary).toHaveAttribute("title", original!, {
        timeout: 1000,
      });
      await expect(watch).toBeDisabled();
      await confirmWhilePressed(page, read, () => commit("3"));
    });
    await expect(unit).toBeFocused();
    await expect(unit).toHaveValue("13");
    await expect(summary).toHaveAttribute("title", /13/);
    await start.fill("42");
    await start.press("End");
    await withComposition(page, async (compose) => {
      await compose("1");
      await expect(start).toHaveValue("421");
      await expect(summary).toHaveAttribute("title", /42 × 1/);
      await expect(read).toBeDisabled();
      await confirmWhilePressed(page, watch, () => compose(""));
    });
    await expect(start).toHaveValue("42");
    await expect(start).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(watch).toHaveAttribute("aria-pressed", "false");
    expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  });
  test(`register toolbar identifies the narrow read and watch target (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    const { view, panel } = await openModbusTool(
      page,
      fixtureResult("target-preview", { functionCode: 3, values: [0] }),
      false,
      language,
    );
    await page.setViewportSize({ width: 420, height: 535 });
    const settings = panel.getByRole("button", {
      name: t["workbench.registers.settings"],
      exact: true,
    });
    const target = panel.locator(".modbus-target");
    const tooltip = page.getByRole("tooltip");
    const photo = (name: string) =>
      page.screenshot({
        path: info.outputPath(name + "-" + language + ".png"),
        animations: "disabled",
      });
    await settings.click();
    await view
      .getByRole("spinbutton", { name: t["workbench.registers.unit"] })
      .fill("247");
    for (const [field, option] of [
      [t["workbench.registers.base"], t["workbench.registers.one"]],
      [t["workbench.registers.format"], t["workbench.registers.format.f32"]],
    ] as const) {
      await view.getByRole("combobox", { name: field }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    }
    await view
      .getByRole("spinbutton", {
        name: t["workbench.registers.address"],
        exact: true,
      })
      .fill("65473");
    const count = view.getByRole("spinbutton", {
      name: t["workbench.registers.count"],
    });
    await count.fill("32");
    await count.press("Escape");
    await expect(settings).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel.locator("[data-modbus-read]").first()).toBeFocused();
    await expect(tooltip).toContainText("FC03");
    await photo("read-preview");
    const details = t["workbench.registers.range"]
      .replace("{address}", "65472")
      .replace("{count}", "64");
    await expect(tooltip).toContainText(details);
    await expect(tooltip).toContainText("65473 × 32");
    await expect(tooltip).toContainText("247");
    await expect(tooltip).toContainText(t["workbench.registers.one"]);
    await expect(target.locator(".modbus-target-compact")).toBeVisible();
    expect(
      await target.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    const toolbar = panel.locator(".modbus-panel .workbench-toolbar");
    expect(
      await toolbar.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await settings.click();
    await view
      .getByRole("combobox", { name: t["workbench.registers.table"] })
      .click();
    await page
      .getByRole("option", {
        name: t["workbench.registers.input"],
        exact: true,
      })
      .click();
    await view
      .getByRole("spinbutton", { name: t["workbench.registers.unit"] })
      .fill("17");
    await count.press("Escape");
    await panel
      .getByRole("button", { name: t["workbench.registers.watch"] })
      .hover();
    await expect(tooltip).toContainText("FC04");
    await expect(tooltip).toContainText(details);
    await expect(tooltip).not.toContainText("247");
    await expect(target.locator(".modbus-target-compact")).toContainText("17");
    await photo("watch-preview");
    await page.setViewportSize({ width: 1120, height: 740 });
    await expect(target.locator(".modbus-target-compact")).toBeHidden();
    await expect(target).toContainText("65473 × 32");
    expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  });

  test(`register banks keep high addresses, Float32 and focused edits together (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const values = Array.from({ length: 16 }, () => [
      0xbdcc, 0xcccd, 0xff7f, 0xffff,
    ]).flat();
    const { view, panel } = await openModbusTool(
      page,
      fixtureResult("high-registers", { functionCode: 3, values }),
      false,
      language,
    );
    await page.setViewportSize({ width: 1160, height: 750 });
    await page
      .getByRole("button", {
        name: t["workbench.registers.settings"],
        exact: true,
      })
      .click();
    for (const [label, option] of [
      [t["workbench.registers.base"], t["workbench.registers.one"]],
      [t["workbench.registers.format"], t["workbench.registers.format.f32"]],
    ] as const) {
      await view.getByRole("combobox", { name: label }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    }
    await view
      .getByRole("spinbutton", {
        name: t["workbench.registers.address"],
        exact: true,
      })
      .fill("65473");
    const count = view.getByRole("spinbutton", {
      name: t["workbench.registers.count"],
    });
    await count.fill("32");
    await count.press("Escape");
    await page
      .getByRole("button", {
        name: t["workbench.registers.read"].replace("{code}", "03"),
      })
      .click();
    const banks = panel.getByRole("table", {
      name: t["workbench.registers.lastRead"],
    });
    await expect(banks).toHaveCount(2);
    const cells = banks.getByRole("button");
    const end = cells.last();
    await cells.first().press("End");
    await expect(end).toBeFocused();
    await expect(end).toContainText("-3.4028234663852886e+38");
    const shot = (name: string) =>
      page.screenshot({
        path: info.outputPath(name + "-" + language + ".png"),
        animations: "disabled",
      });
    await shot("high-wide");
    await page.setViewportSize({ width: 760, height: 620 });
    await expect(end).toBeInViewport({ ratio: 1 });
    const [left, right] = await banks.evaluateAll((tables) =>
      tables.map((table) => {
        const box = table.getBoundingClientRect();
        return { left: box.left, right: box.right };
      }),
    );
    expect(left!.right).toBeLessThan(right!.left);
    await page.setViewportSize({ width: 480, height: 550 });
    await expect(end).toBeInViewport({ ratio: 1 });
    await expect(
      panel.getByRole("button", {
        name: t["workbench.registers.edit"],
        exact: true,
      }),
    ).toBeInViewport({ ratio: 1, timeout: 2000 });
    await end.press("ArrowUp");
    await cells.nth(30).press("ArrowDown");
    await expect(end).toBeFocused();
    await expect(
      banks.last().getByRole("columnheader", { name: "HEX" }),
    ).toBeInViewport({ ratio: 1 });
    await shot("high-narrow");
    await expect(end).toBeInViewport({ ratio: 1 });
    const clipped = await cells.evaluateAll(
      (elements) =>
        elements.filter((cell) => {
          const text = cell.querySelector("span")!;
          const bounds = text.getBoundingClientRect();
          const button = cell.getBoundingClientRect();
          return (
            text.scrollWidth > text.clientWidth + 1 ||
            bounds.top < button.top - 1 ||
            bounds.bottom > button.bottom + 1 ||
            bounds.left < button.left - 1 ||
            bounds.right > button.right + 1
          );
        }).length,
    );
    expect(clipped).toBe(0);
    await end.press("Enter");
    const target = view.getByRole("spinbutton", {
      name: t["workbench.registers.writeAddress"],
    });
    await expect(target).toHaveValue("65535");
    const value = view.getByRole("textbox", {
      name: t["workbench.registers.writeValue"],
    });
    await expect(value).toBeFocused();
    await value.fill("-0.1");
    await view
      .getByRole("button", {
        name: t["workbench.registers.write"].replace("{code}", "16"),
      })
      .click();
    const review = page.getByRole("dialog", {
      name: t["workbench.registers.review"].replace("{code}", "16"),
    });
    await expect(review).toContainText(
      "65535 · " + t["workbench.registers.one"] + " · PDU 65534",
    );
    await expect(review).toContainText("BDCC CCCD");
    await shot("high-review");
    await review.getByRole("button", { name: t["common.cancel"] }).click();
    await expect(value).toHaveValue("-0.1");
    await page.keyboard.press("Escape");
    await expect(end).toBeFocused();
    await page.setViewportSize({ width: 420, height: 480 });
    await expect(end).toBeInViewport({ ratio: 1 });
    await expect(
      banks.last().getByRole("columnheader", { name: "HEX" }),
    ).toBeInViewport({ ratio: 1 });
    const lastRow = banks.last().getByRole("row").last();
    await expect(lastRow).toBeInViewport({ ratio: 1 });
    await shot("high-compact");
    await expect(lastRow.getByRole("rowheader")).toHaveText("65535");
    await expect(lastRow.getByRole("cell").last()).toHaveText("FF7F FFFF");
    await end.press("Home");
    await expect(cells.first()).toBeFocused();
    await expect(cells.first()).toBeInViewport({ ratio: 1 });
    const firstHeader = banks
      .first()
      .getByRole("columnheader", { name: "HEX" });
    await expect(firstHeader).toBeInViewport({ ratio: 1 });
    const header = (await firstHeader.boundingBox())!;
    expect((await cells.first().boundingBox())!.y).toBeGreaterThanOrEqual(
      header.y + header.height - 1,
    );
    const settings = panel.getByRole("button", {
      name: t["workbench.registers.settings"],
      exact: true,
    });
    await settings.click();
    const unit = view.getByRole("spinbutton", {
      name: t["workbench.registers.unit"],
    });
    await unit.press("End");
    await withComposition(page, async (compose) => {
      await compose("7");
      await expect(unit).toHaveValue("17");
      await expect(end).toContainText("-3.4028234663852886e+38");
      await compose("");
    });
    await expect(unit).toHaveValue("1");
    await unit.press("Escape");
    await panel
      .getByRole("button", { name: t["workbench.registers.edit"], exact: true })
      .click();
    await expect(target).toHaveValue("65535");
    await expect(value).toHaveValue("-0.1");
    expect(await modbusCalls(page, "transaction")).toHaveLength(1);
  });
}

test("register review keeps rounded Float32 and a cancelled FC16 offline in a narrow window", async ({
  page,
}, info) => {
  const { view } = await openModbusTool(
    page,
    fixtureResult("register-review", { functionCode: 3, values: [0, 0] }),
    false,
    "zh",
  );
  await page.setViewportSize({ width: 420, height: 460 });
  await page
    .getByRole("button", {
      name: zhCN["workbench.registers.settings"],
      exact: true,
    })
    .click();
  await view
    .getByRole("combobox", { name: zhCN["workbench.registers.format"] })
    .click();
  await page
    .getByRole("option", {
      name: zhCN["workbench.registers.format.f32"],
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: zhCN["workbench.registers.edit"],
      exact: true,
    })
    .click();
  const value = view.getByRole("textbox", {
    name: zhCN["workbench.registers.writeValue"],
  });
  const trigger = view.getByRole("button", { name: "核对写入 · FC16" });
  const target = view.getByRole("spinbutton", {
    name: zhCN["workbench.registers.writeAddress"],
  });
  const original = await target.inputValue();
  await value.fill("0.1");
  await pasteLines(target, "1\n0");
  await expect(value).toHaveValue("");
  await expect(target).toHaveAccessibleDescription(
    zhCN["workbench.registers.invalidAddress"],
  );
  await expect(trigger).toBeDisabled();
  await target.fill(original);
  await pasteLines(value, "0.1\n2");
  await expect(value).toHaveValue("0.1 2");
  await expect(trigger).toBeDisabled();
  await expect(value).toHaveAccessibleDescription(
    zhCN["workbench.registers.invalidWrite"],
  );
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  await value.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose("0.8");
    await trigger.hover();
    await confirmWhilePressed(page, trigger, async () => {
      await expect(value).toBeFocused();
      await commit("0.1");
    });
  });
  await expect(value).toHaveValue("0.1");
  await expect(
    page.getByRole("dialog", { name: "写入保持寄存器 · FC16" }),
  ).toBeHidden();
  await trigger.click();
  const review = page.getByRole("dialog", { name: "写入保持寄存器 · FC16" });
  const cancel = review.getByRole("button", { name: zhCN["common.cancel"] });
  await expect(cancel).toBeFocused();
  await expect(review).toContainText("Virtual serial · RTU · 单元 1");
  await expect(review.getByText("0.1", { exact: true })).toBeVisible();
  await expect(
    review.getByText("0.10000000149011612", { exact: true }),
  ).toBeVisible();
  await expect(review).toContainText("3DCC CCCD");
  await expect
    .poll(() => review.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await expect(
    review.getByRole("button", { name: zhCN["workbench.registers.confirm"] }),
  ).toBeInViewport();
  await page.screenshot({ path: info.outputPath("register-review-zh.png") });
  await auditAccessibility(page, info, "register-review");
  await cancel.click();
  await expect(trigger).toBeFocused();
  await expect(value).toHaveValue("0.1");
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
});

test("register meters follow a second browser's reads without issuing transactions", async ({
  page,
  browser,
}) => {
  const peer = await browser.newPage();
  try {
    const first = fixtureResult(
      "read-2",
      { functionCode: 3, values: [75] },
      { txSeq: 2, offset: 0 },
    );
    const [{ view: primary }, { view: passive }] = await Promise.all([
      openModbusTool(page, first),
      openModbusTool(peer, first, true),
    ]);
    await expect(
      passive.getByText(en["workbench.instrument.followHint"]),
    ).toBeVisible();
    for (const view of [primary, passive])
      await view.getByRole("checkbox", { name: "Instrument panel" }).check();
    const follow = passive.getByRole("checkbox", {
      name: en["workbench.instrument.follow"],
    });
    await expect(follow).toBeChecked();
    await expect(follow).toBeDisabled();
    await expect(passive.getByRole("slider")).toHaveCount(0);
    const read = { name: /Read once/ };
    await expect(passive.getByRole("button", read)).toBeDisabled();
    await expect(
      passive.getByRole("button", { name: en["workbench.registers.watch"] }),
    ).toBeDisabled();
    const meter = { name: "Register reading" };
    const [intent, tx, rx] = workbenchStreamItems();
    if (
      intent?.kind !== "source" ||
      intent.event.kind !== "tx_intent" ||
      tx?.kind !== "source" ||
      tx.event.kind !== "tx" ||
      rx?.kind !== "source" ||
      rx.event.kind !== "rx"
    )
      throw Error("Missing stream fixture");
    for (const [seq, value] of [
      [2, 75],
      [5, 96],
    ] as const) {
      const result = fixtureResult(
        "read-" + seq,
        { functionCode: 3, values: [value] },
        { txSeq: seq, offset: seq === 2 ? 0 : 7 },
      );
      await page.evaluate(
        (file) => window.workbenchFixture.setFramingResult(file),
        result,
      );
      await primary.getByRole("button", read).click();
      await expect(primary.getByRole("meter", meter)).toHaveAttribute(
        "aria-valuenow",
        String(value),
      );
      const { operation, request } = await page.evaluate(() => ({
        operation: window.workbenchFixture.lastFramingOperation(),
        request: window.workbenchFixture.invocations
          .filter(
            (item) => item.actionId === "swb.reference.modbus.transaction",
          )
          .at(-1)?.params.requestBase64,
      }));
      if (!operation || typeof request !== "string")
        throw Error("No active client request");
      const wire = Buffer.from(request, "base64");
      expect(decodeModbusFrame("rtu", "request", wire).packet.pdu).toEqual({
        functionCode: 3,
        address: 0,
        quantity: 1,
      });
      const start = seq === 2 ? 0 : wire.length;
      const frame = {
        operationId: operation.operationId + "-tx",
        bytesBase64: request,
        byteStart: String(start),
        byteEnd: String(start + wire.length),
      };
      const receipt = {
        ...tx.event.payload,
        ...frame,
        acceptedRanges: [{ start: "0", end: String(wire.length) }],
      };
      const parent = {
        ...operation,
        actorId: "other-client",
        childHighWatermark: "1",
      };
      const child: Operation = {
        ...parent,
        operationId: frame.operationId,
        childHighWatermark: "0",
        actionId: "session.tx",
        admission: {
          kind: "child",
          childKey: "1",
          parentOperationId: parent.operationId,
          taskContextDigest: "0".repeat(64),
        },
        result: { kind: "tx", value: receipt },
      };
      const response = encodeModbusFrame("rtu", "response", {
        unitId: 1,
        pdu: { functionCode: 3, values: [value] },
      });
      const offset = seq === 2 ? 0 : response.length;
      const items = [
        {
          kind: "source",
          event: { ...intent.event, eventSeq: String(seq - 1), payload: frame },
        },
        {
          kind: "source",
          event: { ...tx.event, eventSeq: String(seq), payload: receipt },
        },
        {
          kind: "source",
          event: {
            ...rx.event,
            eventSeq: String(seq + 1),
            payload: {
              bytesBase64: Buffer.from(response).toString("base64"),
              byteStart: String(offset),
              byteEnd: String(offset + response.length),
            },
          },
        },
      ];
      const sendRaw = () =>
        peer.evaluate<number, unknown[]>(
          (batch) => window.workbenchFixture.emitRaw(batch),
          items,
        );
      const publish = () =>
        peer.evaluate(
          ({ ops, file }) =>
            window.workbenchFixture.emitPeerOperations(JSON.parse(ops), file),
          {
            ops: JSON.stringify([child, parent] satisfies Operation[]),
            file: result,
          },
        );
      expect(await (seq === 2 ? sendRaw() : publish())).toBeGreaterThan(0);
      expect(await (seq === 2 ? publish() : sendRaw())).toBeGreaterThan(0);
      await expect(passive.getByRole("meter", meter)).toHaveAttribute(
        "aria-valuenow",
        String(value),
      );
      await expect(
        passive.getByText(en["workbench.instrument.shared"]),
      ).toBeVisible();
    }
    await passive
      .getByRole("meter", meter)
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await peer.screenshot({
      path: test.info().outputPath("register-follow.png"),
    });
    const toggle = passive.getByRole("button", {
      name: en["workbench.registers.title"],
      exact: true,
    });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(
      passive.getByRole("checkbox", { name: "Instrument panel" }),
    ).not.toBeChecked();
    await expect(passive.getByRole("button", read)).toBeDisabled();
    expect(
      await peer.evaluate(() =>
        window.workbenchFixture.invocations.filter((item) =>
          ["session.tx", "swb.reference.modbus.transaction"].includes(
            item.actionId,
          ),
        ),
      ),
    ).toEqual([]);
  } finally {
    await peer.close();
  }
});

function modbusCalls(page: Page, action: "transaction" | "slave.serve") {
  return page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (item) => item.actionId === id,
      ),
    `swb.reference.modbus.${action}`,
  );
}

test("Modbus master never submits a candidate read frame or timing field", async ({
  page,
}, info) => {
  const { view } = await openModbusTool(
    page,
    fixtureResult("candidate-read", { functionCode: 3, values: [42] }),
    false,
    "zh",
    "timeline",
  );
  const request = view.getByRole("textbox", {
    name: zhCN["workbench.modbus.requestFrame"],
  });
  const send = view.getByRole("button", {
    name: zhCN["workbench.timeline.send"],
  });
  const read = (address: number) =>
    Buffer.from(
      encodeModbusFrame("rtu", "request", {
        unitId: 1,
        pdu: { functionCode: 3, address, quantity: 1 },
      }),
    );
  await request.focus();
  const example = view.getByRole("button", {
    name: zhCN["workbench.modbus.example"],
  });
  await withComposition(page, async (compose, commit) => {
    await compose(read(111).toString("hex"));
    await expect(example).toBeDisabled();
    await send.hover();
    await page.screenshot({ path: info.outputPath("master-read-preedit.png") });
    await confirmWhilePressed(page, send, async () => {
      await expect(request).toBeFocused();
      await commit(read(101).toString("hex"));
    });
  });
  await expect(request).toHaveValue(read(101).toString("hex"));
  for (const [name, confirmed] of [
    [zhCN["workbench.timeline.timeout"], "750"],
    [zhCN["workbench.timeline.lateWindow"], "150"],
  ] as const) {
    const field = view.getByRole("spinbutton", { name });
    await field.selectText();
    await withComposition(page, async (compose, commit) => {
      await compose("333");
      await send.hover();
      await confirmWhilePressed(page, send, async () => {
        await expect(field).toBeFocused();
        await commit(confirmed);
      });
    });
    await expect(field).toHaveValue(confirmed);
  }
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  await send.click();
  await expect(
    view.getByRole("region", { name: zhCN["workbench.timeline.result"] }),
  ).toBeVisible();
  expect(await modbusCalls(page, "transaction")).toEqual([
    expect.objectContaining({
      params: expect.objectContaining({
        requestBase64: read(101).toString("base64"),
        responseTimeoutMs: 750,
        lateResponseWaitMs: 150,
      }),
    }),
  ]);
  const result = view.getByRole("status");
  await expect(result).toBeInViewport({ ratio: 1 });
  await expect(result).toContainText("应答耗时 5.000 ms");
  await expect(view.getByText("register-clock")).toBeHidden();
  const route = view.getByRole("combobox", {
    name: zhCN["workbench.modbus.transport"],
  });
  const row = await route.or(request).evaluateAll((nodes) =>
    nodes.map((node) => {
      const { top, height } = node.getBoundingClientRect();
      return { top, height };
    }),
  );
  expect(row).toHaveLength(2);
  expect(row[0]).toEqual(row[1]);
  const tops = await view
    .getByRole("spinbutton")
    .or(view.getByRole("combobox", { name: zhCN["workbench.timeline.retry"] }))
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().top),
    );
  expect(tops).toHaveLength(3);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("master-read.png") });
  await request.fill(read(102).toString("hex"));
  await expect(result).toContainText(zhCN["workbench.timeline.prior"]);
  await expect(result).toContainText("PDU 101");
  await expect(result).not.toContainText("PDU 102");
  expect(await modbusCalls(page, "transaction")).toHaveLength(1);
});

test("Modbus master separates late frames, exceptions and prior results in a narrow view", async ({
  page,
}, info) => {
  const { view, panel } = await openModbusTool(
    page,
    fixtureResult(
      "timing-late",
      { functionCode: 3, values: [42] },
      { late: true },
    ),
    false,
    "zh",
    "timeline",
  );
  await page.setViewportSize({ width: 420, height: 540 });
  await view
    .getByRole("button", { name: zhCN["workbench.modbus.example"] })
    .click();
  const send = view.getByRole("button", {
    name: zhCN["workbench.timeline.send"],
  });
  const status = view.getByRole("status");
  await send.click();
  await expect(status).toContainText(
    zhCN["workbench.timeline.outcome.response_timeout"],
  );
  await expect(status).toContainText(zhCN["workbench.timeline.lateReply"]);
  await expect(status).toContainText("1050.000 ms");
  await expect(status).not.toContainText(
    zhCN["workbench.timeline.outcome.matched"],
  );
  await expect(status).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("master-late.png") });
  const report = view.getByRole("region", {
    name: zhCN["workbench.timeline.result"],
  });
  const summary = report.locator("summary");
  await summary.press("Space");
  await expect(report.getByText("register-clock")).toBeVisible();
  await expect(report).toContainText("超时次数 / 总尝试 1/1 · 其中迟到 1");
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await view
    .getByRole("spinbutton", { name: zhCN["workbench.timeline.timeout"] })
    .fill("2000");
  await expect(status).toContainText(zhCN["workbench.timeline.prior"]);
  await expect(report).toContainText("时限 1000 ms");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult(
      "timing-exception",
      { functionCode: 3, exceptionCode: 2 },
      { exceptionCode: 2 },
    ),
  );
  await send.click();
  await expect(status).toContainText(
    zhCN["workbench.timeline.outcome.device_exception"],
  );
  await expect(status).toContainText("异常码 2");
  await expect(status).not.toContainText(zhCN["workbench.timeline.lateReply"]);
  await expect(status).not.toContainText(zhCN["workbench.timeline.prior"]);
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(report.getByText("register-clock")).toBeHidden();
  await page.screenshot({ path: info.outputPath("master-exception.png") });
  await auditAccessibility(page, info, "master-exception");
  expect(await modbusCalls(page, "transaction")).toHaveLength(2);
});

test("Modbus read retries respect the total window and explain an early stop", async ({
  page,
}, info) => {
  const { view, panel } = await openModbusTool(
    page,
    fixtureResult("timing-test", undefined, { retryStopped: "partial_frame" }),
    false,
    "zh",
    "timeline",
  );
  await page.setViewportSize({ width: 420, height: 540 });
  await view
    .getByRole("button", { name: zhCN["workbench.modbus.example"] })
    .click();
  const timeout = view.getByRole("spinbutton", {
    name: zhCN["workbench.timeline.timeout"],
  });
  const late = view.getByRole("spinbutton", {
    name: zhCN["workbench.timeline.lateWindow"],
  });
  const retry = view.getByRole("combobox", {
    name: zhCN["workbench.timeline.retry"],
  });
  const send = view.getByRole("button", {
    name: zhCN["workbench.timeline.send"],
  });
  await retry.click();
  await page.getByRole("option", { name: "2", exact: true }).click();
  for (const [field, value, range] of [
    [late, "100", /3000/],
    [timeout, "1000", /5000/],
  ] as const) {
    await pasteLines(field, "1\n00");
    await expect(field).toHaveAccessibleDescription(range);
    await expect(send).toBeDisabled();
    await field.press("Enter");
    await expect(field).toBeFocused();
    await field.fill(value);
  }
  await late.fill("49");
  await expect(late).toHaveAccessibleDescription(/50 ms/);
  await expect(send).toBeDisabled();
  await timeout.fill("1667");
  await late.fill("3000");
  await expect(timeout).toHaveAccessibleDescription(/4667 ms.*4666 ms/);
  await expect(retry).toHaveAccessibleDescription(/4666 ms/);
  await expect(send).toBeDisabled();
  await late.press("Enter");
  await expect(late).toBeFocused();
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  await send.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: info.outputPath("timing-limit.png") });
  await auditAccessibility(page, info, "master-retry");
  await timeout.fill("1666");
  await expect(late).toHaveValue("3000");
  await expect(send).toBeEnabled();
  await timeout.press("Enter");
  const report = view.getByRole("region", {
    name: zhCN["workbench.timeline.result"],
  });
  const summary = report.getByRole("status");
  await expect(summary).toBeInViewport({ ratio: 1 });
  await expect(
    summary.getByText(zhCN["workbench.timeline.outcome.response_timeout"], {
      exact: true,
    }),
  ).toBeVisible();
  await expect(summary).toContainText(
    zhCN["workbench.timeline.stop.partial_frame"],
  );
  await expect(summary).toContainText("已重发 0 次，上限 2 次");
  expect(await modbusCalls(page, "transaction")).toHaveLength(1);
  await report.scrollIntoViewIfNeeded();
  await panel.screenshot({ path: info.outputPath("timing-stopped.png") });
  await retry.click();
  await page.getByRole("option", { name: "1", exact: true }).click();
  await timeout.fill("5000");
  await expect(send).toBeEnabled();
  await expect(report).toContainText(zhCN["workbench.timeline.prior"]);
  await expect(summary).toContainText("已重发 0 次，上限 2 次");
  expect(await modbusCalls(page, "transaction")).toHaveLength(1);
});

test("Modbus registers watch confirmed values and write the selected register words", async ({
  page,
}, info) => {
  const { view } = await openModbusTool(
    page,
    fixtureResult(
      "register-read",
      { functionCode: 3, values: [0x5678, 0x1234, 1, 0] },
      { ignoredFrames: 1 },
    ),
  );
  await page
    .getByRole("button", {
      name: en["workbench.registers.settings"],
      exact: true,
    })
    .click();
  await view
    .getByRole("combobox", { name: en["workbench.registers.base"] })
    .click();
  await page
    .getByRole("option", { name: en["workbench.registers.one"], exact: true })
    .click();
  await view
    .getByRole("spinbutton", {
      name: en["workbench.registers.address"],
      exact: true,
    })
    .fill("101");
  await view
    .getByRole("combobox", { name: en["workbench.registers.format"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.registers.format.f32"],
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: en["workbench.registers.edit"], exact: true })
    .click();
  const floatValue = view.getByRole("textbox", {
    name: en["workbench.registers.writeValue"],
  });
  const sendFloat = view.getByRole("button", { name: "Review write · FC16" });
  const review = page.getByRole("dialog", {
    name: "Write holding registers · FC16",
  });
  const confirm = review.getByRole("button", {
    name: en["workbench.registers.confirm"],
  });
  async function confirmNextWrite() {
    await sendFloat.click();
    await confirm.click();
  }
  await floatValue.fill("1e-50");
  await expect(sendFloat).toBeDisabled();
  await expect(
    view.getByText(en["workbench.registers.invalidWrite"]),
  ).toBeVisible();
  await floatValue.fill("0");
  await expect(sendFloat).toBeEnabled();
  await page
    .getByRole("button", {
      name: en["workbench.registers.settings"],
      exact: true,
    })
    .click();
  await view
    .getByRole("combobox", { name: en["workbench.registers.format"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.registers.format.u32"],
      exact: true,
    })
    .click();
  await view
    .getByRole("combobox", { name: en["workbench.registers.order"] })
    .click();
  await page.getByRole("option", { name: "CDAB", exact: true }).click();
  await view
    .getByRole("spinbutton", { name: en["workbench.registers.count"] })
    .fill("2");
  await view
    .getByRole("spinbutton", { name: en["workbench.registers.interval"] })
    .fill("250");
  await expect(
    view.getByText("PDU start 100 · Register words 4", { exact: true }),
  ).toBeVisible();
  const watch = view.getByRole("button", {
    name: en["workbench.registers.watch"],
  });
  const transactions = () => modbusCalls(page, "transaction");
  const read = view.getByRole("button", { name: "Read once · FC03" });
  const settings = view.getByRole("button", {
    name: en["workbench.registers.settings"],
  });
  for (const target of [read, watch]) {
    if (target === watch) await settings.click();
    await repeatEnterAfterTab(
      page,
      view.getByRole("spinbutton", { name: en["workbench.registers.count"] }),
      target,
      settings,
    );
    expect(await transactions()).toHaveLength(0);
  }
  await page.keyboard.press("Enter");
  const data = view.getByRole("table", {
    name: en["workbench.registers.lastRead"],
  });
  const firstRow = data.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "101", exact: true }),
  });
  const secondRow = data.getByRole("row").filter({
    has: page.getByRole("rowheader", { name: "103", exact: true }),
  });
  const secondValue = secondRow.getByRole("cell").first();
  await expect(firstRow).toContainText("305419896");
  await expect(firstRow).toContainText("5678 1234");
  await expect(view.locator(".modbus-state")).toContainText(
    en["workbench.fieldTable.confirmed"],
  );
  await expect
    .poll(async () => (await transactions()).length)
    .toBeGreaterThanOrEqual(2);
  await view
    .getByRole("button", { name: en["workbench.registers.stop"] })
    .click();
  await expect(watch).toBeEnabled();
  const settledCount = (await transactions()).length;
  await expect(view.getByRole("status")).toContainText(
    `${en["workbench.timeline.ignored"]} 1`,
  );
  await page.waitForTimeout(400);
  expect((await transactions()).length).toBe(settledCount);
  const first = (await transactions())[0]!;
  expect(first.params).toMatchObject({
    transport: "rtu",
    retryLimit: 0,
    includeTrace: true,
  });
  expect(
    decodeModbusFrame(
      "rtu",
      "request",
      Buffer.from(String(first.params.requestBase64), "base64"),
    ).packet.pdu,
  ).toEqual({ functionCode: 3, address: 100, quantity: 4 });

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult("register-write", {
      functionCode: 16,
      address: 102,
      quantity: 2,
    }),
  );
  const value = view.getByRole("textbox", {
    name: en["workbench.registers.writeValue"],
  });
  await view.getByRole("checkbox", { name: "Instrument panel" }).check();
  const meter = view.getByRole("meter", { name: "Register reading" });
  const slider = view.getByRole("slider", { name: "Adjust pending value" });
  await expect(meter).toHaveAttribute("aria-valuenow", "305419896");
  await value.fill("99");
  const meterAddress = view.getByRole("spinbutton", {
    name: en["workbench.registers.writeAddress"],
  });
  await meterAddress.fill("103");
  await expect(value).toHaveValue("");
  await expect(meter).toHaveAttribute("aria-valuenow", "1");
  await meterAddress.fill("101");
  await value.fill("99");
  await page.setViewportSize({ width: 1120, height: 739 });
  await value.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose("8");
    await expect(sendFloat).toBeDisabled();
    await data
      .getByRole("button", { name: "Edit write 103 · 1", exact: true })
      .click();
    await expect(value).toBeFocused();
    await expect(meterAddress).toHaveValue("101");
    await expect(slider).toHaveValue("99");
    await commit("42");
  });
  await expect(slider).toHaveValue("42");
  await expect(review).toBeHidden();
  expect(await transactions()).toHaveLength(settledCount);
  await data
    .getByRole("button", { name: "Edit write 103 · 1", exact: true })
    .click();
  await expect(
    view.getByRole("spinbutton", {
      name: en["workbench.registers.writeAddress"],
    }),
  ).toHaveValue("103");
  await expect(value).toBeFocused();
  await expect(value).toHaveValue("");
  await expect(meter).toHaveAttribute("aria-valuenow", "1");
  const minimum = view.getByRole("spinbutton", { name: "Scale minimum" });
  await pasteLines(minimum, "1\n2");
  await expect(minimum).toHaveAccessibleDescription(
    en["workbench.instrument.scaleHint"],
  );
  await expect(slider).toHaveCount(0);
  await minimum.fill("0");
  await view
    .getByRole("spinbutton", { name: "Scale maximum" })
    .fill("305419896");
  await slider.press("End");
  await expect(value).toHaveValue("305419896");
  await expect(meter).toHaveAttribute("aria-valuenow", "1");
  await view
    .getByRole("region", { name: "Register reading" })
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("register-instrument.png") });
  expect((await transactions()).length).toBe(settledCount);
  await expect(
    view.getByText("PDU address 102 · wire words (HEX)", { exact: false }),
  ).toBeVisible();
  await expect(secondValue).toHaveText("1");
  await repeatEnterAfterTab(page, slider, sendFloat);
  expect(await transactions()).toHaveLength(settledCount);
  await repeatEnterAfterTab(page, sendFloat, confirm);
  await expect(review).toContainText("Virtual serial · RTU · Unit 1");
  await expect(review).toContainText("103 · One-based · PDU 102");
  await expect(review).toContainText("Unsigned 32-bit · CDAB");
  await expect(review).toContainText("5678 1234");
  await expect(review).toContainText("305419896");
  expect(await transactions()).toHaveLength(settledCount);
  await page.screenshot({ path: info.outputPath("register-review-en.png") });
  await page.keyboard.press("Escape");
  await expect(sendFloat).toBeFocused();
  await expect(value).toHaveValue("305419896");
  expect(await transactions()).toHaveLength(settledCount);
  await confirmNextWrite();
  const receipt = view.getByText(en["workbench.registers.writeConfirmed"], {
    exact: false,
  });
  await expect(receipt).toBeVisible();
  await expect(receipt).not.toContainText("RX [");
  await settings.click();
  await expect(
    page.getByRole("dialog", { name: en["workbench.registers.settings"] }),
  ).toContainText("RX [12, 20)");
  await page.keyboard.press("Escape");
  await view.getByRole("checkbox", { name: "Instrument panel" }).check();
  await expect(
    view.getByText("Unit 1 · Address 103 · Submitted 305419896", {
      exact: false,
    }),
  ).toBeVisible();
  // 写入确认不等于读回。只有下次 FC03 返回后才更新仪表。
  await expect(meter).toHaveAttribute("aria-valuenow", "1");
  expect((await transactions()).length).toBe(settledCount + 1);
  await expect(receipt).not.toContainText(en["workbench.timeline.ignored"]);
  await expect(secondValue).toHaveText("1");
  await expect(view.locator(".modbus-state")).toContainText(
    en["workbench.fieldTable.previous"],
  );
  await data.screenshot({ path: info.outputPath("registers-after-write.png") });
  const written = (await transactions()).at(-1)!;
  expect(written.params.retryLimit).toBe(0);
  expect(
    decodeModbusFrame(
      "rtu",
      "request",
      Buffer.from(String(written.params.requestBase64), "base64"),
    ).packet.pdu,
  ).toEqual({ functionCode: 16, address: 102, values: [0x5678, 0x1234] });

  const readback = view.getByRole("group", {
    name: en["workbench.registers.readback"],
    exact: true,
  });
  async function readOnce(id: string, words?: number[]) {
    await page.evaluate(
      (result) => window.workbenchFixture.setFramingResult(result),
      fixtureResult(id, words && { functionCode: 3, values: words }),
    );
    await read.click();
  }
  await expect(readback).toContainText("Awaiting FC03");
  await value.fill("8");
  await expect(readback).toContainText("Unit 1 · Address 103");
  await expect(readback).toContainText("Expected (HEX) 5678 1234");
  await expect(readback).not.toContainText("Read (HEX)");
  expect(await transactions()).toHaveLength(settledCount + 1);

  await readOnce("register-readback-timeout");
  await expect(
    view.getByText(en["workbench.timeline.outcome.response_timeout"], {
      exact: true,
    }),
  ).toBeVisible();
  await expect(readback).toContainText("Awaiting FC03");
  await expect(readback).not.toContainText("Read (HEX)");
  await expect(secondValue).toHaveText("1");
  expect(await transactions()).toHaveLength(settledCount + 2);

  const matching = [0x5678, 0x1234, 0x5678, 0x1234];
  await readOnce("register-reread", matching);
  await expect(readback).toContainText("First read matches");
  await expect(readback).toContainText("Expected (HEX) 5678 1234");
  await expect(readback).toContainText("Read (HEX) 5678 1234");
  expect(await transactions()).toHaveLength(settledCount + 3);
  await expect(secondValue).toHaveText("305419896");
  await expect(meter).toHaveAttribute("aria-valuenow", "305419896");
  await expect(view.locator(".modbus-state")).toContainText(
    en["workbench.fieldTable.confirmed"],
  );

  // 首行仍与写入一致，只有第二个变量的低字不同。
  await value.fill("305419896");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult("register-second-write", {
      functionCode: 16,
      address: 102,
      quantity: 2,
    }),
  );
  await confirmNextWrite();
  await expect(readback).toContainText("Awaiting FC03");
  await expect(readback).not.toContainText("Read (HEX)");
  expect(await transactions()).toHaveLength(settledCount + 4);
  await readOnce("register-different", [0x5678, 0x1234, 0x5677, 0x1234]);
  await expect(readback).toContainText("First read differs");
  await expect(readback).toContainText("Expected (HEX) 5678 1234");
  await expect(readback).toContainText("Read (HEX) 5677 1234");
  await expect(secondValue).toHaveText("305419895");
  await expect(meter).toHaveAttribute("aria-valuenow", "305419895");
  expect(await transactions()).toHaveLength(settledCount + 5);

  await readOnce("register-later", matching);
  await expect(secondValue).toHaveText("305419896");
  await expect(readback).toContainText("First read differs");
  await expect(readback).toContainText("Read (HEX) 5677 1234");
  expect(await transactions()).toHaveLength(settledCount + 6);
  await data.getByRole("button", { name: /^Edit write 101 · / }).click();
  await value.fill("8");
  await expect(readback).toContainText("Unit 1 · Address 103");
  await expect(readback).toContainText("First read differs");
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult(
      "register-refused-write",
      { functionCode: 16, exceptionCode: 3 },
      { exceptionCode: 3 },
    ),
  );
  await confirmNextWrite();
  await expect(view.getByRole("status")).toContainText(/Device exception.*3/);
  await expect(readback).toHaveCount(0);
  expect(await transactions()).toHaveLength(settledCount + 7);
  await expect(receipt).toHaveCount(0);
  await expect(secondValue).toHaveText("305419896");
  await expect(view.locator(".modbus-state")).toContainText(
    en["workbench.fieldTable.previous"],
  );

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult("register-timeout", undefined, { ignoredFrames: 2 }),
  );
  await confirmNextWrite();
  await expect(view.getByRole("status")).toHaveText(
    `${en["workbench.timeline.outcome.response_timeout"]} · ${en["workbench.timeline.ignored"]} 2`,
  );
  await expect(receipt).toHaveCount(0);
  await expect(secondValue).toHaveText("305419896");
  await expect(view.locator(".modbus-state")).toContainText(
    en["workbench.fieldTable.previous"],
  );

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult(
      "register-exception",
      { functionCode: 4, exceptionCode: 2 },
      { exceptionCode: 2 },
    ),
  );
  await page
    .getByRole("button", {
      name: en["workbench.registers.settings"],
      exact: true,
    })
    .click();
  await view
    .getByRole("combobox", { name: en["workbench.registers.table"] })
    .click();
  await page
    .getByRole("option", { name: en["workbench.registers.input"], exact: true })
    .click();
  await expect(sendFloat).toHaveCount(0);
  await expect(slider).toHaveCount(0);
  await page.keyboard.press("Escape");
  await watch.click();
  await expect(view.getByRole("status")).toContainText(/Device exception.*2/);
  await expect(watch).toBeEnabled();
  await page.waitForTimeout(400);
  await expect(data).toHaveCount(0);
  await expect(readback).toHaveCount(0);
  expect(await transactions()).toHaveLength(settledCount + 9);

  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    fixtureResult("register-watch-timeout", undefined, { ignoredFrames: 0 }),
  );
  await watch.click();
  await expect(view.getByRole("status")).toHaveText(
    en["workbench.timeline.outcome.response_timeout"],
  );
  await expect(watch).toBeEnabled();
  await page.waitForTimeout(400);
  expect(await transactions()).toHaveLength(settledCount + 10);
});

async function rejectOverlongModbusInput(
  field: Locator,
  trigger: Locator,
  limit: number,
  closeEditor = false,
) {
  const page = field.page();
  const original = await field.inputValue();
  expect(original.length).toBeGreaterThan(0);
  const over = original.padEnd(limit) + "G";
  await field.selectText();
  await page.keyboard.insertText(over);
  expect((await field.inputValue()).length).toBe(limit + 1);
  if (closeEditor) await field.press("Escape");
  await trigger.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(new RegExp(String(limit)));
  expect(
    await field.evaluate((input: HTMLTextAreaElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]),
  ).toEqual([limit, limit + 1]);
  if (limit === 2048 || limit === 1539)
    await page.screenshot({
      path: test.info().outputPath("modbus-invalid-" + limit + ".png"),
    });
  await field.fill(original);
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
}

test("the live Modbus slave uses its Host session and commits the settled model", async ({
  page,
}, info) => {
  await verifyLiveSlave(page, "tcp", info);
});

test("the live RTU slave retains the CRC failure and confirmed reply with their source ranges", async ({
  page,
}, info) => {
  await verifyLiveSlave(page, "rtu", info);
});

test("the live ASCII slave confirms the complete LRC and CRLF frame", async ({
  page,
}, info) => {
  await verifyLiveSlave(page, "ascii", info);
});

async function verifyLiveSlave(
  page: Page,
  transport: "tcp" | "rtu" | "ascii",
  info: TestInfo,
) {
  const labels = transport === "ascii" ? zhCN : en;
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-modbus-slave/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid slave manifest fixture");
  const [action] = manifest.contributes.actions;
  if (!action) throw new Error("Missing live slave action");
  const fileRef = {
    hostId: "workbench-gui-host",
    kind: "plugin_result",
    id: "slave-fixture",
    revision: "1",
  };
  const source = {
    hostId: fileRef.hostId,
    sessionId: "session",
    sessionEpoch: "1",
    direction: "rx",
    eventStart: "4",
    eventEnd: "6",
  };
  const time = {
    clockId: "fixture",
    sourceMonoNs: "4000000",
    precision: {
      source: "host_read",
      resolutionNs: "1000000",
      syncMethod: "fixture",
    },
  };
  const processed = [];
  if (transport === "rtu") {
    const bad = Buffer.from(
      encodeModbusFrame("rtu", "request", {
        unitId: 1,
        pdu: { functionCode: 6, address: 0, value: 99 },
      }),
    );
    bad[7] = bad[7]! ^ 1;
    processed.push({
      status: "discarded",
      path: "frame.crc",
      requestBase64: bad.toString("base64"),
      time,
      source: { ...source, byteStart: "10", byteEnd: "18" },
    });
  }
  const wire = Buffer.from(
    encodeModbusFrame(transport, "request", {
      unitId: 1,
      ...(transport === "tcp" && { transactionId: 21 }),
      pdu: { functionCode: 6, address: 1, value: 258 },
    }),
  );
  if (transport === "ascii")
    expect(wire).toEqual(Buffer.from(":010600010102F5\r\n"));
  const write = wire.toString("base64");
  const startByte = transport === "rtu" ? 18 : 10;
  const endByte = startByte + wire.length;
  processed.push({
    status: "replied",
    requestBase64: write,
    responseBase64: write,
    tx: { operationId: "slave-reply", confirmed: true },
    time,
    source: {
      ...source,
      ...(transport === "rtu" && { eventStart: "5" }),
      byteStart: String(startByte),
      byteEnd: String(endByte),
    },
  });
  const encoded = Buffer.from(
    JSON.stringify({
      reason: "request_limit",
      receivedBytes: endByte - 10,
      pendingFrame: false,
      model: {
        unitId: 1,
        tables: { holdingRegisters: [{ start: 0, values: [12, 258] }] },
        faults: [],
      },
      processed,
    }),
  );
  await page.setViewportSize({ width: 720, height: 650 });
  await seedWorkbenchFixture(page, {
    language: transport === "ascii" ? "zh" : "en",
    theme: transport === "ascii" ? "dark" : "light",
    framing: {
      action,
      page: {
        fileRef,
        offset: "0",
        nextOffset: String(encoded.length),
        totalBytes: String(encoded.length),
        bytesBase64: encoded.toString("base64"),
        fingerprint: createHash("sha256").update(encoded).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: labels["workbench.open"] + " Virtual serial",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: labels["workbench.tools.more"] })
    .click();
  await page
    .getByRole("menuitem", { name: labels["workbench.tools.framing"] })
    .click();
  await page
    .getByRole("dialog", { name: labels["workbench.tools.framing"] })
    .getByRole("button", { name: labels["nav.modbusSlave"], exact: true })
    .click();
  const slavePage = page.locator('[data-tool-page="slave"]');
  const slave = slavePage
    .locator('[data-protocol-tool="server"]')
    .or(page.locator(".modbus-popup"));
  await expect(slave.locator("[data-modbus-toggle]")).toBeFocused();
  await slave
    .getByRole("button", { name: labels["workbench.modbusServer.options"] })
    .click();
  const live = slave.getByRole("region", {
    name: labels["workbench.modbusServer.live.title"],
  });
  const start = live.getByRole("button", {
    name: labels["workbench.modbusServer.live.start"],
  });
  await expect(start).toBeDisabled();
  await slave
    .getByRole("combobox", { name: labels["workbench.modbus.transport"] })
    .click();
  await page
    .getByRole("option", { name: transport.toUpperCase(), exact: true })
    .click();
  await page.keyboard.press("Escape");
  await slave
    .getByRole("button", { name: labels["workbench.modbusServer.example"] })
    .click();
  await page
    .getByRole("button", {
      name: labels["workbench.modbusServer.options"],
      exact: true,
    })
    .click();
  await slave
    .getByRole("spinbutton", {
      name: labels["workbench.modbusServer.live.limit"],
    })
    .fill(String(processed.length));
  const delay = slave.getByRole("spinbutton", {
    name: labels["workbench.modbusServer.live.delay"],
  });
  await expect(live.getByRole("heading")).toContainText("Virtual serial");
  if (transport === "rtu") {
    await page.setViewportSize({ width: 420, height: 540 });
    await page.keyboard.press("Escape");
    await slave
      .getByRole("button", { name: labels["workbench.modbusServer.advanced"] })
      .click();
    const model = slave.getByRole("textbox", {
      name: labels["workbench.modbusServer.model"],
    });
    await rejectOverlongModbusInput(model, start, 65536, true);
    expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
    await page
      .getByRole("button", {
        name: labels["workbench.modbusServer.options"],
        exact: true,
      })
      .click();
    await pasteLines(delay, "1\n2");
    await expect(delay).toHaveAccessibleDescription(/2000 ms/);
    await expect(start).toBeDisabled();
    await delay.fill("2001");
    await expect(delay).toHaveAccessibleDescription(/2000 ms/);
    await expect(start).toBeDisabled();
    await delay.fill("0");
  }
  await page.screenshot({
    path: info.outputPath("slave-options-" + transport + ".png"),
  });
  await page.keyboard.press("Escape");
  await live.scrollIntoViewIfNeeded();
  await slavePage.screenshot({
    path: info.outputPath("slave-" + transport + ".png"),
  });
  const settings = slave.getByRole("button", {
    name: labels["workbench.modbusServer.options"],
  });
  if (transport === "tcp") {
    // 让启动按钮与模型浮层同时可见，避免按压落到浮层内部。
    await page.setViewportSize({ width: 1240, height: 760 });
    await slave
      .getByRole("button", { name: labels["workbench.modbusServer.advanced"] })
      .click();
    const field = slave.getByRole("textbox", {
      name: labels["workbench.modbusServer.model"],
    });
    const original = await field.inputValue();
    await field.focus();
    const unit = original.indexOf('"unitId": 1');
    expect(unit).toBeGreaterThanOrEqual(0);
    const selectUnit = () =>
      field.evaluate(
        (el: HTMLTextAreaElement, at) => el.setSelectionRange(at, at + 1),
        unit + '"unitId": '.length,
      );
    await selectUnit();
    await withComposition(page, async (compose, commit) => {
      await compose("8");
      await expect(field).toHaveValue(
        original.replace('"unitId": 1', '"unitId": 8'),
      );
      await expect(slavePage.getByText(/Unit identifier 1/)).toBeVisible();
      await start.hover();
      await page.screenshot({ path: info.outputPath("slave-preedit.png") });
      await confirmWhilePressed(page, start, async () => {
        await expect(field).toBeFocused();
        await commit("7");
      });
      await expect(field).toBeFocused();
      await expect(slavePage.getByText(/Unit identifier 7/)).toBeVisible();
      await expect(
        page.getByRole("dialog", {
          name: labels["workbench.modbusServer.live.review"],
        }),
      ).toBeHidden();
      await selectUnit();
      await compose("9");
      await commit("1");
      await expect(field).toHaveValue(original);
      await expect(slavePage.getByText(/Unit identifier 1/)).toBeVisible();
    });
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 720, height: 650 });
  }
  await settings.click();
  await repeatEnterAfterTab(page, delay, start, settings);
  expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
  await page.keyboard.press("Enter");
  const review = page.getByRole("dialog", {
    name: labels["workbench.modbusServer.live.review"],
  });
  const confirm = review.getByRole("button", {
    name: labels["workbench.modbusServer.live.confirm"],
  });
  const cancel = review.getByRole("button", { name: labels["common.cancel"] });
  await expect(cancel).toBeFocused();
  await expect(review).toContainText("workbench-gui-host / session");
  await expect(review).toContainText(
    labels["workbench.modbusServer.initialValues"],
  );
  await expect(review).toContainText(
    labels[
      transport === "tcp"
        ? "workbench.modbusServer.live.onlyUnit"
        : "workbench.modbusServer.live.serial"
    ].replace("{unit}", "1"),
  );
  await expect(review).toContainText("15000");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  if (transport === "ascii")
    await review.screenshot({ path: info.outputPath("slave-zh.png") });
  if (transport === "rtu") {
    await page.screenshot({ path: info.outputPath("slave-review.png") });
    await auditAccessibility(page, info, "slave-review");
    await repeatEnterAfterTab(page, review.locator("dl"), confirm);
    await expect(review).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(start).toBeFocused();
    await start.click();
  }
  expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
  await confirm.click();
  await expect(live.getByRole("status")).toContainText(
    labels["workbench.modbusServer.live.reason.request_limit"],
  );
  const rows = live.getByRole("listitem");
  await expect(rows).toHaveCount(processed.length);
  const discardText = "Discarded frames 1 · Checksum errors 1";
  if (transport === "rtu") {
    await expect(live).toContainText(discardText);
    const discarded = rows.filter({ hasText: "[10, 18)" });
    await expect(discarded).toContainText(
      labels["workbench.modbusServer.live.frame.discarded"],
    );
    await expect(discarded).toContainText("CRC");
    await expect(discarded).toContainText("#4..6");
    await expect(discarded).not.toContainText(
      labels["workbench.modbusServer.live.txConfirmed"],
    );
  }
  await expect(
    rows.filter({ hasText: `[${startByte}, ${endByte})` }),
  ).toContainText(labels["workbench.modbusServer.live.txConfirmed"]);
  const advanced = slave.getByRole("button", {
    name: labels["workbench.modbusServer.advanced"],
  });
  if ((await advanced.getAttribute("aria-expanded")) === "false")
    await advanced.click();
  await slave
    .getByText(labels["workbench.modbusServer.current"], { exact: true })
    .click();
  await expect(slave.locator("pre")).toContainText("258");
  await expect(
    slave.locator("pre [data-token=property]").first(),
  ).toBeVisible();
  const models = page.locator(".modbus-popup");
  await expect
    .poll(() =>
      models.evaluate((node) => node.scrollHeight - node.clientHeight),
    )
    .toBeLessThanOrEqual(1);
  await expect(models.locator("pre")).toBeInViewport({ ratio: 0.99 });
  await expect(models.locator("textarea")).toBeInViewport({ ratio: 0.99 });
  await page
    .locator(".modbus-popup")
    .screenshot({ path: info.outputPath("models-" + transport + ".png") });
  const calls = await modbusCalls(page, "slave.serve");
  expect(calls).toHaveLength(1);
  const [invocation] = calls;
  expect(invocation).toMatchObject({
    target: {
      hostId: fileRef.hostId,
      kind: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    params: {
      transport,
      model: { unitId: 1 },
      requestLimit: processed.length,
      durationMs: 15000,
      replyDelayMs: 0,
    },
  });
  await page.keyboard.press("Escape");
  if (transport === "tcp") {
    await page
      .getByRole("button", {
        name: labels["workbench.modbusServer.options"],
        exact: true,
      })
      .click();
    await slave
      .getByRole("combobox", { name: labels["workbench.modbus.routing"] })
      .click();
    await page
      .getByRole("option", { name: labels["workbench.modbus.direct"] })
      .click();
    await page.keyboard.press("Escape");
  }
  await page.evaluate(() => window.workbenchFixture.holdNextFraming());
  await start.click();
  if (transport === "tcp") {
    await expect(review).toContainText(
      labels["workbench.modbusServer.live.allUnits"],
    );
    await review.screenshot({ path: info.outputPath("slave-direct.png") });
  }
  await expect(review).toContainText(labels["workbench.modbusServer.current"]);
  await confirm.click();
  const stop = live.getByRole("button", {
    name: labels["workbench.modbusServer.live.stop"],
  });
  await expect(stop).toBeVisible();
  await expect(start).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(live.getByRole("status")).toHaveText(
    labels["workbench.modbusServer.live.stopping"],
  );
  await expect(start).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.settleFramingCancellation(),
  );
  await expect(live.getByRole("status")).toHaveText(
    labels["workbench.modbusServer.live.cancelled"],
  );
  await expect(start).toBeEnabled();
  await expect(start).toBeFocused();
  await expect(slave.locator("pre")).toBeHidden();
  await advanced.click();
  await slave
    .getByText(labels["workbench.modbusServer.current"], { exact: true })
    .click();
  await expect(slave.locator("pre")).toContainText("258");
  await page.keyboard.press("Escape");
  if (transport === "rtu") {
    // 取消下一轮不能覆盖上一轮已核验的 CRC 丢弃记录。
    await page.setViewportSize({ width: 900, height: 680 });
    await page
      .locator("#app-sidebar")
      .getByRole("link", { name: labels["nav.overview"], exact: true })
      .click();
    await expect(slavePage).toBeHidden();
    const guide = await openLossDiagnostics(page);
    const taskLabel = guide.getByText(labels["workbench.guide.slaveTask"], {
      exact: true,
    });
    await expect(taskLabel).toBeVisible();
    await expect(taskLabel.locator("..").locator("dd")).toContainText(
      discardText,
    );
    await expect(
      guide.getByText(labels["workbench.guide.framingPage"], { exact: true }),
    ).toHaveCount(0);
    await revokeReceiveAccess(page);
    await expect(
      guide.getByText(labels["workbench.diagnostics.permissionDenied"]),
    ).toBeVisible();
    await expect(taskLabel).toHaveCount(0);
    await expect(guide).not.toContainText(discardText);
  }
}

test("passive TCP trace pairs reversed replies without sending and clears on revocation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 520 });
  const [intent, tx, rx] = workbenchStreamItems();
  if (
    intent?.kind !== "source" ||
    intent.event.kind !== "tx_intent" ||
    tx?.kind !== "source" ||
    tx.event.kind !== "tx" ||
    rx?.kind !== "source" ||
    rx.event.kind !== "rx"
  )
    throw Error("Missing stream fixture");
  const receipt = tx.event.payload;
  const batch: StreamItem[] = [];
  const point = (ms: number) => ({
    ...rx.event,
    eventSeq: String(batch.length + 1),
    time: { ...rx.event.time, sourceMonoNs: String(ms * 1_000_000) },
  });
  for (const id of [1, 2]) {
    const request = Buffer.from(`000${id}00000006010300000001`, "hex");
    const payload = {
      operationId: `trace-${id}`,
      bytesBase64: request.toString("base64"),
      byteStart: String((id - 1) * request.length),
      byteEnd: String(id * request.length),
    };
    batch.push({
      kind: "source",
      event: { ...point(id * 2 - 1), kind: "tx_intent", payload },
    });
    batch.push({
      kind: "source",
      event: {
        ...point(id * 2),
        kind: "tx",
        payload: {
          ...receipt,
          ...payload,
          acceptedRanges: [{ start: payload.byteStart, end: payload.byteEnd }],
        },
      },
    });
  }
  let offset = 0;
  for (const [ms, hex] of [
    [5, "0002000000050103"],
    [6, "02002a"],
    [9, "0001000000050103020011"],
  ] as const) {
    const chunk = Buffer.from(hex, "hex");
    batch.push({
      kind: "source",
      event: {
        ...point(ms),
        kind: "rx",
        payload: {
          bytesBase64: chunk.toString("base64"),
          byteStart: String(offset),
          byteEnd: String(offset + chunk.length),
        },
      },
    });
    offset += chunk.length;
  }

  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page.evaluate<number, unknown[]>(
    (items) => window.workbenchFixture.emitRaw(items),
    batch,
  );
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog
    .getByText(en["workbench.catalog.title"], { exact: true })
    .click();
  await dialog
    .getByRole("combobox", { name: en["workbench.catalog.need"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.catalog.need.raw"],
      exact: true,
    })
    .click();
  const openTrace = dialog.getByRole("button", {
    name: en["workbench.catalog.open"],
  });
  await openTrace.press("Enter");
  await expect(
    dialog.getByText(en["workbench.trace.title"], { exact: true }),
  ).toBeFocused();
  await dialog
    .getByRole("button", { name: en["workbench.trace.scan"] })
    .click();
  const result = dialog.getByRole("region", {
    name: en["workbench.trace.result"],
  });
  const rows = result.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("ID 1");
  await expect(rows.first()).toContainText("7.000 ms");
  await expect(rows.last()).toContainText("ID 2");
  await expect(rows.last()).toContainText("2.000 ms");
  await expect(result).toContainText("5.000 ms");
  const scan = dialog.getByRole("button", { name: en["workbench.trace.scan"] });
  const timeout = dialog
    .getByText(en["workbench.trace.title"], { exact: true })
    .locator("..")
    .getByLabel(en["workbench.timeline.timeout"], { exact: true });
  await timeout.fill("3");
  await expect(rows.first()).toContainText(en["workbench.trace.matched"]);
  const changed = dialog.getByText(en["workbench.trace.changed"]);
  await expect(changed).toBeVisible();
  await expect(result).toContainText("1000 ms");
  await dialog.screenshot({ path: info.outputPath("snapshot-change.png") });
  await timeout.fill("1000");
  await expect(changed).toHaveCount(0);
  await timeout.fill("3");
  await scan.click();
  await expect(rows.first()).toContainText(en["workbench.trace.late"]);
  await expect(rows.last()).toContainText(en["workbench.trace.matched"]);
  await expect(result).not.toContainText("5.000 ms");
  await dialog.getByLabel(en["workbench.trace.start"]).fill("3");
  await scan.click();
  await expect(rows.first()).toContainText("ID 2");
  await expect(rows.last()).toContainText(en["workbench.trace.orphan"]);
  await pasteLines(timeout, "1\n2");
  await scan.click();
  await expect(timeout).toHaveValue("1 2");
  await expect(timeout).toBeFocused();
  await expect(timeout).toHaveAccessibleDescription(/60000/);
  await timeout.fill("60001");
  await scan.click();
  await expect(timeout).toBeFocused();
  await expect(timeout).toHaveAccessibleDescription(/60000/);
  await expect(timeout).toHaveAttribute("aria-invalid", "true");
  await expect(rows.first()).toContainText("ID 2");
  await dialog.screenshot({ path: info.outputPath("snapshot-timeout.png") });
  await timeout.fill("5");
  await expect(
    dialog.getByText(en["workbench.trace.timeoutInput"]),
  ).toHaveCount(0);
  const from = dialog.getByLabel(en["workbench.trace.start"]);
  await from.fill("18446744073709551616");
  await from.press("Enter");
  await expect(from).toHaveAccessibleDescription(/18446744073709551615/);
  await from.fill("3");
  await from.press("Enter");
  await expect(changed).toHaveCount(0);
  await expect(result).toContainText("5 ms");
  await auditAccessibility(page, info, "modbus-trace");
  await scan.click();
  await expect(result).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await revokeReceiveAccess(page);
  await expect(result).toHaveCount(0);
  await expect(openTrace).toBeDisabled();
});

test("Modbus master reviews a serial broadcast before one confirmed transaction", async ({
  page,
}, info) => {
  const body = Buffer.from(
    JSON.stringify({ outcome: "broadcast_completed", turnaroundMs: 150 }),
  );
  const result = {
    ...fixtureResult("broadcast-test"),
    bytesBase64: body.toString("base64"),
    totalBytes: String(body.length),
    nextOffset: String(body.length),
    fingerprint: createHash("sha256").update(body).digest("hex"),
  };
  const { view, panel } = await openModbusTool(
    page,
    result,
    false,
    "zh",
    "timeline",
  );
  await page.setViewportSize({ width: 420, height: 510 });
  const request = view.getByRole("textbox", {
    name: zhCN["workbench.modbus.requestFrame"],
  });
  const wire = encodeModbusFrame("rtu", "request", {
    unitId: 0,
    pdu: { functionCode: 16, address: 102, values: [4660, 65535] },
  });
  const hex = Buffer.from(wire)
    .toString("hex")
    .toUpperCase()
    .match(/../g)!
    .join(" ");
  await request.fill(hex);
  const trigger = view.getByRole("button", {
    name: zhCN["workbench.timeline.reviewBroadcast"].replace("{code}", "16"),
  });
  await expect(view.getByRole("spinbutton")).toHaveCount(0);
  await expect(
    view.getByText(zhCN["workbench.timeline.noReply"]),
  ).toBeVisible();
  const review = page.getByRole("dialog", {
    name: zhCN["workbench.timeline.broadcastTitle"].replace("{code}", "16"),
  });
  const cancel = review.getByRole("button", { name: zhCN["common.cancel"] });
  const confirm = review.getByRole("button", {
    name: zhCN["workbench.timeline.confirmBroadcast"],
  });
  const calls = () => modbusCalls(page, "transaction");
  await trigger.click();
  await expect(cancel).toBeFocused();
  await expect(review).toContainText(
    zhCN["workbench.timeline.broadcastWarning"],
  );
  await expect(review).toContainText("102–103");
  await expect(review).toContainText("4660 · 0x1234");
  await expect(review).toContainText("65535 · 0xFFFF");
  await expect(review).toContainText("RTU");
  await expect(review).toContainText("workbench-gui-host / session");
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => review.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await auditAccessibility(page, info, "master-broadcast");
  await page.screenshot({ path: info.outputPath("master-broadcast.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(request).toHaveValue(hex);
  await repeatEnterAfterTab(page, trigger, confirm);
  await expect(confirm).toBeFocused();
  expect(await calls()).toHaveLength(0);
  await cancel.click();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await confirm.click();
  const report = view.getByRole("region", {
    name: zhCN["workbench.timeline.result"],
  });
  await expect(report.getByRole("status")).toContainText(
    zhCN["workbench.timeline.broadcast"],
  );
  await expect(report).toContainText("150 ms");
  await expect(report).not.toContainText(zhCN["workbench.timeline.timeouts"]);
  await expect(report).toContainText(hex);
  await report.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await panel.screenshot({ path: info.outputPath("master-result.png") });
  await request.fill("00");
  await expect(report).toContainText(zhCN["workbench.timeline.prior"]);
  await expect(report).toContainText(hex);
  const submitted = await calls();
  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toMatchObject({
    target: { sessionId: "session", sessionEpoch: "1" },
    params: {
      requestBase64: Buffer.from(wire).toString("base64"),
      transport: "rtu",
      retryLimit: 0,
    },
  });
});

test("Modbus master replaces a cancelled broadcast with a single-station write", async ({
  page,
}, info) => {
  const pdu = { functionCode: 6, address: 101, value: 42 };
  const { view } = await openModbusTool(
    page,
    fixtureResult("unit-write", pdu),
    false,
    "en",
    "timeline",
  );
  await page.setViewportSize({ width: 490, height: 525 });
  const request = view.getByRole("textbox", {
    name: en["workbench.modbus.requestFrame"],
  });
  const bytes = (unitId: number, address: number, value: number) =>
    Buffer.from(
      encodeModbusFrame("rtu", "request", {
        unitId,
        pdu: { functionCode: 6, address, value },
      }),
    );
  const send = view.getByRole("button", { name: "Review write · FC06" });
  const broadcast = view.getByRole("button", {
    name: "Review broadcast · FC06",
  });
  const noReply = view.getByText(en["workbench.timeline.noReply"]);
  await request.fill(bytes(0, 100, 23).toString("hex"));
  await expect(noReply).toBeVisible();
  await broadcast.click();
  const warning = page.getByText(en["workbench.timeline.broadcastWarning"]);
  await expect(warning).toBeVisible();
  await page.screenshot({ path: info.outputPath("master-before-single.png") });
  await page.keyboard.press("Escape");
  await expect(broadcast).toBeFocused();
  const wire = bytes(1, pdu.address, pdu.value);
  await request.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose(wire.toString("hex"));
    await expect(noReply).toBeVisible();
    await broadcast.hover();
    await confirmWhilePressed(
      page,
      view.locator('button[type="submit"]'),
      async () => {
        await expect(request).toBeFocused();
        await commit(wire.toString("hex"));
      },
    );
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await request.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose(bytes(0, 100, 23).toString("hex"));
    await expect(noReply).toHaveCount(0);
    await send.hover();
    await confirmWhilePressed(page, send, async () => {
      await expect(request).toBeFocused();
      await commit(wire.toString("hex"));
    });
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(noReply).toHaveCount(0);
  await expect(broadcast).toHaveCount(0);
  await expect(view.getByRole("spinbutton").first()).toBeEnabled();
  await send.click();
  const dialog = page.getByRole("dialog", { name: "Write to device · FC06" });
  await expect(
    dialog.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await expect(dialog).toContainText("Virtual serial · RTU · Unit 1");
  await expect(dialog).toContainText("101");
  await expect(dialog).toContainText("42 · 0x002A");
  await expect(warning).toHaveCount(0);
  await expect(dialog.getByText("Send broadcast")).toHaveCount(0);
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("master-single-review.png") });
  await dialog
    .getByRole("button", { name: en["workbench.registers.confirm"] })
    .click();
  const report = view.getByRole("region", {
    name: en["workbench.timeline.result"],
  });
  await expect(report).toContainText(en["workbench.timeline.outcome.matched"]);
  await expect(report).not.toContainText(en["workbench.timeline.broadcast"]);
  expect(await modbusCalls(page, "transaction")).toEqual([
    expect.objectContaining({
      params: expect.objectContaining({
        requestBase64: wire.toString("base64"),
        retryLimit: 0,
      }),
    }),
  ]);
});

test("Modbus master keeps TCP unit zero local to the selected route and shows every coil", async ({
  page,
}, info) => {
  const { view, panel } = await openModbusTool(
    page,
    fixtureResult("tcp-master-write"),
    false,
    "en",
    "timeline",
  );
  await page.setViewportSize({ width: 448, height: 520 });
  const select = async (label: string, name: string) => {
    await view.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await select(en["workbench.modbus.transport"], "TCP");
  await select(en["workbench.modbus.routing"], en["workbench.modbus.direct"]);
  const request = view.getByRole("textbox", {
    name: en["workbench.modbus.requestFrame"],
  });
  const values = Array.from({ length: 1968 }, (_, i) => i % 3 === 0);
  const wire = encodeModbusFrame("tcp", "request", {
    unitId: 0,
    transactionId: 65535,
    pdu: { functionCode: 15, address: 12, values },
  });
  await request.fill(Buffer.from(wire).toString("hex"));
  const trigger = view.getByRole("button", {
    name: en["workbench.timeline.review"].replace("{code}", "15"),
  });
  await expect(
    view.getByRole("combobox", { name: en["workbench.timeline.retry"] }),
  ).toBeDisabled();
  await view
    .getByRole("combobox", { name: en["workbench.modbus.transport"] })
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  await panel.screenshot({ path: info.outputPath("master-tcp.png") });
  await view
    .getByRole("spinbutton", { name: en["workbench.timeline.timeout"] })
    .press("Enter");
  const review = page.getByRole("dialog", {
    name: en["workbench.timeline.writeTitle"].replace("{code}", "15"),
  });
  await expect(
    review.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await expect(review).toContainText("TCP · Unit 0");
  await expect(review).toContainText(en["workbench.modbus.direct"]);
  await expect(review).not.toContainText(
    en["workbench.timeline.broadcastWarning"],
  );
  await expect(review).toContainText("65535");
  await expect(review).toContainText("12–1979");
  await expect(review).toContainText("1001001001001001");
  const detail = review.locator("dl");
  await expect
    .poll(() => detail.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await auditAccessibility(page, info, "master-coils");
  await page.screenshot({ path: info.outputPath("master-coils.png") });
  await page.keyboard.press("Shift+Tab");
  await expect(detail).toBeFocused();
  await page.keyboard.press("End");
  await expect(review.getByText("1964–1979", { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    review.getByRole("button", { name: en["workbench.registers.confirm"] }),
  ).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await modbusCalls(page, "transaction")).toHaveLength(0);
});

test("the Modbus master timeline uses the selected Host session and shows split receive evidence", async ({
  page,
}, info) => {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-modbus/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid Modbus catalog fixture");
  const action = manifest.contributes.actions.find(
    (item) => item.actionId === "swb.reference.modbus.transaction",
  );
  if (!action) throw new Error("Missing Modbus catalog action");
  const fileRef = {
    hostId: "workbench-gui-host",
    kind: "plugin_result",
    id: "modbus-timeline-fixture",
    revision: "1",
  };
  const clockId = "modbus-fixture-clock";
  const point = (eventSeq: string, monoNs: string) => ({
    eventSeq,
    monoNs,
    clockId,
    source: "host_read",
    resolutionNs: "1000000",
  });
  const received = {
    bytesBase64: Buffer.from([0, 2, 0, 0, 0, 5, 1, 3, 2, 0x12, 0x34]).toString(
      "base64",
    ),
    source: {
      hostId: fileRef.hostId,
      sessionId: "session",
      sessionEpoch: "1",
      direction: "rx",
      eventStart: "7",
      eventEnd: "9",
      byteStart: "11",
      byteEnd: "22",
    },
    timing: {
      clockId,
      txMonoNs: "1200000000",
      rxMonoNs: "1227000000",
      elapsedNs: "27000000",
      txPrecision: {
        source: "host_read",
        resolutionNs: "1000000",
        syncMethod: "fixture",
      },
      rxPrecision: {
        source: "host_read",
        resolutionNs: "1000000",
        syncMethod: "fixture",
      },
    },
  };
  const encoded = Buffer.from(
    JSON.stringify({
      operationId: "second-send",
      outcome: "matched",
      ignoredFrames: 1,
      response: received,
      attempts: [
        {
          operationId: "first-send",
          outcome: "response_timeout",
          ignoredFrames: 0,
          requestTransactionId: 1,
          trace: { tx: point("4", "1000000") },
        },
        {
          operationId: "second-send",
          outcome: "matched",
          ignoredFrames: 1,
          requestTransactionId: 2,
          response: received,
          trace: {
            tx: point("6", "1200000000"),
            rxFirst: {
              ...point("7", "1220500000"),
              source: "line_capture",
              resolutionNs: "500",
            },
            rxLast: point("8", "1227000000"),
          },
        },
      ],
    }),
  );
  await page.setViewportSize({ width: 720, height: 650 });
  await seedWorkbenchFixture(page, {
    language: "en",
    framing: {
      action,
      page: {
        fileRef,
        offset: "0",
        nextOffset: String(encoded.length),
        totalBytes: String(encoded.length),
        bytesBase64: encoded.toString("base64"),
        fingerprint: createHash("sha256").update(encoded).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await expect(
    dialog.getByText(en["workbench.trace.title"], { exact: true }),
  ).toBeVisible();
  await dialog
    .getByText(en["workbench.catalog.title"], { exact: true })
    .click();
  await dialog
    .getByRole("combobox", { name: en["workbench.catalog.need"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.catalog.need.master"],
      exact: true,
    })
    .click();
  await dialog
    .getByRole("button", { name: en["workbench.catalog.open"] })
    .click();
  const timeline = page.locator('[data-protocol-tool="timeline"]');
  await expect(timeline.locator(":scope > summary")).toBeFocused();
  await expect(timeline).toHaveJSProperty("open", true);
  await timeline
    .getByRole("combobox", { name: en["workbench.modbus.transport"] })
    .click();
  await page.getByRole("option", { name: "TCP", exact: true }).click();
  const request = timeline.getByRole("textbox", {
    name: en["workbench.modbus.requestFrame"],
  });
  const send = timeline.getByRole("button", {
    name: en["workbench.timeline.send"],
  });
  await request.fill("00");
  await send.click();
  await expect(request).toBeFocused();
  await expect(timeline.getByRole("alert")).toHaveText(
    en["workbench.timeline.invalidRequest"],
  );
  const transactions = () => modbusCalls(page, "transaction");
  expect(await transactions()).toHaveLength(0);
  const example = timeline.getByRole("button", {
    name: en["workbench.modbus.example"],
  });
  const replace = page.getByRole("dialog", {
    name: en["workbench.modbus.example"],
  });
  await example.click();
  await expect(
    replace.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(example).toBeFocused();
  await expect(request).toHaveValue("00");
  await expect(timeline.getByRole("alert")).toBeVisible();
  await example.click();
  await replace
    .getByRole("button", { name: en["workbench.tools.confirmReplacement"] })
    .click();
  await expect(example).toBeFocused();
  expect(await transactions()).toHaveLength(0);
  await timeline
    .getByRole("combobox", { name: en["workbench.timeline.retry"] })
    .click();
  await page.getByRole("option", { name: "1", exact: true }).click();
  const submitted = await request.inputValue();
  await rejectOverlongModbusInput(request, send, 2048);
  expect(await transactions()).toHaveLength(0);

  const timeout = timeline.getByRole("spinbutton", {
    name: en["workbench.timeline.timeout"],
  });
  const lateWindow = timeline.getByRole("spinbutton", {
    name: en["workbench.timeline.lateWindow"],
  });
  for (const target of [timeout, lateWindow, send]) {
    await request.fill(submitted);
    await request.press("End");
    await repeatEnterAfterTab(page, request, target);
    expect(await transactions()).toHaveLength(0);
  }
  await page.keyboard.press("Enter");
  const result = timeline.getByRole("region", {
    name: en["workbench.timeline.result"],
  });
  await expect(
    result.getByRole("heading", {
      name: /Attempt 1.*Response timed out.*ID 1/,
    }),
  ).toBeVisible();
  await expect(
    result.getByRole("heading", { name: /Attempt 2.*Matched response.*ID 2/ }),
  ).toBeVisible();
  await expect(result.getByText(clockId, { exact: true }).first()).toBeHidden();
  const details = result.locator("summary");
  await expect(result.getByRole("status")).toContainText(
    "Last attempt latency 27.000 ms",
  );
  await result.scrollIntoViewIfNeeded();
  await result.screenshot({ path: info.outputPath("timing-retry.png") });
  await details.focus();
  await details.press("Enter");
  await expect(details).toBeFocused();
  await expect(
    result.getByText("20.500–27.000 ms", { exact: true }),
  ).toBeVisible();
  await expect(
    result.getByText("1199.000 ms · #6", { exact: true }),
  ).toBeVisible();
  await expect(result.getByRole("status")).toContainText("Retries used 1 of 1");
  await expect(result.getByText("6.500 ms", { exact: true })).toBeVisible();
  await expect(result.getByText(clockId, { exact: true })).toHaveCount(2);
  await result.screenshot({ path: info.outputPath("timing-evidence.png") });
  await expect(result).toContainText(
    "1199.000 ms · #6 Host observation / 1000000 ns",
  );
  await expect(result).toContainText(
    "20.500–27.000 ms Line capture / 500 ns → Host observation / 1000000 ns",
  );
  await request.fill("00");
  await lateWindow.fill("500");
  await expect(result.getByText(submitted, { exact: true })).toBeVisible();
  await expect(result).toContainText("Initial request · TCP · Gateway");
  await expect(result).toContainText(
    "Late window (ms) 100 · Timeouts / attempts 1/2 · Of which late 0",
  );
  const calls = await transactions();
  expect(calls).toHaveLength(1);
  await expect(
    result.getByText("#7–#8 · [11, 22)", { exact: true }),
  ).toBeVisible();
  expect(calls[0]).toMatchObject({
    target: {
      hostId: fileRef.hostId,
      kind: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    executionMode: "independent",
    params: {
      transport: "tcp",
      includeTrace: true,
      retryLimit: 1,
      responseTimeoutMs: 1000,
    },
  });
});

test("the framing tool follows the selected session and points to the catalog", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: en["workbench.tools.more"] });
  const name = en["workbench.tools.framing"];
  const dialog = page.getByRole("dialog", { name });
  const openFraming = async () => {
    await menu.click();
    await page.getByRole("menuitem", { name }).click();
    await expect(dialog).toBeVisible();
  };
  await openFraming();
  await expect(
    dialog.getByText(en["workbench.framing.selectSession"]),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();

  await page
    .getByRole("button", {
      name: `${en["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  await openFraming();
  await expect(
    dialog.getByText(en["workbench.framing.unavailable"]),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: en["workbench.framing.openPlugins"] }),
  ).toHaveAttribute("href", "#/plugins");
  await dialog.getByText(en["workbench.modbus.title"], { exact: true }).click();
  const frame = dialog.getByRole("textbox", {
    name: en["workbench.modbus.frame"],
    exact: true,
  });
  await frame.fill("01 03");
  const master = dialog.getByRole("button", {
    name: en["nav.modbusMaster"],
    exact: true,
  });
  await master.click();
  const discard = page.getByRole("button", {
    name: en["lifecycle.discard"],
    exact: true,
  });
  await expect(discard).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(discard).toBeHidden();
  await expect(frame).toHaveValue("01 03");
  await expect(page).toHaveURL(/#\/$/);
  await master.click();
  await discard.click();
  const timeline = page.locator('[data-tool-page="master"]');
  await expect(
    timeline.getByText(en["workbench.modbus.unavailable"]),
  ).toBeVisible();
  await expect(
    timeline.getByRole("button", { name: en["workbench.timeline.send"] }),
  ).toHaveCount(0);
});

test("the packet editor constructs and reads back numeric fields without a session", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await expect(
    dialog.getByText(en["workbench.framing.selectSession"]),
  ).toBeVisible();
  const example = dialog.getByRole("button", {
    name: en["workbench.fields.numericExample"],
  });
  const fieldText = dialog.getByLabel(en["workbench.fields.definition"]);
  await holdEnter(page, example);
  await expect(fieldText).toBeFocused();
  await expect(fieldText).toHaveValue(/^\{/);
  await expect(fieldText).toHaveJSProperty("selectionStart", 0);
  const original = await fieldText.inputValue();
  await holdEnter(page, fieldText);
  await expect(fieldText).toHaveValue("\n\n" + original);
  await example.click();
  const confirmation = page.getByRole("dialog", {
    name: en["workbench.fields.replaceTitle"],
  });
  await expect(
    confirmation.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(example).toBeFocused();
  await expect(fieldText).toHaveValue("\n\n" + original);
  await expect(fieldText).toHaveJSProperty("selectionStart", 2);
  await example.click();
  await holdEnter(
    page,
    confirmation.getByRole("button", {
      name: en["workbench.fields.replace"],
      exact: true,
    }),
  );
  await expect(fieldText).toBeFocused();
  await expect(fieldText).toHaveValue(original);
  await expect(fieldText).toHaveJSProperty("selectionStart", 0);
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  const sample = dialog.getByRole("textbox", { name: "sample", exact: true });
  const reading = dialog.getByRole("textbox", { name: "reading", exact: true });
  await expect(sample).toHaveAccessibleDescription(
    "Signed 16-bit integer · little-endian",
  );
  await expect(reading).toHaveAccessibleDescription(
    "32-bit float · big-endian",
  );
  await sample.fill("-12");
  await reading.fill("1.5");
  const preview = dialog.getByRole("button", {
    name: en["workbench.fields.generate"],
  });
  const generated = dialog.getByLabel(en["workbench.fields.generated"], {
    exact: true,
  });
  await preview.click();
  await expect(generated).toHaveText("F4 FF 3F C0 00 00");
  await expect(dialog.getByRole("row", { name: /reading/ })).toContainText(
    "1.5",
  );
  await sample.fill("-32769");
  await expect(generated).toHaveCount(0);
  await preview.click();
  await expect(dialog.getByRole("alert")).toContainText("values.sample");
  await expect(sample).toHaveAttribute("aria-invalid", "true");
  await sample.fill("-32768");
  await preview.click();
  await expect(generated).toHaveText("00 80 3F C0 00 00");
  await expect(dialog.getByRole("row", { name: /sample/ })).toContainText(
    "-32768",
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();
  await dialog
    .getByRole("combobox", { name: en["workbench.fields.format"] })
    .click();
  await page.getByRole("option", { name: "YAML", exact: true }).click();
  await expect(generated).toHaveCount(0);
  const definition = dialog.getByLabel(en["workbench.fields.definition"]);
  const yaml = [
    'version: "1"',
    "byteLength: 1",
    "fields:",
    "  - id: value",
    "    kind: bytes",
    "    byteOffset: 0",
    "    width: 2",
  ].join("\n");
  await definition.fill(yaml);
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "fields[0].width at line 7, column 5",
  );
  await definition.fill(yaml.replace("width: 2", "width: 1"));
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  await dialog.getByRole("textbox", { name: "value", exact: true }).fill("FF");
  await preview.click();
  await expect(generated).toHaveText("FF");
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();

  await definition.fill(
    [
      'version: "1"',
      "byteLength: 1",
      "fields:",
      "  - id: sensor",
      "    kind: integer",
      "    byteOffset: 0",
      "    width: 1",
      "    order: big",
      "    unit: V",
      "    calibration:",
      "      kind: table",
      "      revision: sensor-2",
      "      interpolation: linear",
      "      points:",
      '        - raw: "3"',
      '          value: "1"',
      '        - raw: "9"',
      '          value: "4"',
    ].join("\n"),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  const physical = dialog.getByRole("textbox", {
    name: "sensor (V)",
    exact: true,
  });
  await expect(physical).toHaveValue("");
  await physical.fill("2.5");
  await preview.click();
  await expect(generated).toHaveText("06");
  const calibrated = dialog.getByRole("row", { name: /sensor/ });
  await expect(calibrated).toContainText("2.5 V");
  await expect(calibrated).toContainText("Raw 6 · calibration sensor-2");
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();

  await definition.fill(
    [
      'version: "1"',
      "byteLength: 1",
      "fields:",
      "  - id: sensor",
      "    kind: integer",
      "    byteOffset: 0",
      "    width: 1",
      "    order: big",
      "    unit: V",
      "    calibration:",
      "      kind: polynomial",
      "      revision: sensor-3",
      '      coefficients: ["1", "0", "0.25"]',
      '      rawRange: { min: "0", max: "5" }',
    ].join("\n"),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  await physical.fill("3.25");
  await preview.click();
  await expect(generated).toHaveText("03");
  await expect(calibrated).toContainText("3.25 V");
  await expect(calibrated).toContainText("Raw 3 · calibration sensor-3");
  await physical.fill("3.251");
  await preview.click();
  await expect(generated).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toContainText("values.sensor");
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();

  await definition.fill(
    [
      'version: "1"',
      "byteLength: 8",
      "fields:",
      "  - id: sensor",
      "    kind: integer",
      "    byteOffset: 0",
      "    width: 8",
      "    order: big",
      "    unit: V",
      "    calibration:",
      "      kind: polynomial",
      "      revision: wide-sensor",
      `      coefficients: ["0", "0", "0", "0", "0", "${"9".repeat(40)}"]`,
    ].join("\n"),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  const widePhysical =
    "21359870359209100818160612599829711375474070159634879473074651489308858879960799100126209415055434353244943115814890165327925912350490625";
  await physical.fill(widePhysical);
  await expect(physical).toHaveValue(widePhysical);
  await preview.click();
  await expect(generated).toHaveText("FF FF FF FF FF FF FF FF");
  await expect(calibrated).toContainText(widePhysical + " V");
  await expect(calibrated).toContainText(
    "Raw 18446744073709551615 · calibration wide-sensor",
  );
});

const assembledHex = "AA 55 03 02 01 10 20 30 03 0D";
async function openFrameTemplate(page: Page, t: typeof en | typeof zhCN) {
  const name = t["workbench.tools.framing"];
  const direct = page.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) await direct.click();
  else {
    await page
      .getByRole("button", { name: t["workbench.tools.more"], exact: true })
      .click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const dialog = page.getByRole("dialog", { name, exact: true });
  await dialog
    .locator("summary")
    .filter({ hasText: t["workbench.frameTemplate.title"] })
    .click();
  const form = dialog.locator("form.workbench-frame-template");
  const preview = form.getByRole("button", {
    name: t["workbench.frameTemplate.preview"],
  });
  const load = form.getByRole("button", {
    name: t["workbench.frameTemplate.loadDraft"],
  });
  return { dialog, form, preview, load };
}

test("frame draft ignores a candidate until the value is committed and assembled again", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/");
  const { form, preview, load } = await openFrameTemplate(page, en);
  const draft = page.locator(".workbench-draft");
  const result = form.getByRole("textbox", {
    name: en["workbench.frameTemplate.result"],
  });
  await preview.click();
  await expect(result).toHaveValue(assembledHex);
  const fields = [
    en["workbench.frameTemplate.header"],
    en["workbench.frameTemplate.variableValue"].replace("{name}", "data"),
    en["workbench.frameTemplate.variableValue"].replace("{name}", "serial"),
    en["workbench.frameTemplate.tail"],
    ...(["sequence", "payload"] as const).map((part) =>
      en["workbench.frameTemplate.controlFor"]
        .replace("{part}", en[`workbench.frameTemplate.${part}`])
        .replace("{control}", en["workbench.frameTemplate.variable"]),
    ),
  ];
  for (const name of fields) {
    const field = form.getByRole("textbox", { name, exact: true });
    await field.press("End");
    await withComposition(page, async (compose) => {
      await compose("2");
      await expect(result).toHaveValue(assembledHex);
      await expect(preview).toBeDisabled();
      await load.hover();
      await confirmWhilePressed(page, load, async () => {
        await expect(field).toBeFocused();
        await compose("");
      });
    });
    await expect(draft).toHaveValue("");
    await expect(result).toHaveValue(assembledHex);
  }
  const serial = form.getByRole("textbox", { name: fields[2], exact: true });
  await serial.selectText();
  await withComposition(page, async (compose, commit) => {
    await compose("7");
    await preview.hover();
    await confirmWhilePressed(page, preview, () => commit("259"));
  });
  await expect(result).toHaveCount(0);
  await expect(load).toHaveCount(0);
  await preview.click();
  const next = "AA 55 03 03 01 10 20 30 02 0D";
  await expect(result).toHaveValue(next);
  await form
    .getByRole("button", { name: en["workbench.frameTemplate.useFrame"] })
    .click();
  const source = form.getByRole("textbox", {
    name: en["workbench.frameTemplate.source"],
  });
  const decode = form.getByRole("button", {
    name: en["workbench.frameTemplate.decode"],
  });
  await source.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("0");
    await decode.hover();
    await confirmWhilePressed(page, decode, () => compose(""));
  });
  await expect(source).toHaveValue(next);
  await expect(load).toHaveCount(0);
  await decode.click();
  await load.click();
  await expect(draft).toHaveValue(next);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("frame template JSON preedit preserves the result and syntax highlighting on cancel", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 560 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  const { dialog, form, preview, load } = await openFrameTemplate(page, zhCN);
  await preview.click();
  const name = zhCN["workbench.frameTemplate.templateJson"];
  await form.getByText(name, { exact: true }).click();
  const json = form.getByRole("textbox", { name });
  const definition = await json.inputValue();
  const apply = form.getByRole("button", {
    name: zhCN["workbench.frameTemplate.apply"],
  });
  await json.press("Control+Home");
  await withComposition(page, async (compose) => {
    await compose("n");
    await expect(apply).toBeDisabled();
    await expect(load).toBeDisabled();
    await expect(form.locator(".workbench-json-ink")).toHaveCount(0);
    await compose("");
  });
  await expect(json).toHaveValue(definition);
  await expect(load).toBeEnabled();
  await expect(form.locator(".workbench-json-ink")).toHaveText(definition);
  await json.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("template-json.png") });
  await json.fill(definition.replace('"AA 55"', '"AA 56"'));
  await json.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("2");
    await apply.hover();
    await confirmWhilePressed(page, apply, () => compose(""));
  });
  await expect(apply).toBeEnabled();
  await expect(page.locator(".workbench-draft")).toHaveValue("");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const [language, theme, t] of [
  ["zh", "dark", zhCN],
  ["en", "light", en],
] as const) {
  test(`long frame errors select the original bytes and allow correction without sending (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 460 });
    await seedWorkbenchFixture(page, { language, theme });
    await page.goto("./#/");
    const draft = page.locator(".workbench-draft");
    await draft.fill("KEEP");
    const { dialog, form, load } = await openFrameTemplate(page, t);
    await form
      .getByRole("combobox", { name: t["workbench.frameTemplate.mode"] })
      .press("ArrowDown");
    await page
      .getByRole("option", {
        name: t["workbench.frameTemplate.decode"],
        exact: true,
      })
      .click();
    const source = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.source"],
    });
    const verify = form.getByRole("button", {
      name: t["workbench.frameTemplate.decode"],
    });
    const issue = form.getByRole("alert");
    const prefix = "aa55 f0\t0201\n" + "00000000 00000000\n".repeat(30);
    const frame = prefix + "fe 0d";
    await source.fill(frame);
    await source.press("Control+Home");
    await verify.click();
    await expect(source).toBeFocused();
    await expect(issue).toContainText(
      t["workbench.frameTemplate.invalidChecksum"],
    );
    await dialog.screenshot({
      path: info.outputPath("checksum-" + language + ".png"),
    });
    await expect(source).toHaveJSProperty("selectionStart", prefix.length);
    await expect(source).toHaveJSProperty("selectionEnd", prefix.length + 2);
    await expect(issue).toContainText("[245, 246)");
    await expect(issue).toContainText(
      t["workbench.frameTemplate.calculated"].replace("{hex}", "03"),
    );
    expect(
      await source.evaluate(
        (node) => node.scrollHeight - node.clientHeight - node.scrollTop,
      ),
    ).toBeLessThanOrEqual(1);
    await expect(issue).toBeInViewport({ ratio: 1 });
    await expect(source).toHaveValue(frame);
    await expect(load).toHaveCount(0);
    await page.keyboard.insertText("03");
    await expect(issue).toHaveCount(0);
    await verify.click();
    const result = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.result"],
    });
    await expect(result).toHaveValue(
      "AA 55 F0 02 01 " + "00 ".repeat(240) + "03 0D",
    );
    await dialog.screenshot({
      path: info.outputPath("decoded-" + language + ".png"),
    });
    const trace = form.getByRole("region", {
      name: t["workbench.frameTemplate.trace"],
    });
    await trace.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("trace-" + language + ".png"),
    });
    expect(
      await trace.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    const payload = trace.locator("details");
    await payload.locator("summary").press("Enter");
    await expect(payload).toContainText("00 ".repeat(240).trim());
    await payload.locator("summary").press("Enter");
    await expect(payload).toHaveJSProperty("open", false);
    const field = trace.getByRole("button", {
      name: t["workbench.frameTemplate.locate"]
        .replace("{field}", t["workbench.frameTemplate.length"])
        .replace("{range}", "[2, 3)"),
    });
    await field.press("Enter");
    await expect(source).toBeFocused();
    await expect(source).toHaveJSProperty("selectionStart", 5);
    await expect(source).toHaveJSProperty("selectionEnd", 7);
    await expect(source).toHaveJSProperty("scrollTop", 0);
    await page.keyboard.insertText("f1");
    await expect(result).toHaveCount(0);
    await verify.click();
    await expect(issue).toContainText(
      t["workbench.frameTemplate.invalidLength"],
    );
    await expect(source).toHaveJSProperty("selectionStart", 5);
    await page.keyboard.insertText("f0");
    const compact =
      "aa55f00201" + "00".repeat(120) + "😅" + "00".repeat(120) + "030d";
    await source.fill(compact);
    await source.press("Control+Home");
    await verify.click();
    await expect(issue).toHaveText(t["workbench.escape.hex"]);
    await expect(source).toHaveJSProperty("selectionStart", 250);
    await expect(source).toHaveJSProperty("selectionEnd", 252);
    expect(await source.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await dialog.screenshot({
      path: info.outputPath("middle-" + language + ".png"),
    });
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const [width, height, language, theme, t] of [
  [420, 510, "zh", "dark", zhCN],
  [1240, 760, "en", "light", en],
] as const) {
  test(`frame draft loads offline without sending and restores focus at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, { language, theme });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    const { dialog, form, preview, load } = await openFrameTemplate(page, t);
    await expect(load).toHaveCount(0);
    await preview.focus();
    await form.evaluate((node) =>
      node.closest("details")!.dispatchEvent(new Event("toggle")),
    );
    await expect(preview).toBeFocused();
    await repeatEnterAfterTab(page, preview, load);
    await expect(load).toBeEnabled();
    await expect(load).toHaveAccessibleDescription(
      new RegExp(t["workbench.unconnectedDraft"]),
    );
    await expect(page.locator(".workbench-draft")).toHaveValue("");
    await load.dispatchEvent("compositionstart", { data: "" });
    await load.press("Enter");
    await load.dispatchEvent("compositionend", { data: "" });
    await expect(page.locator(".workbench-draft")).toHaveValue("");
    await load.press("Enter");
    await expect(form.getByRole("status")).toContainText(
      t["workbench.frameTemplate.draft.loaded"],
    );
    await expect(load).toBeFocused();
    await expect(load).toBeDisabled();
    await load.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("draft-frame-loaded.png"),
    });
    await auditAccessibility(page, info, "draft-frame-loaded");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(draft).toHaveValue(assembledHex);
    await expect(draft).toBeFocused();
    const sender = page.getByRole("region", {
      name: t["workbench.send"],
      exact: true,
    });
    const hexMode = sender.getByRole("radio", { name: "HEX", exact: true });
    await expect(hexMode).toBeChecked();
    if (language === "en") {
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Close session", exact: true }),
      ).toBeEnabled();
      await expect(draft).toHaveValue(assembledHex);
      await expect(hexMode).toBeChecked();
      await expect(
        sender.getByRole("note", { name: "Bytes to send" }),
      ).toHaveText("10 B");
    }
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === "session.tx",
        ),
      ),
    ).toEqual([]);
  });
}

test("frame draft preserves the active draft and bypasses only the inherited ending on explicit load", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  await draft.fill("AT+KEEP");
  const ending = sender.getByRole("combobox", {
    name: "Line ending",
    exact: true,
  });
  await ending.click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  const first = await openFrameTemplate(page, en);
  await first.preview.click();
  await expect(first.load).toBeDisabled();
  await expect(first.form.getByRole("status")).toContainText(
    en["workbench.frameTemplate.draft.occupied"],
  );
  await first.load.scrollIntoViewIfNeeded();
  await first.dialog.screenshot({
    path: info.outputPath("draft-frame-occupied.png"),
  });
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("AT+KEEP");
  await expect(ending).toHaveText("CRLF");
  await draft.clear();
  const next = await openFrameTemplate(page, en);
  await next.preview.click();
  await expect(next.load).toHaveAccessibleDescription(/Virtual serial/);
  await next.load.click();
  await expect(next.form.getByRole("status")).toContainText(
    en["workbench.frameTemplate.draft.loaded"],
  );
  await page.keyboard.press("Escape");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue(assembledHex);
  await expect(sender.getByRole("note", { name: "Bytes to send" })).toHaveText(
    "10 B",
  );
  await expect(
    sender.getByRole("button", { name: "Restore send line ending (CRLF)" }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await expect(
    sender.getByText(en["workbench.frameTemplate.noEnding"], { exact: true }),
  ).toBeVisible();
  await sender.screenshot({ path: info.outputPath("draft-frame-editor.png") });
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([
      Buffer.from(assembledHex.replaceAll(" ", ""), "hex").toString("base64"),
    ]);
});

test("frame draft blocks a late permission loss and keeps edited template work until explicit discard", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const { dialog, form, load, preview } = await openFrameTemplate(page, en);
  const header = form.getByRole("textbox", {
    name: en["workbench.frameTemplate.header"],
    exact: true,
  });
  await header.fill("AA 56");
  await preview.click();
  await expect(load).toBeEnabled();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(load).toBeDisabled();
  await load.press("Enter");
  await expect(page.locator(".workbench-draft")).toHaveValue("");
  await publishSessionChange(page, 3);
  await expect(load).toBeEnabled();
  await load.click();
  const expected = assembledHex.replace("AA 55", "AA 56");
  await expect(page.locator(".workbench-draft")).toHaveValue(expected);
  await header.fill("AA 57");
  await expect(load).toHaveCount(0);
  await preview.click();
  await expect(form.getByRole("status")).toContainText(
    en["workbench.frameTemplate.draft.occupied"],
  );
  await page.keyboard.press("Escape");
  const leave = page.getByRole("button", {
    name: "Discard and continue",
    exact: true,
  });
  await expect(leave).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leave).toBeHidden();
  await expect(header).toHaveValue("AA 57");
  await dialog.press("Escape");
  await leave.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".workbench-draft")).toHaveValue(expected);
  await expect(page.locator(".workbench-draft")).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const condition of ["checksum", "preprocess", "restricted"] as const) {
  test(`frame draft refuses extra processing or a read-only target — ${condition}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1240, height: 760 });
    await seedWorkbenchFixture(page, {
      language: "en",
      readOnly: condition === "restricted",
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    if (condition === "checksum") {
      await page
        .getByRole("button", { name: "Send checksum", exact: true })
        .click();
      const setup = page.getByRole("dialog", { name: "Send checksum" });
      await setup
        .getByRole("combobox", { name: "Algorithm", exact: true })
        .click();
      await page.getByRole("option", { name: "Sum-8", exact: true }).click();
      await page.keyboard.press("Escape");
    } else if (condition === "preprocess") {
      await page
        .getByRole("button", { name: "Send preprocessing", exact: true })
        .click();
      await page.getByRole("switch", { name: "Enable preprocessing" }).click();
      await page.keyboard.press("Escape");
    }
    const { preview, form, load } = await openFrameTemplate(page, en);
    await preview.click();
    await expect(form.getByRole("status")).toContainText(
      en[`workbench.frameTemplate.draft.${condition}`],
    );
    await expect(load).toBeDisabled();
    await load.press("Enter");
    await expect(page.locator(".workbench-draft")).toHaveValue("");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const { width, height, language, theme, t } of [
  { width: 420, height: 460, language: "zh", theme: "dark", t: zhCN },
  { width: 1240, height: 760, language: "en", theme: "light", t: en },
] as const) {
  test(`frame templates trace named variables and checksum at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, { language, theme });
    await page.goto("./#/");
    const { dialog, form, load } = await openFrameTemplate(page, t);
    const header = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.header"],
      exact: true,
    });
    await expect(header).toBeFocused();
    await expect(header).toHaveValue("AA 55");
    const overflow = "AA 55".padEnd(12288) + "!";
    await header.selectText();
    await page.keyboard.insertText(overflow);
    expect((await header.inputValue()).length).toBe(overflow.length);
    await header.press("Enter");
    await expect(header).toHaveAttribute("aria-invalid", "true");
    await pasteLines(header, "A\r\nA");
    await expect(header).toHaveValue("A A");
    await header.press("Enter");
    await expect(header).toHaveAttribute("aria-invalid", "true");
    await pasteLines(header, "AA\n55");
    await expect(header).toHaveValue("AA 55");
    const geometry = await form.evaluate((element) => {
      const controls = [
        ...element.querySelectorAll("input, [data-slot='select-trigger']"),
      ];
      const heights = controls.map(
        (node) => node.getBoundingClientRect().height,
      );
      const firstControls = element.querySelectorAll(
        ".workbench-frame-template-controls > label:first-child :is(input, [data-slot='select-trigger']), fieldset > legend",
      );
      const leftEdges = Array.from(
        firstControls,
        (node) => node.getBoundingClientRect().left,
      );
      const labels = [
        ...element.querySelectorAll<HTMLElement>("[data-slot='select-value']"),
      ];
      return {
        contained: element.scrollWidth <= element.clientWidth + 1,
        consistent: Math.max(...heights) - Math.min(...heights) <= 1,
        aligned: Math.max(...leftEdges) - Math.min(...leftEdges) <= 1,
        labelsFit: labels.every(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      };
    });
    expect(geometry).toEqual({
      contained: true,
      consistent: true,
      aligned: true,
      labelsFit: true,
    });
    await dialog.screenshot({
      path: info.outputPath("frame-template-controls.png"),
    });
    const preview = form.getByRole("button", {
      name: t["workbench.frameTemplate.preview"],
    });
    const result = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.result"],
    });
    const payload = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.variableValue"].replace(
        "{name}",
        "data",
      ),
    });
    const serial = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.variableValue"].replace(
        "{name}",
        "serial",
      ),
    });
    const variable = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.controlFor"]
        .replace("{part}", t["workbench.frameTemplate.sequence"])
        .replace("{control}", t["workbench.frameTemplate.variable"]),
      exact: true,
    });
    await variable.selectText();
    await page.keyboard.insertText("a".repeat(65));
    await expect(variable).toHaveValue("a".repeat(65));
    await preview.click();
    await expect(variable).toBeFocused();
    await expect(variable).toHaveAccessibleDescription(
      t["workbench.frameTemplate.variableRule"],
    );
    await variable.fill("serial");
    await serial.selectText();
    await page.keyboard.insertText("184467440737095516150");
    await expect(serial).toHaveValue("184467440737095516150");
    await preview.click();
    await expect(serial).toBeFocused();
    await pasteLines(serial, "2\n58");
    await expect(serial).toHaveValue("2 58");
    await serial.fill("258");
    await serial.dispatchEvent("compositionstart", { data: "" });
    await serial.press("Enter");
    await serial.dispatchEvent("compositionend", { data: "" });
    await expect(result).toHaveCount(0);
    await payload.selectText();
    await page.keyboard.insertText(overflow);
    expect((await payload.inputValue()).length).toBe(overflow.length);
    await preview.click();
    await expect(payload).toBeFocused();
    await expect(result).toHaveCount(0);
    await payload.fill("10 20 30");
    await preview.click();
    await expect(result).toHaveValue("AA 55 03 02 01 10 20 30 03 0D");
    await expect(load).toBeEnabled();
    await expect(
      form.getByRole("table").getByText("[5, 8)", { exact: true }),
    ).toBeVisible();
    const trace = form.getByRole("region", {
      name: t["workbench.frameTemplate.trace"],
    });
    expect(
      await trace.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await trace
      .getByRole("button", {
        name: t["workbench.frameTemplate.locate"]
          .replace("{field}", t["workbench.frameTemplate.payload"])
          .replace("{range}", "[5, 8)"),
      })
      .click();
    await expect(result).toBeFocused();
    await expect(result).toHaveJSProperty("selectionStart", 15);
    await expect(result).toHaveJSProperty("selectionEnd", 23);
    await payload.fill("F");
    await expect(result).toHaveCount(0);
    await preview.click();
    await expect(payload).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByRole("alert")).toHaveText(
      t["workbench.frameTemplate.payloadRule"].replace("{format}", "HEX"),
    );
    await payload.fill("10 20 30");
    await preview.click();
    await result.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("frame-template-result.png"),
    });

    await form
      .getByRole("button", { name: t["workbench.frameTemplate.useFrame"] })
      .click();
    const source = form.getByRole("textbox", {
      name: t["workbench.frameTemplate.source"],
    });
    const verify = form.getByRole("button", {
      name: t["workbench.frameTemplate.decode"],
    });
    await expect(source).toHaveValue("AA 55 03 02 01 10 20 30 03 0D");
    await expect(result).toHaveCount(0);
    await source.selectText();
    await page.keyboard.insertText(overflow);
    expect((await source.inputValue()).length).toBe(overflow.length);
    await verify.click();
    await expect(source).toHaveAccessibleDescription(
      t["workbench.frameTemplate.inputLimit"],
    );
    await source.fill("BA 55 03 02 01 10 20 30 03 0D");
    const switchMode = async (name: string) => {
      await form
        .getByRole("combobox", { name: t["workbench.frameTemplate.mode"] })
        .press("ArrowDown");
      await page.getByRole("option", { name, exact: true }).click();
    };
    await switchMode(t["workbench.frameTemplate.assemble"]);
    await preview.click();
    await expect(
      form.getByRole("button", { name: t["workbench.frameTemplate.useFrame"] }),
    ).toHaveCount(0);
    await switchMode(t["workbench.frameTemplate.decode"]);
    await expect(source).toHaveValue("BA 55 03 02 01 10 20 30 03 0D");
    await verify.click();
    await expect(source).toBeFocused();
    await expect(source).toHaveAttribute("aria-invalid", "true");
    await expect(header).not.toHaveAttribute("aria-invalid", "true");
    await expect(form.getByRole("alert")).toContainText(
      t["workbench.frameTemplate.header"],
    );
    await source.fill("AA 55 03 02 01 10 20 30 04 0D");
    await verify.click();
    await expect(form.getByRole("alert")).toContainText(
      t["workbench.frameTemplate.invalidChecksum"],
    );
    await source.fill("AA 55 03 02 01 10 20 30 03 0D");
    await verify.click();
    await expect(result).toHaveValue("AA 55 03 02 01 10 20 30 03 0D");
    await expect(
      form.getByRole("table").getByText("serial = 258", { exact: true }),
    ).toBeVisible();
    await load.click();
    await expect(page.locator(".workbench-draft")).toHaveValue(assembledHex);
    const jsonLabel = t["workbench.frameTemplate.templateJson"];
    await form.getByText(jsonLabel, { exact: true }).click();
    const json = form.getByRole("textbox", { name: jsonLabel });
    const definition = await json.inputValue();
    const future = definition.replace('"version": "1"', '"version": "2"');
    const apply = form.getByRole("button", {
      name: t["workbench.frameTemplate.apply"],
    });
    const tooLong = definition.padEnd(16384) + "!";
    await json.selectText();
    await page.keyboard.insertText(tooLong);
    expect((await json.inputValue()).length).toBe(tooLong.length);
    await expect(verify).toBeDisabled();
    await expect(header).toBeDisabled();
    await expect(result).toHaveCount(0);
    await apply.click();
    await expect(json).toBeFocused();
    await expect(json).toHaveAccessibleDescription(
      t["workbench.frameTemplate.jsonLimit"],
    );
    await json.fill(future);
    await apply.click();
    await expect(json).toHaveValue(future);
    await expect(json).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByRole("alert")).toHaveText(
      t["workbench.frameTemplate.versionRule"],
    );
    expect(
      await json.evaluate(
        (element: HTMLTextAreaElement) => element.selectionStart,
      ),
    ).toBe(future.indexOf('"version"'));
    await expect(verify).toBeDisabled();
    expect(await json.evaluate((element) => element.scrollTop)).toBe(0);
    await dialog.screenshot({ path: info.outputPath("template-pending.png") });
    await auditAccessibility(page, info, "template-pending");
    await form
      .getByRole("button", {
        name: t["workbench.frameTemplate.revert"],
        exact: true,
      })
      .click();
    await expect(json).toHaveValue(definition);
    await expect(header).toBeEnabled();
    await expect(verify).toBeEnabled();
    await form
      .getByRole("button", { name: t["workbench.frameTemplate.undoRevert"] })
      .click();
    await expect(json).toHaveValue(future);
    await expect(header).toBeDisabled();
    await expect(header).toHaveValue("AA 55");
    await json.fill(definition.replace('"AA 55"', '"AA 56"'));
    await apply.click();
    await expect(json).not.toHaveAttribute("aria-invalid", "true");
    await expect(header).toHaveValue("AA 56");
    await expect(load).toHaveCount(0);
    await expect(page.locator(".workbench-draft")).toHaveValue(assembledHex);
    expect(
      await page.evaluate(
        () =>
          window.workbenchFixture.invocations.filter(
            ({ actionId }) => actionId === "session.tx",
          ).length,
      ),
    ).toBe(0);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`CRC sample preedit preserves drafts and blocks removal and analysis (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 420 : 820,
      height: 580,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
    await page
      .getByRole("menuitem", { name: t["workbench.tools.framing"] })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t["workbench.tools.framing"],
    });
    await dialog.getByText(t["workbench.crc.title"], { exact: true }).click();
    const field = (index: number, key: "bytes" | "checksum") =>
      dialog
        .getByRole("group", {
          name: t["workbench.crc.sample"].replace("{index}", String(index)),
          exact: true,
        })
        .getByRole("textbox", { name: t[`workbench.crc.${key}`] });
    const add = dialog.getByRole("button", { name: t["workbench.crc.add"] });
    const remove = dialog.getByRole("button", {
      name: t["workbench.crc.removeSample"].replace("{index}", "2"),
    });
    const analyze = dialog.getByRole("button", {
      name: t["workbench.crc.analyze"],
    });
    await field(1, "bytes").fill("00");
    await field(1, "checksum").fill("00");
    await add.click();
    const bytes = field(2, "bytes"),
      checksum = field(2, "checksum");
    await bytes.fill("A");
    await bytes.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("b");
      await expect(bytes).toHaveValue("Ab");
      await remove.hover();
      await page.screenshot({
        path: info.outputPath("crc-preedit.png"),
        animations: "disabled",
      });
      await page.mouse.down();
      try {
        await commit("F");
      } finally {
        await page.mouse.up();
      }
    });
    await expect(bytes).toHaveValue("AF");
    await expect(bytes).toBeFocused();
    await checksum.fill("01");
    await checksum.press("End");
    await withComposition(page, async (compose) => {
      await compose("x");
      await expect(checksum).toHaveValue("01x");
      await expect(add).toBeDisabled();
      await expect(remove).toBeDisabled();
      await analyze.hover();
      await confirmWhilePressed(page, analyze, () => compose(""));
    });
    await expect(checksum).toBeFocused();
    await expect(checksum).toHaveValue("01");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveCount(0);
    await remove.click();
    await expect(bytes).toHaveCount(0);
    await expect(field(1, "bytes")).toBeFocused();
    await expect(field(1, "checksum")).toHaveValue("00");
    await analyze.click();
    await expect(dialog.getByRole("status")).toContainText(
      t["workbench.crc.moreSamples"],
    );
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("CRC inputs retain pasted data, locate bad HEX and keep sample focus at 420px", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 520 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"] })
    .click();
  await page
    .getByRole("menuitem", { name: zhCN["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.tools.framing"],
  });
  await dialog.getByText("CRC 识别", { exact: true }).click();
  const first = dialog.getByRole("group", { name: "样本 1", exact: true });
  const second = dialog.getByRole("group", { name: "样本 2", exact: true });
  const bytes = first.getByRole("textbox", { name: "参与计算的字节" });
  const checksum = first.getByRole("textbox", { name: "校验字节" });
  const submit = dialog.getByRole("button", { name: "查找 CRC 候选" });
  const add = dialog.getByRole("button", { name: "添加样本" });
  const remove = dialog.getByRole("button", { name: "移除样本 2" });
  const header = "31 32 33 34 35 36 37 38 39";
  const long = "37 4B".padEnd(12) + "G";
  await bytes.fill(header);
  await checksum.focus();
  await page.keyboard.insertText(long);
  await submit.click();
  await dialog.screenshot({ path: info.outputPath("crc-invalid.png") });
  await expect(checksum).toHaveValue(long);
  const match = dialog.getByRole("row", { name: /CRC-16\/MODBUS/ });
  await expect(match).toHaveCount(0);
  await expect(checksum).toBeFocused();
  await expect(checksum).toHaveAccessibleDescription(
    /样本 1 · 校验字节.*十六进制/,
  );
  const selection = (element: Element) => {
    if (!(
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
    ))
      throw new Error("Expected an editor");
    return element.value.slice(
      element.selectionStart ?? 0,
      element.selectionEnd ?? 0,
    );
  };
  expect(await checksum.evaluate(selection)).toBe("G");
  await pasteLines(checksum, "3\r\n7 4B");
  await expect(checksum).toHaveValue("3 7 4B");
  await checksum.press("Enter");
  await expect(match).toHaveCount(0);
  expect(await checksum.evaluate(selection)).toBe("3");
  await pasteLines(checksum, "37\n4B");
  await expect(checksum).toHaveValue("37 4B");
  await submit.press("Enter");
  await expect(match).toBeVisible();
  await match.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("crc-candidates.png") });
  expect(
    await match.evaluate(
      (node) =>
        node.closest("table")!.scrollWidth <=
        node.closest("details")!.clientWidth,
    ),
  ).toBe(true);
  await auditAccessibility(page, info, "crc-narrow");
  await add.press("Enter");
  const next = second.getByRole("textbox", { name: "参与计算的字节" });
  await expect(next).toBeFocused();
  await expect(match).toHaveCount(0);
  await next.fill("A?");
  await submit.click();
  await expect(next).toBeFocused();
  await expect(next).toHaveAccessibleDescription(/样本 2 · 参与计算的字节/);
  expect(await next.evaluate(selection)).toBe("?");
  await dialog.screenshot({ path: info.outputPath("crc-bad-byte.png") });
  const over = "41 ".repeat(4096) + "42";
  await next.selectText();
  await page.keyboard.insertText(over);
  await expect(next).toHaveValue(over);
  await submit.click();
  await expect(next).toBeFocused();
  await expect(next).toHaveAccessibleDescription(/4096/);
  await next.fill("01 03 00 00 00 0A");
  const other = second.getByRole("textbox", { name: "校验字节" });
  await other.fill("CD");
  await submit.click();
  await expect(other).toBeFocused();
  await expect(other).toHaveAccessibleDescription(/样本 2 · 校验字节.*长度/);
  await repeatEnterAfterTab(page, other, remove);
  await expect(second).toBeVisible();
  await remove.press("Enter");
  await expect(bytes).toBeFocused();
  await expect(checksum).toHaveValue("37 4B");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await bytes.fill("00");
  await checksum.fill("00");
  await checksum.press("Enter");
  const candidates = dialog.getByRole("table", { name: "CRC 候选" });
  await expect(candidates).toBeVisible();
  expect(await candidates.getByRole("row").count()).toBeGreaterThan(2);
  await expect(dialog.getByRole("status")).toContainText("请添加不同报文");
  await candidates.getByRole("row").nth(2).scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("crc-multiple.png") });
  await bytes.fill("0".repeat(16385));
  await expect(candidates).toHaveCount(0);
  await submit.click();
  await expect(bytes).toHaveAccessibleDescription(/16384/);
  expect(await bytes.evaluate(selection)).toBe("0");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("CRC recognition asks for independent samples and validates the wire byte order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.crc.title"], { exact: true }).click();
  const width = dialog.getByRole("combobox", {
    name: en["workbench.crc.width"],
  });
  await width.press("Enter");
  await expect(
    page.getByRole("option", { name: en["workbench.crc.auto"], exact: true }),
  ).toBeFocused();
  await page.keyboard.type("16");
  await expect(
    page.getByRole("option", { name: "16 bits", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(width).toHaveText("16 bits");
  const first = dialog.getByRole("group", { name: "Sample 1", exact: true });
  const second = dialog.getByRole("group", { name: "Sample 2", exact: true });
  const input = (group: typeof first, key: "bytes" | "checksum") =>
    group.getByRole("textbox", { name: en[`workbench.crc.${key}`] });
  const payload = "31 32 33 34 35 36 37 38 39";
  await input(first, "bytes").fill(payload);
  await input(first, "checksum").fill("37 4B");
  const analyze = dialog.getByRole("button", {
    name: en["workbench.crc.analyze"],
  });
  await analyze.click();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.crc.moreSamples"],
  );
  const modbus = dialog.getByRole("row", { name: /CRC-16\/MODBUS/ });
  await expect(modbus).toContainText("little-endian");
  await expect(modbus).toContainText("0x8005");

  await dialog.getByRole("button", { name: en["workbench.crc.add"] }).click();
  await expect(modbus).toHaveCount(0);
  await input(second, "bytes").fill(payload);
  await input(second, "checksum").fill("374B");
  await analyze.click();
  await expect(dialog.getByText(/Repeated samples 1/)).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.crc.moreSamples"],
  );
  await input(second, "checksum").fill("374A");
  await analyze.click();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.crc.contradictory"],
  );

  await input(second, "bytes").fill("01 03 00 00 00 0A");
  await input(second, "checksum").fill("C5 CD");
  await analyze.click();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.crc.matched"],
  );
  await expect(modbus).toBeVisible();
  await dialog
    .getByRole("combobox", { name: en["workbench.crc.order"] })
    .click();
  await page.getByRole("option", { name: "big-endian", exact: true }).click();
  await analyze.click();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.crc.noMatch"],
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function cancelPacketCandidate(
  page: Page,
  field: Locator,
  action: Locator,
  prior: Locator,
) {
  const original = await field.inputValue();
  await field.focus();
  await field.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("xuan");
    await expect(field).toHaveValue(original + "xuan");
    await expect(prior).toBeVisible();
    await action.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, action, () => compose(""));
  });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(original);
  await expect(prior).toBeVisible();
}

for (const language of ["en", "zh"] as const) {
  test(`Modbus packet editor keeps confirmed bytes and colors JSON (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 420 : 970,
      height: 610,
    });
    const dialog = await openProtocolCatalog(page, language);
    const tool = dialog.locator('[data-protocol-tool="modbus"]');
    await tool.locator("summary").click();
    const frame = tool.getByRole("textbox", {
      name: t["workbench.modbus.frame"],
    });
    const packet = tool.getByRole("textbox", {
      name: t["workbench.modbus.packet"],
    });
    const button = (name: string) =>
      tool.getByRole("button", { name, exact: true });
    const edit = button(t["workbench.modbus.edit"]);
    const load = button(t["workbench.modbus.loadGenerated"]);
    const sample = button(t["workbench.modbus.example"]);
    const preview = tool.locator("pre");
    const layer = tool.locator(".workbench-json-ink");
    const colors = async (node: Locator) => {
      const color = (kind: string) =>
        node
          .locator("[data-token=" + kind + "]")
          .first()
          .evaluate((el) => getComputedStyle(el).color);
      expect(await color("property")).not.toBe(await color("number"));
    };
    await sample.click();
    const hex = await frame.inputValue();
    await button(t["workbench.modbus.verify"]).click();
    const json = await preview.innerText();
    await preview.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("decoded-" + language + ".png"),
    });
    await expect(layer).toHaveCount(0);
    await cancelPacketCandidate(page, frame, edit, preview);
    await colors(preview);
    await edit.click();
    await expect(packet).toBeFocused();
    await expect(packet).toHaveValue(json);
    await expect(layer).toHaveText(json);
    await colors(layer);
    await button(t["workbench.modbus.build"]).click();
    const generated = tool.getByLabel(t["workbench.modbus.generated"]);
    await expect(generated).toHaveText(hex);
    await generated.scrollIntoViewIfNeeded();
    await dialog.screenshot({
      path: info.outputPath("packet-" + language + ".png"),
    });
    await cancelPacketCandidate(page, packet, load, generated);
    await expect(layer).toHaveText(json);
    await withComposition(page, async (compose, commit) => {
      await compose("xuan");
      await expect(layer).toHaveCount(0);
      await expect(
        tool.getByRole("combobox", { name: t["workbench.modbus.mode"] }),
      ).toBeDisabled();
      await sample.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, sample, () => commit(" "));
    });
    await expect(packet).toHaveValue(json + " ");
    await expect(generated).toHaveCount(0);
    await packet.press("Control+z");
    await expect(packet).toHaveValue(json);
    await expect(layer).toHaveText(json);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("Modbus frames verify RTU and construct ASCII and TCP without sending", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.modbus.title"], { exact: true }).click();
  const frame = dialog.getByRole("textbox", {
    name: en["workbench.modbus.frame"],
  });
  const transport = dialog.getByRole("combobox", {
    name: en["workbench.modbus.transport"],
  });
  const verify = dialog.getByRole("button", {
    name: en["workbench.modbus.verify"],
    exact: true,
  });
  await frame.fill("01 03 00 00 00 0A C5 CC");
  await verify.click();
  await expect(dialog.getByRole("alert")).toContainText("frame.crc");
  await expect(frame).toHaveAccessibleDescription(/Checksum mismatch/);
  await expect(frame).toBeFocused();
  await frame.fill("01 03 00 00 00 0A C5 CD");
  await verify.click();
  await expect(dialog.getByRole("status")).toHaveText(
    en["workbench.modbus.verified"],
  );
  await expect(dialog.getByLabel(en["workbench.modbus.packet"])).toContainText(
    '"quantity": 10',
  );
  await dialog
    .getByRole("button", { name: en["workbench.modbus.edit"] })
    .click();
  await transport.click();
  await page.getByRole("option", { name: "ASCII", exact: true }).click();
  const build = dialog.getByRole("button", {
    name: en["workbench.modbus.build"],
  });
  const generated = dialog.getByLabel(en["workbench.modbus.generated"]);
  await build.click();
  await expect(generated).toHaveText(
    "3A 30 31 30 33 30 30 30 30 30 30 30 41 46 32 0D 0A",
  );
  await expect(dialog.getByText(/:01030000000AF2/)).toBeVisible();
  await transport.click();
  await page.getByRole("option", { name: "TCP", exact: true }).click();
  await build.click();
  await expect(dialog.getByRole("alert")).toContainText("packet.transactionId");
  const packet = dialog.getByRole("textbox", {
    name: en["workbench.modbus.packet"],
  });
  await packet.fill(
    JSON.stringify({
      unitId: 1,
      transactionId: 1,
      pdu: { functionCode: 3, address: 0, quantity: 10 },
    }),
  );
  const original = await packet.inputValue();
  const oversized = original.padEnd(24576) + "!";
  await packet.selectText();
  await page.keyboard.insertText(oversized);
  await build.click();
  await expect(packet).toBeFocused();
  await expect(packet).toHaveAccessibleDescription(/24576/);
  expect((await packet.inputValue()).length).toBe(oversized.length);
  await expect(generated).toHaveCount(0);
  await packet.fill(original);
  await build.click();
  await expect(generated).toHaveText("00 01 00 00 00 06 01 03 00 00 00 0A");
  const loadHex = dialog.getByRole("button", {
    name: en["workbench.modbus.loadGenerated"],
  });
  const replacement = page.getByRole("dialog", {
    name: en["workbench.modbus.loadGenerated"],
  });
  const confirm = { name: en["workbench.tools.confirmReplacement"] };
  await loadHex.click();
  await expect(replacement).toContainText(en["workbench.modbus.frame"]);
  await page.keyboard.press("Escape");
  await expect(loadHex).toBeFocused();
  await expect(generated).toHaveText("00 01 00 00 00 06 01 03 00 00 00 0A");
  await loadHex.click();
  await replacement.getByRole("button", confirm).focus();
  await page.keyboard.down("Enter");
  try {
    await expect(frame).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  const loadedHex = "00 01 00 00 00 06 01 03 00 00 00 0A";
  await expect(frame).toHaveValue(loadedHex, { timeout: 1800 });
  await frame.press("Control+End");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(frame).toHaveValue(loadedHex + "\n\n");
  await frame.fill(loadedHex);
  await verify.click();
  await expect(dialog.getByLabel(en["workbench.modbus.packet"])).toContainText(
    '"transactionId": 1',
  );
  const edit = dialog.getByRole("button", {
    name: en["workbench.modbus.edit"],
  });
  const loadPacket = page.getByRole("dialog", {
    name: en["workbench.modbus.edit"],
  });
  await edit.click();
  await expect(loadPacket).toContainText(en["workbench.modbus.packet"]);
  await loadPacket.getByRole("button", confirm).click();
  await expect(packet).toBeFocused();
  await expect(packet).toHaveValue(/"transactionId": 1/);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the packet editor opens an authorized definition file and discards late reads", async ({
  page,
}) => {
  const yaml = [
    'version: "1"',
    "byteLength: 1",
    "fields:",
    "  - id: value",
    "    kind: bytes",
    "    byteOffset: 0",
    "    width: 2",
  ].join("\n");
  function source(id: string, name: string, bytes: Buffer) {
    const reference = {
      hostId: "workbench-gui-host",
      kind: "file" as const,
      id,
      revision: "1",
    };
    const length = String(bytes.length);
    const fingerprint = createHash("sha256").update(bytes).digest("hex");
    return {
      selected: { reference, name, length, mime: "application/octet-stream" },
      metadata: {
        fileRef: reference,
        purpose: "read_file" as const,
        length,
        fingerprint,
      },
      page: {
        fileRef: reference,
        offset: "0",
        nextOffset: length,
        totalBytes: length,
        bytesBase64: bytes.toString("base64"),
        fingerprint,
        atEnd: true,
      },
    };
  }
  const first = source(
    "definition-yaml",
    "example.YML",
    Buffer.from("\uFEFF" + yaml.replace(/\n/g, "\r\n")),
  );
  const corrupt = source(
    "definition-changed",
    "changed.yaml",
    Buffer.from(yaml),
  );
  corrupt.page.bytesBase64 = Buffer.from(
    yaml.replace("width: 2", "width: 1"),
  ).toString("base64");
  await seedWorkbenchFixture(page, {
    language: "en",
    definitionFiles: [
      first,
      { selected: { ...first.selected, length: "49156" } },
      corrupt,
      {
        ...source("definition-late", "late.yaml", Buffer.from(yaml)),
        holdRead: true,
      },
      source(
        "definition-review",
        "review.yaml",
        Buffer.from(yaml.replace("width: 2", "width: 1")),
      ),
      source(
        "definition-confirm",
        "final.yaml",
        Buffer.from(yaml.replace("width: 2", "width: 1")),
      ),
    ],
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  const open = dialog.getByRole("button", {
    name: en["workbench.fields.openFile"],
    exact: true,
  });
  const definition = dialog.getByRole("textbox", {
    name: en["workbench.fields.definition"],
  });
  await open.click();
  await expect(dialog.getByRole("status")).toContainText("example.YML");
  await expect(definition).toHaveValue(yaml);
  await expect(
    dialog.getByRole("combobox", { name: en["workbench.fields.format"] }),
  ).toHaveText("YAML");
  await expect(dialog.getByRole("alert")).toContainText(
    "fields[0].width at line 7, column 5",
  );

  const fixed = yaml.replace("width: 2", "width: 1");
  await definition.fill(fixed);
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  await dialog.getByRole("textbox", { name: "value", exact: true }).fill("5A");
  await dialog
    .getByRole("button", { name: en["workbench.fields.generate"] })
    .click();
  const generated = dialog.getByLabel(en["workbench.fields.generated"], {
    exact: true,
  });
  await expect(generated).toHaveText("5A");
  await open.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["workbench.fields.fileSize"],
  );
  await expect(generated).toHaveText("5A");
  await open.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["workbench.fields.fileChanged"],
  );
  await expect(definition).toHaveValue(fixed);

  await open.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (query) => query === "file.read",
          ).length,
      ),
    )
    .toBe(3);
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();
  const localDraft = fixed + "\n# Continue editing";
  await definition.fill(localDraft);
  await page.evaluate(() => window.workbenchFixture.releaseDefinitionRead());
  await expect(open).toBeEnabled();
  await expect(definition).toHaveValue(localDraft);
  await open.click();
  const confirmation = page.getByRole("dialog", {
    name: en["workbench.fields.replaceTitle"],
  });
  await expect(confirmation).toContainText("review.yaml");
  await confirmation.getByRole("button", { name: en["common.cancel"] }).click();
  await expect(open).toBeFocused();
  await expect(definition).toHaveValue(localDraft);
  await open.click();
  await expect(confirmation).toContainText("final.yaml");
  await confirmation
    .getByRole("button", { name: en["workbench.fields.replace"], exact: true })
    .click();
  await expect(definition).toBeFocused();
  await expect(definition).toHaveValue(fixed);
  await expect(dialog.getByRole("status")).toContainText("final.yaml");
  await open.click();
  await expect(open).toBeEnabled();
  await expect(definition).toHaveValue(fixed);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.filePickerCalls.map((call) => call.role),
    ),
  ).toEqual(Array(7).fill("protocolDefinitionSource"));
});

test("Modbus examples protect both comparison inputs and the response alone offline", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"] })
    .click();
  await page
    .getByRole("menuitem", { name: zhCN["workbench.tools.framing"] })
    .click();
  const panel = page.getByRole("dialog", {
    name: zhCN["workbench.tools.framing"],
  });
  await panel
    .getByText(zhCN["workbench.modbus.title"], { exact: true })
    .click();
  const mode = panel.getByRole("combobox", {
    name: zhCN["workbench.modbus.mode"],
  });
  await mode.click();
  await page
    .getByRole("option", { name: zhCN["workbench.modbus.compare"] })
    .click();
  const request = panel.getByRole("textbox", {
    name: zhCN["workbench.modbus.requestFrame"],
  });
  const response = panel.getByRole("textbox", {
    name: zhCN["workbench.modbus.responseFrame"],
  });
  const example = panel.getByRole("button", {
    name: zhCN["workbench.modbus.example"],
  });
  const first = "01 03 00 00 00 0A C5 CD",
    second = "01 83 02";
  await request.fill(first);
  await response.fill(second);
  await example.click();
  const review = page.getByRole("dialog", {
    name: zhCN["workbench.modbus.example"],
  });
  const cancel = review.getByRole("button", { name: zhCN["common.cancel"] });
  const confirm = review.getByRole("button", {
    name: zhCN["workbench.tools.confirmReplacement"],
  });
  await expect(cancel).toBeFocused();
  await expect(review).toContainText(zhCN["workbench.modbus.requestFrame"]);
  await expect(review).toContainText(zhCN["workbench.modbus.responseFrame"]);
  await auditAccessibility(page, info, "modbus-example-replace");
  await page.screenshot({ path: info.outputPath("draft-replace.png") });
  await page.keyboard.press("Escape");
  await expect(request).toHaveValue(first);
  await expect(response).toHaveValue(second);
  await expect(example).toBeFocused();
  await repeatEnterAfterTab(page, example, confirm);
  await expect(confirm).toBeFocused();
  await cancel.click();
  await expect(example).toBeFocused();
  await expect(request).toHaveValue(first);
  await expect(response).toHaveValue(second);
  await request.clear();
  await example.click();
  await expect(cancel).toBeFocused();
  await expect(review).not.toContainText(zhCN["workbench.modbus.requestFrame"]);
  await expect(review).toContainText(zhCN["workbench.modbus.responseFrame"]);
  await confirm.click();
  await expect(example).toBeFocused();
  await expect(request).toHaveValue("01 03 00 00 00 02 C4 0B");
  await expect(response).toHaveValue("01 03 04 12 34 56 78 81 07");
  await panel
    .getByRole("button", { name: zhCN["workbench.modbus.compare"] })
    .click();
  const match = panel.getByText(zhCN["workbench.modbus.result.matched"], {
    exact: true,
  });
  await expect(match).toBeVisible();
  await cancelPacketCandidate(page, request, example, match);
  await cancelPacketCandidate(
    page,
    response,
    panel.getByRole("button", { name: zhCN["workbench.modbus.compare"] }),
    match,
  );
  await example.click();
  await expect(review).toHaveCount(0);
  await expect(match).toBeVisible();
  await expect
    .poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await panel.screenshot({ path: info.outputPath("draft-filled.png") });
  expect(await modbusCalls(page, "transaction")).toEqual([]);
  expect(await modbusCalls(page, "slave.serve")).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("Modbus compares offline samples and keeps both drafts across operations", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1100, height: 670 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.modbus.title"], { exact: true }).click();
  const mode = dialog.getByRole("combobox", {
    name: en["workbench.modbus.mode"],
  });
  const selectMode = async (name: string) => {
    await mode.click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await selectMode(en["workbench.modbus.compare"]);
  await dialog
    .getByRole("combobox", { name: en["workbench.modbus.transport"] })
    .click();
  await page.getByRole("option", { name: "TCP", exact: true }).click();
  const request = dialog.getByRole("textbox", {
    name: en["workbench.modbus.requestFrame"],
  });
  const response = dialog.getByRole("textbox", {
    name: en["workbench.modbus.responseFrame"],
  });
  const compare = dialog.getByRole("button", {
    name: en["workbench.modbus.compare"],
  });
  await dialog
    .getByRole("button", { name: en["workbench.modbus.example"] })
    .click();
  const sampleRequest = await request.inputValue();
  const sampleResponse = await response.inputValue();
  await compare.click();
  await expect(
    dialog.getByText(en["workbench.modbus.result.matched"], { exact: true }),
  ).toBeVisible();
  await selectMode(en["workbench.modbus.decode"]);
  await selectMode(en["workbench.modbus.compare"]);
  await expect(request).toHaveValue(sampleRequest);
  await expect(response).toHaveValue(sampleResponse);
  await response.scrollIntoViewIfNeeded();
  const y = async (box: typeof response) =>
    box.evaluate((node) => node.getBoundingClientRect().top);
  expect(await y(request)).toBeCloseTo(await y(response), 0);
  await dialog.screenshot({ path: info.outputPath("compare-wide.png") });
  for (const field of [response, request]) {
    const sample = await field.inputValue();
    const over = sample.padEnd(1539) + "G";
    await field.selectText();
    await page.keyboard.insertText(over);
    await compare.click();
    expect((await field.inputValue()).length).toBe(over.length);
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(/1539/);
    await expect(
      dialog.getByText(en["workbench.modbus.result.matched"], { exact: true }),
    ).toHaveCount(0);
    await field.fill(sample);
  }
  await page.setViewportSize({ width: 420, height: 500 });
  await response.fill("00 0X");
  await compare.click();
  await expect(response).toBeFocused();
  expect(await y(request)).toBeLessThan(await y(response));
  await expect(response).toHaveAccessibleDescription(
    /Response HEX.*complete HEX/,
  );
  expect(
    await response.evaluate((node) =>
      node instanceof HTMLTextAreaElement
        ? node.value.slice(node.selectionStart, node.selectionEnd)
        : "",
    ),
  ).toBe("X");
  await dialog.screenshot({ path: info.outputPath("compare-narrow.png") });
  await response.fill("00 01 00 00 00 03 FF 83 02");
  await compare.click();
  await expect(
    dialog.getByText(en["workbench.modbus.mismatch.unit-id"], { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("combobox", { name: en["workbench.modbus.routing"] })
    .click();
  await page
    .getByRole("option", { name: en["workbench.modbus.direct"] })
    .click();
  await compare.click();
  await expect(
    dialog.getByText("The device returned Modbus exception 2.", {
      exact: true,
    }),
  ).toBeVisible();

  await response.fill("00 01");
  await compare.click();
  await expect(response).toHaveAttribute("aria-invalid", "true");
  await expect(response).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText(
    "response.frame.length",
  );
  await response.clear();
  await compare.click();
  await expect(
    dialog.getByText(en["workbench.modbus.result.missing-response"], {
      exact: true,
    }),
  ).toBeVisible();
});

test("Modbus slave keeps confirmed cells and range while choosing a number", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 550 });
  await seedWorkbenchFixture(page, { language: "en", theme: "dark" });
  await page.goto("./#/modbus/slave");
  const create = page.getByRole("button", {
    name: en["workbench.modbusServer.create"],
    exact: true,
  });
  await create.click();
  const dialog = page.getByRole("dialog");
  const start = dialog.getByRole("spinbutton", {
    name: en["workbench.registers.address"],
    exact: true,
  });
  const count = dialog.getByRole("spinbutton", {
    name: en["workbench.registers.count"],
    exact: true,
  });
  const submit = dialog.getByRole("button", {
    name: en["workbench.modbusServer.create"],
  });
  const tables = page.locator(".modbus-banks");
  const unit = dialog.getByRole("spinbutton", {
    name: en["workbench.registers.unit"],
    exact: true,
  });
  await unit.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("2");
    await expect(unit).toHaveValue("12");
    await expect(dialog.getByRole("status")).toHaveText(
      en["workbench.finishComposition"],
    );
    await confirmWhilePressed(page, submit, () => commit("5"));
  });
  await expect(unit).toHaveValue("15");
  await start.fill("600");
  await count.fill("2");
  await start.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("1");
    await expect(start).toHaveValue("6001");
    await expect(dialog.getByRole("combobox")).toBeDisabled();
    await confirmWhilePressed(page, submit, () => commit("2"));
  });
  await expect(start).toHaveValue("6002");
  await expect(start).toBeFocused();
  await submit.click();
  const cells = tables.locator(".modbus-value");
  await expect(cells).toHaveCount(2);
  await expect(tables.getByRole("rowheader")).toHaveText(["6002", "6003"]);
  await expect(page.locator(".modbus-range")).toContainText(
    en["workbench.registers.unit"] + " 15",
  );
  await cells.first().press("Enter");
  const input = dialog.getByRole("spinbutton");
  const apply = dialog.getByRole("button", {
    name: en["workbench.modbusServer.apply"],
  });
  await input.fill("42");
  await input.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("8");
    await expect(input).toHaveValue("428");
    await expect(apply).toBeDisabled();
    await dialog.screenshot({
      path: info.outputPath("slave-cell-composing.png"),
    });
    await confirmWhilePressed(page, apply, () => commit("1"));
  });
  await expect(input).toBeFocused();
  await expect(cells.first()).toHaveText("0");
  await apply.click();
  await expect(cells.first()).toHaveText("421");
  await cells.first().press("Enter");
  await input.fill("23");
  await input.press("End");
  await withComposition(page, async (compose) => {
    await compose("9");
    await expect(input).toHaveValue("239");
    await dialog
      .getByRole("button", { name: en["common.cancel"], exact: true })
      .click();
  });
  await expect(cells.first()).toBeFocused();
  await cells.first().press("Enter");
  await expect(input).toHaveValue("421");
  await expect(apply).toBeEnabled();
  await page.keyboard.press("Escape");
  const rebuild = page.getByRole("button", {
    name: en["workbench.modbusServer.rebuild"],
  });
  await rebuild.click();
  const replace = dialog.getByRole("button", {
    name: en["workbench.modbusServer.replace"],
    exact: true,
  });
  await count.press("End");
  await withComposition(page, async (compose) => {
    await compose("1");
    await expect(count).toHaveValue("21");
    await dialog.screenshot({
      path: info.outputPath("slave-range-composing.png"),
    });
    await confirmWhilePressed(page, replace, () => compose(""));
  });
  await expect(count).toHaveValue("2");
  await page.keyboard.press("Escape");
  await expect(rebuild).toBeFocused();
  await expect(cells).toHaveCount(2);
  await expect(cells.first()).toHaveText("421");
  await rebuild.click();
  await count.fill("3");
  await replace.click();
  await expect(cells).toHaveText(["0", "0", "0"]);
  await expect(tables.getByRole("rowheader")).toHaveText([
    "6002",
    "6003",
    "6004",
  ]);
  expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("Modbus simulator retains a successful write across requests and resets to its initial model", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  await page
    .getByRole("dialog", { name: en["workbench.tools.framing"] })
    .getByRole("button", { name: en["nav.modbusSlave"], exact: true })
    .click();
  const slavePage = page
    .locator('[data-tool-page="slave"]')
    .or(page.locator(".modbus-popup"));
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.options"],
      exact: true,
    })
    .click();
  await slavePage
    .getByRole("combobox", { name: en["workbench.modbus.transport"] })
    .click();
  await page.getByRole("option", { name: "TCP", exact: true }).click();
  await page.keyboard.press("Escape");
  await slavePage
    .getByRole("button", { name: en["workbench.modbusServer.example"] })
    .click();
  await slavePage
    .getByRole("button", { name: en["workbench.modbusServer.local"] })
    .click();
  const request = slavePage.getByRole("textbox", {
    name: en["workbench.modbus.requestFrame"],
  });
  const response = slavePage.getByLabel(en["workbench.modbus.responseFrame"]);
  const simulate = slavePage.getByRole("button", {
    name: en["workbench.modbusServer.run"],
  });
  const model = slavePage.getByRole("textbox", {
    name: en["workbench.modbusServer.model"],
  });
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.advanced"],
      exact: true,
    })
    .click();
  const originalModel = await model.inputValue();
  await model.fill(originalModel.padEnd(65536) + "G");
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    })
    .click();
  await simulate.click();
  await expect(model).toBeFocused();
  await expect(model).toHaveAccessibleDescription(/65536/);
  await model.fill(originalModel);
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    })
    .click();
  await rejectOverlongModbusInput(request, simulate, 1539);
  const originalRequest = await request.inputValue();
  await request.fill("0G");
  await simulate.click();
  await expect(request).toBeFocused();
  await expect(request).toHaveAttribute("aria-invalid", "true");
  expect(
    await request.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toContain("G");
  await request.fill(originalRequest);
  await request.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("fa");
    await confirmWhilePressed(page, simulate, async () => {
      await expect(request).toBeFocused();
      await compose("");
    });
  });
  await expect(response).toHaveCount(0);
  await expect(request).toHaveValue(originalRequest);
  await simulate.click();
  await expect(response).toHaveText("00 01 00 00 00 06 01 06 00 01 01 02");
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.advanced"],
      exact: true,
    })
    .click();
  await slavePage
    .getByText(en["workbench.modbusServer.current"], { exact: true })
    .click();
  await expect(slavePage.locator("pre")).toContainText("258");

  await model.focus();
  await model.press("Control+Home");
  await withComposition(page, async (compose) => {
    await compose("quxiao");
    await expect(slavePage.locator("pre")).toContainText("258");
    const local = page.getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    });
    await local.click();
    await expect(model).toBeFocused();
    await expect(request).toBeHidden();
    await compose("");
  });
  await expect(model).toHaveValue(originalModel);
  await expect(slavePage.locator("pre")).toContainText("258");

  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    })
    .click();
  const read = "00 02 00 00 00 06 01 03 00 01 00 01";
  await request.fill(read);
  await simulate.click();
  await expect(response).toHaveText("00 02 00 00 00 05 01 03 02 01 02");
  await request.fill("00 03 00 00 00 06 01 03 00 05 00 01");
  await simulate.click();
  await expect(response).toHaveText("00 03 00 00 00 03 01 83 02");
  await expect(
    slavePage.getByText("The simulated server returned exception 2."),
  ).toBeVisible();

  const sample = slavePage.getByRole("button", {
    name: en["workbench.modbusServer.example"],
  });
  const review = page.getByRole("dialog", {
    name: en["workbench.modbusServer.example"],
  });
  await page.keyboard.press("Escape");
  await sample.click();
  await expect(review).toContainText(en["workbench.modbusServer.current"]);
  await expect(review).toContainText(en["workbench.modbus.requestFrame"]);
  await review.getByRole("button", { name: en["common.cancel"] }).click();
  await expect(sample).toBeFocused();
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    })
    .click();
  await expect(request).toHaveValue("00 03 00 00 00 06 01 03 00 05 00 01");
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.advanced"],
      exact: true,
    })
    .click();
  await slavePage
    .getByText(en["workbench.modbusServer.current"], { exact: true })
    .click();
  await expect(slavePage.locator("pre")).toContainText("258");
  await page.keyboard.press("Escape");
  const reset = slavePage.getByRole("button", {
    name: en["workbench.modbusServer.reset"],
  });
  await reset.click();
  await page.keyboard.press("Escape");
  await expect(reset).toBeFocused();
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.advanced"],
      exact: true,
    })
    .click();
  await slavePage
    .getByText(en["workbench.modbusServer.current"], { exact: true })
    .click();
  await expect(slavePage.locator("pre")).toContainText("258");
  await page.keyboard.press("Escape");
  await reset.click();
  await page
    .getByRole("dialog", { name: en["workbench.modbusServer.reset"] })
    .getByRole("button", { name: en["workbench.tools.confirmReplacement"] })
    .click();
  await expect(
    slavePage.getByRole("button", {
      name: en["workbench.modbusServer.rebuild"],
    }),
  ).toBeFocused();
  await expect(model).toBeHidden();
  await page
    .getByRole("button", {
      name: en["workbench.modbusServer.local"],
      exact: true,
    })
    .click();
  expect(await modbusCalls(page, "slave.serve")).toHaveLength(0);
  await request.fill(read);
  await simulate.click();
  await expect(response).toHaveText("00 02 00 00 00 05 01 03 02 00 00");
});

test("SLIP and DLE escape binary samples offline and locate bad escapes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 548 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.escape.title"], { exact: true }).click();
  const input = dialog.getByRole("textbox", {
    name: en["workbench.escape.input"],
  });
  const output = dialog.getByRole("textbox", {
    name: en["workbench.escape.output"],
  });
  const decode = dialog.getByRole("button", {
    name: en["workbench.escape.decode"],
  });
  await input.fill("00 C0 DB FF");
  await dialog
    .getByRole("button", { name: en["workbench.escape.encode"] })
    .click();
  await expect(output).toHaveValue("C0 00 DB DC DB DD FF C0");
  await expect(output).not.toBeEditable();
  await input.fill(await output.inputValue());
  await decode.click();
  await expect(output).toHaveValue("00 C0 DB FF");

  await input.fill("C0 01 C0\nDBDC 02 C0");
  await decode.click();
  await expect(output).toHaveValue("01");
  await dialog
    .getByRole("combobox", { name: en["workbench.escape.frame"] })
    .click();
  await page
    .getByRole("option", { name: "#2 · Bytes [3, 7)", exact: true })
    .click();
  await expect(output).toHaveValue("C0 02");
  await input.focus();
  await input.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("DB");
    await expect(output).toHaveValue("C0 02");
    await expect(
      dialog.getByRole("combobox", { name: en["workbench.escape.protocol"] }),
    ).toBeDisabled();
    await decode.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, decode, () => compose(""));
  });
  await expect(input).toBeFocused();
  await expect(output).toHaveValue("C0 02");
  await holdEnter(
    page,
    dialog.getByRole("button", { name: en["workbench.escape.locate"] }),
  );
  await dialog.screenshot({ path: info.outputPath("slip-locate.png") });
  await expect(input).toHaveValue("C0 01 C0\nDBDC 02 C0");
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("DBDC 02 C0");
  await input.fill("C0 DB 00 C0");
  await decode.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(output).toHaveCount(0);
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd),
    ),
  ).toBe("00");

  await dialog
    .getByRole("combobox", { name: en["workbench.escape.protocol"] })
    .click();
  await page.getByRole("option", { name: "DLE STX/ETX", exact: true }).click();
  await input.fill("10 02 41 10 10 10 03");
  await decode.click();
  await expect(output).toHaveValue("41 10");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await input.fill("10 02 41 10 10 10 00");
  await holdEnter(page, decode);
  await expect(input).toHaveValue("10 02 41 10 10 10 00");
  await expect(input).toHaveAccessibleDescription(/6/);
  await input.fill("10 02 41 10");
  await decode.click();
  await expect(input).toHaveAccessibleDescription(/4/);
  await expect(output).toHaveCount(0);
  await input.fill("10 02 " + "10 10 ".repeat(4096) + "10 03");
  await decode.click();
  await expect(output).toHaveValue("10 ".repeat(4095) + "10");
  await input.fill("0".repeat(65537));
  await decode.click();
  await expect(input).toHaveAccessibleDescription(/65536/);
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((field: HTMLTextAreaElement) => [
      field.selectionStart,
      field.selectionEnd,
    ]),
  ).toEqual([65536, 65537]);
  await expect(output).toHaveCount(0);
  await auditAccessibility(page, info, "slip");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function openProtocolCatalog(page: Page, language: "zh" | "en" = "en") {
  const t = language === "zh" ? zhCN : en;
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: t["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: t["workbench.tools.framing"],
  });
  await dialog.getByText(t["workbench.catalog.title"], { exact: true }).click();
  return dialog;
}

for (const language of ["zh", "en"] as const) {
  test(`short protocol catalog returns to the same filter and draft (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: 360, height: 430 });
    const dialog = await openProtocolCatalog(page, language);
    const search = dialog.getByRole("searchbox", {
      name: t["workbench.catalog.search"],
    });
    const need = dialog.getByRole("combobox", {
      name: t["workbench.catalog.need"],
      exact: true,
    });
    const reset = dialog.getByRole("button", {
      name: t["workbench.catalog.reset"],
    });
    const open = dialog.getByRole("button", {
      name: t["workbench.catalog.open"],
      exact: true,
    });
    const input = dialog.getByRole("textbox", {
      name: t["workbench.escape.input"],
    });
    await search.fill("RFC 1055");
    await need.click();
    await page
      .getByRole("option", { name: t["workbench.catalog.need.offline"] })
      .click();
    await search.focus();
    await dialog.screenshot({
      path: info.outputPath("catalog-short-" + language + ".png"),
    });
    const center = (el: Locator) =>
      el.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return r.top + r.height / 2;
      });
    expect(
      Math.abs((await center(need)) - (await center(reset))),
    ).toBeLessThanOrEqual(1);
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.press("Enter");
    const target = dialog.locator('[data-protocol-tool="escape"]');
    await expect(target.locator("summary")).toBeFocused();
    await expect(input).toBeInViewport({ ratio: 1 });
    await input.fill("C0 42 C0");
    const back = target.getByRole("button", {
      name: t["workbench.catalog.return"],
      exact: true,
    });
    await expect(back).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({
      path: info.outputPath("tool-short-" + language + ".png"),
    });
    await auditAccessibility(page, info, "catalog-return");
    await target.locator("summary").focus();
    // 目标工具首次加载与复用时，返回按钮都应能从标题用 Tab 到达。
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      if (await back.evaluate((el) => el === el.ownerDocument.activeElement))
        break;
    }
    await expect(back).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("RFC 1055");
    await expect(need).toHaveText(t["workbench.catalog.need.offline"]);
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.click();
    await expect(input).toHaveValue("C0 42 C0");
    await expect(back).toBeInViewport({ ratio: 1 });
    await back.click();
    await expect(back).toHaveCount(0);
    await reset.click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(need).toHaveText(t["workbench.catalog.need.all"]);
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`protocol catalog collapses without losing filters or repeating the jump (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 420 : 1040,
      height: 740,
    });
    const dialog = await openProtocolCatalog(page, language);
    const title = dialog
      .locator("summary")
      .filter({ hasText: t["workbench.catalog.title"] });
    const search = dialog.getByRole("searchbox", {
      name: t["workbench.catalog.search"],
    });
    const open = dialog.getByRole("button", {
      name: t["workbench.catalog.open"],
      exact: true,
    });
    await search.fill("RFC 1055");
    await expect(open).toBeEnabled();
    await title.click();
    await expect(search).toBeHidden();
    const closed = await title.evaluate(
      (el) => el.parentElement!.getBoundingClientRect().height,
    );
    const header = await title.evaluate(
      (el) => el.getBoundingClientRect().height,
    );
    await page.screenshot({ path: info.outputPath("tools-start.png") });
    const escape = dialog.locator('[data-protocol-tool="escape"]');
    const summary = escape.locator(":scope > summary");
    await summary.focus();
    await page.screenshot({ path: info.outputPath("tools-list.png") });
    expect(closed - header).toBeLessThanOrEqual(2);
    expect(header).toBeLessThanOrEqual(36);
    await title.press("Enter");
    await expect(search).toBeVisible();
    await expect(search).toHaveValue("RFC 1055");
    await search.press("End");
    await withComposition(page, async (compose) => {
      await compose("x");
      await open.hover();
      await confirmWhilePressed(page, open, () => compose(""));
      await expect(search).toBeFocused();
      await expect(escape).not.toHaveAttribute("open");
    });
    await holdEnter(page, open);
    await expect(summary).toBeFocused();
    await expect(escape).toHaveAttribute("open");
    const input = dialog.getByRole("textbox", {
      name: t["workbench.escape.input"],
    });
    await expect(input).toBeInViewport({ ratio: 0.98 });
    await expect(
      dialog.getByRole("button", { name: t["workbench.escape.encode"] }),
    ).toBeInViewport({ ratio: 0.98 });
    await page.screenshot({ path: info.outputPath("tools-located.png") });
    await input.fill("DE AD BE EF");
    await summary.press("Space");
    await expect(input).toBeHidden();
    await expect(escape.locator(".workbench-catalog-return")).toHaveCount(0);
    await open.click();
    await expect(summary).toBeFocused();
    await expect(input).toHaveValue("DE AD BE EF");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
  test(`protocol template catalog keeps the chosen tool through composition (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 420 : 790,
      height: 780,
    });
    const dialog = await openProtocolCatalog(page, language);
    const search = dialog.getByRole("searchbox", {
      name: t["workbench.catalog.search"],
    });
    const template = dialog.getByRole("combobox", {
      name: language === "zh" ? /^模板（/ : /^Templates \(/,
    });
    const preview = dialog.getByRole("textbox", {
      name: t["workbench.catalog.preview"],
    });
    const open = dialog.getByRole("button", {
      name: t["workbench.catalog.open"],
      exact: true,
    });
    const unavailable = dialog.getByText(
      t["workbench.catalog.missing.session"],
      { exact: true },
    );
    await template.click();
    await page.getByRole("option", { name: /Modbus FC03 \/ FC04/ }).click();
    await expect(open).toBeDisabled();
    await expect(unavailable).toBeVisible();
    const width = page.viewportSize()!.width;
    await page.setViewportSize({ width: 340, height: 780 });
    await page.screenshot({
      path: info.outputPath(`catalog-selected-${language}.png`),
      animations: "disabled",
    });
    const value = template.locator('[data-slot="select-value"]');
    await expect(value).toContainText(t["workbench.catalog.need.master"]);
    for (const area of [value, dialog]) {
      expect(
        await area.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
    expect(
      await value.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1);
    await expect(open).toBeInViewport({ ratio: 0.98 });
    await expect(unavailable).toBeInViewport({ ratio: 0.98 });
    await page.setViewportSize({ width, height: 780 });
    await search.click();
    await withComposition(page, async (compose, commit) => {
      await compose("RFC 1055");
      await expect(search).toHaveValue("RFC 1055");
      await page.screenshot({
        path: info.outputPath(`catalog-candidate-${language}.png`),
        animations: "disabled",
      });
      await expect(template).toContainText("Modbus FC03 / FC04");
      await expect(preview).toHaveValue("01 03 00 00 00 02 C4 0B");
      await expect(unavailable).toBeVisible();
      await expect(open).toBeDisabled();
      await compose("");
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect(template).toContainText("Modbus FC03 / FC04");
      await compose("RFC 1055");
      await commit("RFC 1055");
    });
    await expect(template).toContainText("SLIP");
    await expect(preview).toHaveValue("C0 00 DB DC DB DD FF C0");
    await expect(open).toBeEnabled();
    await page.screenshot({
      path: info.outputPath(`catalog-committed-${language}.png`),
      animations: "disabled",
    });
    await open.press("Enter");
    await expect(
      dialog
        .locator("summary")
        .filter({ hasText: t["workbench.escape.title"] }),
    ).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("protocol template catalog previews offline frames and preserves a draft on reopen", async ({
  page,
}) => {
  const dialog = await openProtocolCatalog(page);
  const open = dialog.getByRole("button", {
    name: en["workbench.catalog.open"],
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: en["workbench.catalog.role"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.catalog.role.client"],
      exact: true,
    })
    .click();
  await expect(open).toBeDisabled();
  await expect(
    dialog.getByText(en["workbench.catalog.missing.session"]),
  ).toBeVisible();
  await dialog
    .getByRole("searchbox", { name: en["workbench.catalog.search"] })
    .fill("RFC 1055");
  await expect(dialog.getByText(en["workbench.catalog.empty"])).toBeVisible();
  await expect(open).toHaveCount(0);
  await dialog
    .getByRole("button", { name: en["workbench.catalog.reset"] })
    .click();
  await dialog
    .getByRole("searchbox", { name: en["workbench.catalog.search"] })
    .fill("RFC 1055");
  const preview = dialog.getByRole("textbox", {
    name: en["workbench.catalog.preview"],
  });
  await expect(preview).toHaveValue("C0 00 DB DC DB DD FF C0");
  await expect(preview).not.toBeEditable();
  const summary = dialog
    .locator("summary")
    .filter({ hasText: en["workbench.escape.title"] });
  await open.click();
  await expect(summary).toBeFocused();
  const input = dialog.getByRole("textbox", {
    name: en["workbench.escape.input"],
  });
  await expect(input).toBeVisible();
  await input.fill("AA");
  await open.click();
  await expect(summary).toBeFocused();
  await expect(input).toHaveValue("AA");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function cancelSampleReplacement(
  page: Page,
  label: string,
  ...fields: string[]
) {
  const button = page.getByRole("button", { name: label, exact: true });
  await button.click();
  const review = page.getByRole("dialog", { name: label, exact: true });
  await expect(
    review.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  for (const field of fields) await expect(review).toContainText(field);
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
}

async function checkSampleTable(table: Locator) {
  const metrics = await table.evaluate((node) => {
    const wrap = node.parentElement!;
    const head = node.querySelector("thead")!;
    return {
      overflow: wrap.scrollWidth - wrap.clientWidth,
      top: head.getBoundingClientRect().top - wrap.getBoundingClientRect().top,
      cells: [...node.querySelectorAll("td,th,button")].filter(
        (cell) => cell.scrollWidth > cell.clientWidth + 1,
      ).length,
    };
  });
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.top).toBeGreaterThanOrEqual(-1);
  expect(metrics.cells).toBe(0);
}

for (const [tool, frame, selected] of [
  ["dmx", "00 01\n80 FF", "FF"],
  ["sbus", "0F " + "FF ".repeat(22) + "0D 00", "0D"],
  ["midi", "F8 E0 00 40", "E0 00 40"],
] as const) {
  test(`HEX sample composition keeps byte locations (${tool})`, async ({
    page,
  }, info) => {
    const language = tool === "midi" ? "en" : "zh";
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 420, height: 548 });
    const dialog = await openProtocolCatalog(page, language);
    const section = dialog.locator(`[data-protocol-tool="${tool}"]`);
    await section.locator("summary").click();
    const kind = tool === "midi" ? "midi" : "channels";
    const input = section.getByRole("textbox", {
      name: t[`workbench.${kind}.input`],
    });
    const parse = section.getByRole("button", {
      name: t[`workbench.${kind}.parse`],
    });
    const label = t[`workbench.${kind}.example`];
    const example = section.getByRole("button", { name: label });
    const table = section.getByRole("table");
    const locate = table.locator("tbody tr").last().getByRole("button");
    await input.fill(frame);
    await parse.click();
    await expect(locate).toBeVisible();
    const left = (control: Locator) =>
      control.evaluate((el) => el.getBoundingClientRect().left);
    expect(
      Math.abs((await left(input)) - (await left(parse))),
    ).toBeLessThanOrEqual(1);
    for (const target of [parse, locate]) {
      await input.focus();
      await input.press("Control+Home");
      await withComposition(page, async (compose) => {
        await compose("xuan");
        await expect(input).toHaveValue("xuan" + frame);
        await expect(table).toBeVisible();
        await expect(example).toBeDisabled();
        await target.scrollIntoViewIfNeeded();
        await confirmWhilePressed(page, target, () => compose(""));
      });
      await expect(input).toBeFocused();
      await expect(input).toHaveValue(frame);
      await expect(table).toBeVisible();
      expect(
        await input.evaluate((el: HTMLTextAreaElement) => el.selectionEnd),
      ).toBe(0);
    }
    await locate.click();
    expect(
      await input.evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    ).toBe(selected);
    await input.press("Control+End");
    await withComposition(page, async (compose, commit) => {
      await compose("FF");
      await example.scrollIntoViewIfNeeded();
      await dialog.screenshot({ path: info.outputPath(tool + "-preedit.png") });
      await confirmWhilePressed(page, example, () => commit(" 7F"));
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(frame + " 7F");
    await expect(table).toHaveCount(0);
    const review = page.getByRole("dialog", { name: label, exact: true });
    await expect(review).toBeHidden();
    await example.click();
    await expect(
      review.getByRole("button", { name: t["common.cancel"] }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(example).toBeFocused();
    await expect(input).toHaveValue(frame + " 7F");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

async function openChannelFrame(page: Page, protocol: "DMX512" | "S.Bus") {
  const dialog = await openProtocolCatalog(page);
  await dialog
    .getByRole("searchbox", { name: en["workbench.catalog.search"] })
    .fill(protocol);
  await dialog
    .getByRole("button", { name: en["workbench.catalog.open"], exact: true })
    .click();
  const title =
    protocol === "DMX512"
      ? en["workbench.channels.dmx"]
      : en["workbench.channels.sbus"];
  await expect(
    dialog.locator("summary").filter({ hasText: title }),
  ).toBeFocused();
  const input = dialog.getByRole("textbox", {
    name: en["workbench.channels.input"],
  });
  const parse = dialog.getByRole("button", {
    name: en["workbench.channels.parse"],
  });
  const table = dialog.getByRole("table", {
    name: en["workbench.channels.results"],
  });
  const rows = table.locator("tbody").getByRole("row");
  async function decode(hex: string) {
    await input.fill(hex);
    await parse.click();
  }
  async function reject(hex: string) {
    await decode(hex);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(table).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  }
  return { dialog, input, rows, decode, reject };
}

test("DMX512 locates a data slot without counting the start code as a channel", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 548 });
  const { dialog, input, rows, decode, reject } = await openChannelFrame(
    page,
    "DMX512",
  );
  const frame = "00 ".repeat(512) + "AB";
  await decode(frame);
  await cancelSampleReplacement(
    page,
    en["workbench.channels.example"],
    en["workbench.channels.input"],
  );
  await expect(input).toHaveValue(frame);
  await expect(rows).toHaveCount(32);
  await dialog
    .getByRole("combobox", { name: en["workbench.channels.group"] })
    .click();
  await page.getByRole("option", { name: "481–512" }).click();
  await expect(rows.last().locator("td").first()).toHaveText("512");
  await rows.last().scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("dmx-end.png") });
  await checkSampleTable(
    dialog.getByRole("table", { name: en["workbench.channels.results"] }),
  );
  await holdEnter(page, rows.last().getByRole("button"));
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("AB");
  await decode("00 01 80 FF");
  await expect(rows).toHaveCount(3);
  for (const [index, value] of ["1", "128", "255"].entries()) {
    await expect(rows.nth(index).locator("td").nth(1)).toHaveText(value);
  }
  await rows.nth(1).getByRole("button").click();
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("80");
  await reject("CC 01");
});

test("S.Bus shows analog and digital channels with frame loss and failsafe flags", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 548 });
  const { dialog, input, rows, decode, reject } = await openChannelFrame(
    page,
    "S.Bus",
  );
  const frame = "0F " + "FF ".repeat(22) + "0D 00";
  await decode(frame);
  await cancelSampleReplacement(
    page,
    en["workbench.channels.example"],
    en["workbench.channels.input"],
  );
  await expect(input).toHaveValue(frame);
  await expect(rows).toHaveCount(18);
  for (const [index, value] of [
    [0, "2047"],
    [15, "2047"],
    [16, "1"],
    [17, "0"],
  ] as const) {
    await expect(rows.nth(index).locator("td").nth(1)).toHaveText(value);
  }
  await expect(dialog.getByText(en["workbench.channels.lost"])).toBeVisible();
  await expect(
    dialog.getByText(en["workbench.channels.failsafe"]),
  ).toBeVisible();
  await rows.first().scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("sbus-start.png") });
  await checkSampleTable(
    dialog.getByRole("table", { name: en["workbench.channels.results"] }),
  );
  await holdEnter(page, rows.last().getByRole("button"));
  await expect(input).toHaveValue(frame);
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("0D");
  await reject(frame.slice(0, -3));
  await reject(frame.padEnd(100) + "Z");
  await expect(input).toHaveAccessibleDescription(/100/);
  await expect(input).toBeFocused();
});

test("MIDI 1.0 preserves running status across real-time bytes and rejects truncated SysEx", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 548 });
  const dialog = await openProtocolCatalog(page);
  await dialog
    .getByRole("searchbox", { name: en["workbench.catalog.search"] })
    .fill("MIDI 1.0");
  await dialog
    .getByRole("button", { name: en["workbench.catalog.open"], exact: true })
    .click();
  const summary = dialog
    .locator("summary")
    .filter({ hasText: en["workbench.midi.title"] });
  await expect(summary).toBeFocused();
  const input = dialog.getByRole("textbox", {
    name: en["workbench.midi.input"],
  });
  const parse = dialog.getByRole("button", {
    name: en["workbench.midi.parse"],
  });
  const results = dialog.getByRole("table", {
    name: en["workbench.midi.results"],
  });
  await dialog
    .getByRole("button", { name: en["workbench.midi.example"] })
    .click();
  await expect(input).toHaveValue("90 3C F8 64 3C 00 E0 00 40");
  await expect(input).toBeFocused();
  await expect(
    dialog.getByRole("textbox", { name: en["workbench.catalog.preview"] }),
  ).toHaveValue(await input.inputValue());
  await parse.click();
  const rows = results.locator("tbody").getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText(en["workbench.midi.clock"]);
  await expect(rows.nth(1)).toContainText(en["workbench.midi.noteOn"]);
  await expect(rows.nth(2)).toContainText(en["workbench.midi.noteOff"]);
  await expect(rows.nth(2)).toContainText(en["workbench.midi.running"]);
  await expect(rows.nth(3)).toContainText(en["workbench.midi.pitch"]);
  await expect(rows.nth(3).getByRole("cell").last()).toHaveText("0");
  await expect(rows.nth(1).getByRole("cell").last()).toHaveText("60 · 100");
  await rows.nth(2).scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("midi-table.png") });
  await checkSampleTable(results);
  await holdEnter(page, rows.nth(1).getByRole("button"));
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("90 3C F8 64");

  const stream = "F0 " + "01 ".repeat(16127) + "F7 " + "F8 ".repeat(255);
  await input.fill(stream);
  await parse.click();
  await expect(rows).toHaveCount(256);
  const data = rows.first().getByRole("button", { name: "16127 B" });
  await holdEnter(page, data);
  await expect(data).toHaveAttribute("aria-expanded", "true");
  const payload = results.getByRole("textbox", { name: /System exclusive/ });
  await expect(payload).not.toBeEditable();
  await expect(payload).toHaveValue("01 ".repeat(16126) + "01");
  await payload.scrollIntoViewIfNeeded();
  expect(
    await payload.evaluate(
      (node) =>
        node.clientWidth > node.closest("table")!.clientWidth * 0.9 &&
        node.clientHeight < 192 &&
        node.scrollHeight > node.clientHeight,
    ),
  ).toBe(true);
  await dialog.screenshot({ path: info.outputPath("midi-sysex.png") });
  await checkSampleTable(results);
  await data.click();
  await expect(payload).toHaveCount(0);
  await rows.last().scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("midi-end.png") });
  await checkSampleTable(results);
  await holdEnter(page, rows.last().getByRole("button"));
  await expect(input).toHaveValue(stream);
  expect(
    await input.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe("F8");
  await input.fill("F0 01 F8");
  await parse.click();
  await cancelSampleReplacement(
    page,
    en["workbench.midi.example"],
    en["workbench.midi.input"],
  );
  await expect(input).toHaveValue("F0 01 F8");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(results).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("DMX512 and S.Bus keep separate samples when switching tools in a dark narrow dialog", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 548 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"] })
    .click();
  await page
    .getByRole("menuitem", { name: zhCN["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.tools.framing"],
  });
  const dmx = dialog.locator('[data-protocol-tool="dmx"]');
  const sbus = dialog.locator('[data-protocol-tool="sbus"]');
  const label = zhCN["workbench.channels.input"];
  const sample = dmx.getByRole("textbox", { name: label });
  await dmx.locator("summary").click();
  await sample.fill("00 AA BB CC");
  await dmx
    .getByRole("button", { name: zhCN["workbench.channels.parse"] })
    .click();
  await dmx.locator("summary").click();
  await sbus.locator("summary").click();
  await sbus
    .getByRole("button", { name: zhCN["workbench.channels.example"] })
    .click();
  await expect(sbus.getByRole("textbox", { name: label })).toBeFocused();
  await sbus
    .getByRole("button", { name: zhCN["workbench.channels.parse"] })
    .click();
  const table = sbus.getByRole("table");
  await checkSampleTable(table);
  await table.getByRole("columnheader").first().scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("sbus-zh.png") });
  await sbus.locator("summary").click();
  await dmx.locator("summary").click();
  await expect(sample).toHaveValue("00 AA BB CC");
  await expect(dmx.locator("tbody tr")).toHaveCount(3);
  await checkSampleTable(dmx.getByRole("table"));
  await auditAccessibility(page, info, "channel-samples");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const protocol of ["at", "nmea"] as const) {
  test(`offline sample composition preserves the last parse (${protocol})`, async ({
    page,
  }, info) => {
    const at = protocol === "at";
    const t = at ? zhCN : en;
    await page.setViewportSize({ width: 420, height: 550 });
    await seedWorkbenchFixture(page, {
      language: at ? "zh" : "en",
      theme: at ? "dark" : "light",
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
    await page
      .getByRole("menuitem", { name: t["workbench.tools.framing"] })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t["workbench.tools.framing"],
    });
    await dialog
      .getByText(t[`workbench.${protocol}.title`], { exact: true })
      .click();
    const label = t[`workbench.${protocol}.example`];
    const sample = dialog.getByRole("button", { name: label, exact: true });
    const parse = dialog.getByRole("button", {
      name: t[`workbench.${protocol}.parse`],
      exact: true,
    });
    const report = dialog.getByRole("region", {
      name: t[`workbench.${protocol}.results`],
    });
    const textLabel = at ? t["workbench.at.text"] : t["workbench.nmea.input"];
    const text = dialog.getByRole("textbox", { name: textLabel, exact: true });
    await sample.click();
    await parse.click();
    await expect(report).toBeVisible();
    const before = await report.innerText();
    const original = await text.inputValue();
    for (const field of at
      ? [dialog.getByRole("textbox", { name: t["workbench.at.command"] }), text]
      : [text]) {
      const value = await field.inputValue();
      await field.focus();
      await field.press("Control+End");
      await withComposition(page, async (compose) => {
        await compose("xuan");
        await expect(field).toHaveValue(value + "xuan");
        await expect(report).toBeVisible();
        await expect(sample).toBeDisabled();
        await parse.scrollIntoViewIfNeeded();
        await confirmWhilePressed(page, parse, () => compose(""));
      });
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(value);
      expect(await report.innerText()).toBe(before);
    }
    await withComposition(page, async (compose, commit) => {
      await compose("xuan");
      await sample.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, sample, () => commit("选"));
    });
    await expect(text).toBeFocused();
    await expect(text).toHaveValue(original + "选");
    await expect(report).toHaveCount(0);
    const review = page.getByRole("dialog", { name: label, exact: true });
    await expect(review).toBeHidden();
    await sample.click();
    await expect(
      review.getByRole("button", { name: t["common.cancel"] }),
    ).toBeFocused();
    await expect(review).toContainText(textLabel);
    await review.screenshot({
      path: info.outputPath(protocol + "-confirm.png"),
    });
    await page.keyboard.press("Escape");
    await expect(sample).toBeFocused();
    await expect(text).toHaveValue(original + "选");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("NMEA verifies mixed samples and locates raw fields and checksum errors", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 550 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.nmea.title"], { exact: true }).click();
  const input = dialog.getByRole("textbox", {
    name: en["workbench.nmea.input"],
  });
  const parse = dialog.getByRole("button", {
    name: en["workbench.nmea.parse"],
  });
  const selectedText = () =>
    input.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd),
    );
  await dialog
    .getByRole("button", { name: en["workbench.nmea.example"] })
    .click();
  const [gga, rmc] = (await input.inputValue()).split("\n");
  if (!gga || !rmc) throw new Error("Expected both NMEA example sentences");
  await input.fill([gga, "", gga.slice(0, -2) + "00", rmc].join("\n"));
  await parse.click();
  const report = dialog.getByRole("region", {
    name: en["workbench.nmea.results"],
  });
  await expect(report.getByRole("status")).toHaveText(
    "GPGGA passed the XOR check (47).",
  );
  const original = await input.inputValue();
  await cancelSampleReplacement(
    page,
    en["workbench.nmea.example"],
    en["workbench.nmea.input"],
  );
  await expect(input).toHaveValue(original);
  const latitude = report.getByRole("row").filter({ hasText: "latitude" });
  await expect(latitude).toContainText("48.1173 deg");
  await latitude.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("nmea-table.png") });
  await checkSampleTable(report.getByRole("table"));
  await expect(report.getByRole("button", { name: /1 invalid/ })).toBeVisible();
  await latitude
    .getByRole("button", { name: "Locate latitude, byte range [14, 24)" })
    .click();
  await expect(input).toBeFocused();
  expect(await selectedText()).toBe("4807.038,N");

  const line = report.getByRole("combobox", {
    name: en["workbench.nmea.resultLine"],
  });
  await line.click();
  await page
    .getByRole("option", { name: "Line 3 · Invalid", exact: true })
    .click();
  await expect(report.getByRole("status")).toHaveText(
    "Check checksum on line 3.",
  );
  await holdEnter(
    page,
    report.getByRole("button", { name: en["workbench.nmea.locate"] }),
  );
  await expect(input).toHaveValue(original);
  await expect(input).toBeFocused();
  expect(await selectedText()).toBe("00");
  await line.click();
  await page
    .getByRole("option", { name: "Line 4 · GPRMC", exact: true })
    .click();
  await expect(
    report.getByRole("row").filter({ hasText: "utcDate" }),
  ).toContainText("23-03-94");
  await holdEnter(page, report.getByRole("button", { name: /1 invalid/ }));
  await expect(input).toBeFocused();
  expect(await selectedText()).toBe("00");
  await expect(line).toHaveText("Line 3 · Invalid");
  await input.fill(gga + "\n$bad\n" + rmc + "\n" + gga.slice(0, -2) + "00");
  await parse.click();
  const nextError = report.getByRole("button", { name: /2 invalid/ });
  for (const [index, selection] of [
    [2, "$bad"],
    [4, "00"],
    [2, "$bad"],
  ] as const) {
    await holdEnter(page, nextError);
    await expect(line).toHaveText("Line " + index + " · Invalid");
    expect(await selectedText()).toBe(selection);
  }
  await input.fill(gga.padEnd(257, "A"));
  await parse.click();
  await expect(report.getByRole("status")).toContainText("256");
  await report
    .getByRole("button", { name: en["workbench.nmea.locate"] })
    .click();
  expect(await selectedText()).toBe("A");
  const tooMany = [...Array<string>(32).fill(gga), "", rmc].join("\n");
  await input.fill(tooMany);
  await parse.click();
  await expect(input).toBeFocused();
  expect(await selectedText()).toBe(rmc);
  await expect(report).toHaveCount(0);
  await expect(input).toHaveAccessibleDescription(/32/);
  const tooLong = (gga + "\n").padEnd(8192, "A") + "!";
  await input.selectText();
  await page.keyboard.insertText(tooLong);
  await parse.click();
  await dialog.screenshot({ path: info.outputPath("nmea-limit.png") });
  expect((await input.inputValue()).length).toBe(8193);
  await expect(report).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription(/8192/);
  expect(await selectedText()).toBe("!");
  await input.fill(rmc);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await parse.click();
  await expect(report.getByRole("status")).toContainText("GPRMC");
  await auditAccessibility(page, info, "nmea");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("AT responses separate interleaved URCs, numeric results and SMS bodies", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 550 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog.getByText(en["workbench.at.title"], { exact: true }).click();
  const command = dialog.getByRole("textbox", {
    name: en["workbench.at.command"],
  });
  const sample = dialog.getByRole("textbox", { name: en["workbench.at.text"] });
  const parse = dialog.getByRole("button", { name: en["workbench.at.parse"] });
  await dialog
    .getByRole("button", { name: en["workbench.at.example"] })
    .click();
  await expect(command).toHaveValue("AT+CREG?");
  await parse.click();
  const report = dialog.getByRole("region", {
    name: en["workbench.at.results"],
  });
  await expect(report.getByRole("status")).toHaveText(
    en["workbench.at.state.complete"],
  );
  const row = (text: string) =>
    report.getByRole("row").filter({ hasText: text });
  await expect(row("+CREG: 5")).toContainText(en["workbench.at.kind.urc"]);
  await expect(row("+CREG: 2,5")).toContainText(
    en["workbench.at.kind.response"],
  );
  await expect(row("OK")).toContainText(en["workbench.at.kind.result"]);
  await row("OK").scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("at-table.png") });
  await dialog
    .getByRole("button", { name: en["workbench.at.example"] })
    .click();
  await expect(report).toBeVisible();

  await sample.fill('+CMT: "+123",,"26/11/24,08:00:00+32"\nOK');
  await parse.click();
  await expect(report.getByRole("status")).toHaveText(
    en["workbench.at.state.uncertain"],
  );
  await expect(row("OK")).toContainText(en["workbench.at.kind.payload"]);

  await command.fill("AT");
  await sample.fill("2\n0");
  await dialog
    .getByRole("combobox", { name: en["workbench.at.format"] })
    .click();
  await page.getByRole("option", { name: en["workbench.at.numeric"] }).click();
  await parse.click();
  await expect(report.getByRole("status")).toHaveText(
    en["workbench.at.state.complete"],
  );
  await cancelSampleReplacement(
    page,
    en["workbench.at.example"],
    en["workbench.at.command"],
    en["workbench.at.text"],
    en["workbench.at.format"],
  );
  await expect(command).toHaveValue("AT");
  await expect(sample).toHaveValue("2\n0");
  await expect(
    dialog.getByRole("combobox", { name: en["workbench.at.format"] }),
  ).toHaveText(en["workbench.at.numeric"]);
  await expect(row("RING")).toContainText(en["workbench.at.kind.urc"]);
  await expect(row("OK")).toContainText(en["workbench.at.kind.result"]);
  await dialog
    .getByRole("button", { name: en["workbench.at.example"] })
    .click();
  const replace = page.getByRole("dialog", {
    name: en["workbench.at.example"],
  });
  await expect(
    replace.getByRole("button", { name: en["common.cancel"] }),
  ).toBeFocused();
  await replace.screenshot({ path: test.info().outputPath("at-confirm.png") });
  await replace
    .getByRole("button", { name: en["workbench.tools.confirmReplacement"] })
    .click();
  await expect(command).toHaveValue("AT+CREG?");
  await expect(report).toHaveCount(0);
  const over = "AT" + "A".repeat(510) + "!";
  await command.selectText();
  await page.keyboard.insertText(over);
  await parse.click();
  expect((await command.inputValue()).length).toBe(513);
  await expect(command).toBeFocused();
  await expect(command).toHaveAccessibleDescription(/512/);
  await expect(report).toHaveCount(0);
  await command.selectText();
  await page.keyboard.insertText("AT\nAT");
  await command.press("Enter");
  await expect(command).toHaveValue("AT\nAT");
  await expect(command).toHaveAccessibleDescription(/one AT command/);
  await expect(report).toHaveCount(0);
  await command.fill("AT");
  await sample.selectText();
  const long = ("R".repeat(2046) + "\n").repeat(4) + "\n\nOK!";
  await page.keyboard.insertText(long);
  await parse.click();
  await dialog.screenshot({ path: info.outputPath("at-limit.png") });
  expect((await sample.inputValue()).length).toBe(8193);
  await expect(sample).toBeFocused();
  await expect(sample).toHaveAccessibleDescription(/8192/);
  await expect(report).toHaveCount(0);
  await sample.fill("RING\n".repeat(65));
  await parse.click();
  await expect(sample).toBeFocused();
  await expect(sample).toHaveAccessibleDescription(/64/);
  await sample.fill("RING\n".repeat(63) + "OK");
  await command.press("Enter");
  await expect(report.getByRole("status")).toHaveText(
    en["workbench.at.state.complete"],
  );
  await expect(report.locator("tbody tr")).toHaveCount(64);
  await row("OK").scrollIntoViewIfNeeded();
  await checkSampleTable(report.getByRole("table"));
  await auditAccessibility(page, info, "at");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

function framingAction() {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-framing/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid framing catalog fixture");
  const action = manifest.contributes.parsers[0];
  if (!action) throw new Error("Missing framing catalog fixture");
  return action;
}

async function openTcpFrames(
  page: Page,
  sdk?: Awaited<ReturnType<typeof buildOfflineFraming>>,
) {
  const wire = await readAnomalyPeer();
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (sample?.kind !== "source" || sample.event.kind !== "rx")
    throw new Error("Missing Raw RX fixture");
  const base = sample.event;
  // 将接收字节按可重复的 Raw 边界分段，最后一个坏校验帧横跨两次读取。
  const events = [0, 9, 19].map((offset, index) => {
    const end = [9, 19, wire.length][index]!;
    return {
      ...base,
      eventSeq: String(index + 3),
      time: {
        ...base.time,
        sourceMonoNs: String([0, 20, 21][index]! * 1_000_000),
      },
      payload: {
        bytesBase64: wire.subarray(offset, end).toString("base64"),
        byteStart: String(offset),
        byteEnd: String(end),
      },
    };
  });
  const action = framingAction();

  const custom =
    sdk && validateNodePackageManifest(sdk.manifest)
      ? sdk.manifest.contributes.parsers[0]
      : undefined;
  if (sdk && custom?.actionId !== "lab.demo.frames.scan")
    throw new Error("Missing SDK scanner");
  const encoded = Buffer.from(
    JSON.stringify(
      await scanAnomalyFrames(
        events,
        custom?.actionId ?? action.actionId,
        sdk?.register,
      ),
    ),
  );
  await seedWorkbenchFixture(page, {
    language: "en",
    framing: {
      action,
      additionalActions: custom ? [custom] : [],
      page: {
        fileRef: {
          hostId: base.hostId,
          kind: "plugin_result",
          id: "anomalies",
          revision: "1",
        },
        offset: "0",
        nextOffset: String(encoded.length),
        totalBytes: String(encoded.length),
        bytesBase64: encoded.toString("base64"),
        fingerprint: createHash("sha256").update(encoded).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page.evaluate(
    (batch) => window.workbenchFixture.emitRaw(batch),
    events.map((event) => ({ kind: "source", event })),
  );
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("FB 0A");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog
    .getByRole("combobox", { name: en["workbench.framing.mode"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.framing.delimiter"],
      exact: true,
    })
    .click();
  await dialog.getByLabel(en["workbench.framing.delimiterHex"]).fill("0A");
  if (custom) {
    const picker = dialog.getByRole("combobox", { name: "Frame parser" });
    await expect(picker).toContainText(action.actionId);
    await picker.press("Enter");
    await page.getByRole("option", { name: custom.actionId }).press("Enter");
    await expect(picker).toBeFocused();
    await expect(picker).toContainText(custom.actionId);
  }
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();
  return { dialog, receive };
}

test("offline SDK framing ZIP scans the selected stream and releases the old page on switch", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const sdk = await buildOfflineFraming();
  await page.setViewportSize({ width: 420, height: 540 });
  const { dialog } = await openTcpFrames(page, sdk);
  const results = dialog.getByRole("region", {
    name: en["workbench.framing.results"],
  });
  await expect(
    results.getByRole("button", {
      name: /Show bytes in receive view.*Bytes 18 to 21.*events 4 to 6/,
    }),
  ).toBeVisible();
  const scans = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter((item) =>
        item.actionId.endsWith(".scan"),
      ),
    );
  const calls = await scans();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    actionId: "lab.demo.frames.scan",
    target: { sessionId: "session", sessionEpoch: "1" },
    params: { startEventSeq: "3", endEventSeq: "6", delimiterBase64: "Cg==" },
  });
  const picker = dialog.getByRole("combobox", { name: "Frame parser" });
  for (const width of [420, 1240]) {
    await page.setViewportSize({ width, height: width === 420 ? 540 : 760 });
    await picker.scrollIntoViewIfNeeded();
    await expect(picker).toBeVisible();
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await dialog.screenshot({
      path: info.outputPath("scanner-" + width + ".png"),
    });
  }
  await picker.click();
  await page.getByRole("option", { name: framingAction().actionId }).click();
  await expect(results).toHaveCount(0);
  await expect(
    dialog.getByLabel(en["workbench.framing.delimiterHex"]),
  ).toHaveValue("0A");
  expect(await scans()).toHaveLength(1);
});

test("removing the last frame parser preserves both drafts without scanning on restore", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const { dialog } = await openTcpFrames(page);
  const results = dialog.getByRole("region", {
    name: en["workbench.framing.results"],
  });
  await expect(results).toBeVisible();
  const delimiter = dialog.getByLabel(en["workbench.framing.delimiterHex"]);
  const definition = dialog.getByLabel(en["workbench.fields.definition"]);
  await delimiter.fill("0D0A");
  const draft = JSON.stringify({
    version: "1",
    byteLength: 3,
    fields: [
      {
        id: "voltage",
        kind: "integer",
        byteOffset: 1,
        width: 1,
        order: "big",
        unit: "V",
      },
    ],
  });
  await definition.fill(draft);
  const unavailable = dialog.getByText(en["workbench.framing.unavailable"]);
  await page.evaluate(() => window.workbenchFixture.setFramingAvailable(false));
  await expect(unavailable).toBeVisible();
  await expect(delimiter).toBeDisabled();
  await expect(delimiter).toHaveValue("0D0A");
  await expect(definition).toBeFocused();
  await unavailable.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("parser-withdrawn.png") });
  await expect(results).toHaveCount(0);
  await expect(definition).toHaveValue(draft);
  await page.evaluate(() => window.workbenchFixture.setFramingAvailable(true));
  await expect(unavailable).toHaveCount(0);
  await expect(delimiter).toBeEnabled();
  await expect(definition).toBeFocused();
  await expect(delimiter).toHaveValue("0D0A");
  await expect(definition).toHaveValue(draft);
  await expect(results).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter((item) =>
          item.actionId.endsWith(".scan"),
        ).length,
    ),
  ).toBe(1);
});

test("a frame range locates the exact cross-chunk receive bytes from the keyboard", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const { dialog, receive } = await openTcpFrames(page);
  const locate = dialog.getByRole("button", {
    name: /Show bytes in receive view.*Bytes 18 to 21.*events 4 to 6/,
  });
  await expect(locate).toBeVisible();
  expect(
    await locate.evaluate(
      (button) => button.scrollWidth <= button.clientWidth + 1,
    ),
  ).toBe(true);
  await locate.focus();
  await locate.press("Enter");
  await expect(dialog).toBeHidden();
  const selection = receive.getByLabel("Selected source bytes");
  await expect(selection).toContainText("[18, 21)");
  await expect(selection).toContainText("FA 00 0A");
  await page.setViewportSize({ width: 320, height: 540 });
  await expect(selection).toBeInViewport({ ratio: 1 });
  const toolbar = receive.locator(".workbench-receive-toolbar");
  const bounds = await toolbar.boundingBox();
  expect(bounds!.height).toBeGreaterThan(32);
  expect((await selection.boundingBox())!.y).toBeGreaterThanOrEqual(
    bounds!.y + bounds!.height,
  );
});

test("anomaly rules preserve the entire sequence field and reject invalid bounds", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 580 });
  const { dialog } = await openTcpFrames(page);
  const summary = dialog.getByText(en["workbench.anomalies.title"], {
    exact: true,
  });
  await summary.click();
  const panel = summary.locator("..");
  const sequence = panel.getByLabel(en["workbench.anomalies.sequence"]);
  const inspect = panel.getByRole("button", {
    name: en["workbench.anomalies.inspect"],
  });
  const field = "s".repeat(64);
  const definition = dialog.getByLabel(en["workbench.fields.definition"]);
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: [
        { id: field, kind: "integer", byteOffset: 0, width: 1, order: "big" },
      ],
    }),
  );
  await sequence.focus();
  await page.keyboard.insertText(field + "x");
  await expect(sequence).toHaveValue(field + "x");
  await expect(sequence).toHaveAccessibleDescription(/64 characters/);
  await expect(inspect).toBeDisabled();
  await panel.screenshot({ path: info.outputPath("sequence-paste.png") });
  await sequence.fill("unknown");
  await inspect.click();
  await expect(sequence).toBeFocused();
  await expect(sequence).toHaveAccessibleDescription(
    en["workbench.anomalies.invalidSequence"],
  );
  await expect(panel.getByRole("status")).toHaveCount(0);
  const timeout = panel.getByLabel(en["workbench.anomalies.timeoutLimit"]);
  const missing = panel.getByLabel(en["workbench.anomalies.missingLimit"]);
  await sequence.fill(field);
  await missing.fill("65536");
  await timeout.fill("60001");
  await expect(missing).toHaveAccessibleDescription(/0 to 65535/);
  await expect(timeout).toHaveAccessibleDescription(/1 to 60000/);
  await expect(inspect).toBeDisabled();
  await expect
    .poll(
      async () => await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  const offsets = await Promise.all(
    [missing, timeout].map(async (input) => (await input.boundingBox())!.y),
  );
  expect(Math.abs(offsets[0]! - offsets[1]!)).toBeLessThan(2);
  await panel.screenshot({ path: info.outputPath("anomaly-inputs.png") });
  await missing.fill("65535");
  await timeout.fill("1e");
  await expect(timeout).toHaveValue("1e");
  await expect(inspect).toBeDisabled();
  await pasteLines(timeout, "6\n00");
  await expect(timeout).toHaveValue("6 00");
  await expect(inspect).toBeDisabled();
  await timeout.fill("60000");
  await timeout.dispatchEvent("compositionstart", { data: "" });
  await timeout.press("Enter");
  await timeout.dispatchEvent("compositionend", { data: "" });
  await expect(panel.getByRole("status")).toHaveCount(0);
  await timeout.press("Enter");
  await expect(panel.getByRole("status")).toHaveText(
    "Frames checked 8 · Findings 4",
  );
  await expect(panel.getByRole("listitem").first()).toContainText(
    "Missing frames 2",
  );
  await missing.fill("0");
  await expect(panel.getByRole("status")).toHaveCount(0);
  await missing.press("Enter");
  await expect(panel.getByRole("listitem").first()).toContainText(
    "Sequence jump",
  );
  await definition.fill("");
  await expect(panel.getByRole("status")).toHaveCount(0);
  await expect(inspect).toBeDisabled();
  await sequence.fill("");
  await expect(missing).toBeDisabled();
  await timeout.fill("5");
  await inspect.click();
  await expect(panel.getByRole("status")).toHaveText(
    "Frames checked 8 · Findings 1",
  );
  await expect(panel.getByRole("listitem")).toContainText("20.000 ms");
});

test("anomaly rule candidates leave the checked report and its source intact", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 460, height: 650 });
  const { dialog } = await openTcpFrames(page);
  const title = dialog.getByText(en["workbench.anomalies.title"], {
    exact: true,
  });
  await title.click();
  const panel = title.locator("..");
  const sequence = panel.getByLabel(en["workbench.anomalies.sequence"]);
  const missing = panel.getByLabel(en["workbench.anomalies.missingLimit"]);
  const timeout = panel.getByLabel(en["workbench.anomalies.timeoutLimit"]);
  const inspect = panel.getByRole("button", {
    name: en["workbench.anomalies.inspect"],
  });
  const repeat = panel.getByRole("checkbox");
  const report = panel.getByRole("status");
  const locate = panel.getByRole("listitem").first().getByRole("button");
  await dialog.getByLabel(en["workbench.fields.definition"]).fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: [
        { id: "seq", kind: "integer", byteOffset: 0, width: 1, order: "big" },
      ],
    }),
  );
  await sequence.fill("seq");
  await timeout.fill("5");
  await inspect.click();
  const summary = "Frames checked 8 · Findings 5";
  await expect(report).toHaveText(summary);
  await expect(locate).toHaveAccessibleDescription(/Frame timeout/);
  const first = panel.getByRole("listitem").first();
  const second = panel.getByRole("listitem").nth(1);
  await expect(first).toContainText("Events [4, 5) · bytes [9, 12)");
  await expect(first).toContainText("03 03 0A");
  await expect(second).toContainText("Missing frames 2");
  for (const row of [first, second]) {
    const overflow = await row.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  }
  const list = panel.getByRole("list");
  const actions = await list
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().right),
    );
  expect(Math.max(...actions) - Math.min(...actions)).toBeLessThanOrEqual(1);
  // 窄窗也能对照前三项，不需要逐项滚动才能读完。
  expect(
    await list
      .getByRole("listitem")
      .nth(2)
      .evaluate(
        (row) =>
          row.getBoundingClientRect().bottom <=
          row.parentElement!.getBoundingClientRect().bottom + 1,
      ),
  ).toBe(true);
  for (const [input, action] of [
    [timeout, inspect],
    [sequence, repeat],
    [missing, locate],
  ] as const) {
    const initial = await input.inputValue();
    await input.press("End");
    await withComposition(page, async (compose) => {
      await compose("zhong");
      await expect(input).toHaveValue(initial + "zhong");
      if (input === timeout)
        await panel.screenshot({
          path: info.outputPath("anomaly-candidate.png"),
        });
      await expect(report).toHaveText(summary);
      await expect(panel.getByRole("alert")).toHaveCount(0);
      await expect(inspect).toBeDisabled();
      await expect(repeat).toBeDisabled();
      await expect(locate).toBeDisabled();
      await action.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, action, () => compose(""));
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(initial);
    await expect(repeat).not.toBeChecked();
    await expect(report).toHaveText(summary);
    await expect(locate).toBeEnabled();
    await expect(repeat).toBeEnabled();
    await expect(inspect).toBeEnabled();
  }
  await timeout.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("ling");
    await confirmWhilePressed(page, inspect, () => commit("0"));
  });
  await expect(timeout).toBeFocused();
  await expect(timeout).toHaveValue("50");
  await expect(report).toHaveCount(0);
  await timeout.press("Enter");
  await expect(report).toHaveText("Frames checked 8 · Findings 4");
  await expect(locate).toHaveAccessibleDescription(/Missing frames 2/);
  await repeat.check();
  await expect(report).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("TCP peer anomalies identify the exact received frame across chunks", async ({
  page,
}, info) => {
  const { dialog, receive } = await openTcpFrames(page);
  const title = dialog.getByText(en["workbench.anomalies.title"], {
    exact: true,
  });
  await title.click();
  const panel = title.locator("..");
  await dialog.getByLabel(en["workbench.fields.definition"]).fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: [
        { id: "seq", kind: "integer", byteOffset: 0, width: 1, order: "big" },
        {
          id: "sum",
          kind: "checksum",
          algorithm: "sum",
          byteOffset: 1,
          coverageStart: 0,
          coverageEnd: 1,
          order: "big",
        },
      ],
    }),
  );
  await panel.getByLabel(en["workbench.anomalies.sequence"]).fill("seq");
  await panel.getByLabel(en["workbench.anomalies.timeoutLimit"]).fill("5");
  await panel
    .getByRole("button", { name: en["workbench.anomalies.inspect"] })
    .click();
  await expect(panel.getByRole("status")).toHaveText(
    "Frames checked 8 · Findings 6",
  );
  const rows = panel.getByRole("listitem");
  await expect(rows).toContainText([
    "Frame timeout after 20.000 ms on fixture-clock at event #4",
    "Missing frames 2 · expected sequence 1 · received 3",
    "Repeated sequence 3",
    "Sequence jump · expected 4 · received 249",
    "Checksum sum · received 00 · expected FA",
    "Length 2 bytes · expected 3",
  ]);
  const corrupted = rows.nth(4);
  await expect(corrupted).toContainText("FA 00 0A");
  await expect(corrupted).toContainText("Events [4, 6) · bytes [18, 21)");
  const locate = corrupted.getByRole("button", {
    name: en["workbench.learning.reveal"],
  });
  await expect(locate).toHaveAccessibleName(
    /View source bytes.*Bytes 18 to 21.*events 4 to 6/,
  );
  await expect(locate).toHaveAccessibleDescription(/Checksum sum/);
  await locate.focus();
  await expect(locate).toHaveAccessibleDescription(/Checksum sum/);
  await panel.screenshot({ path: info.outputPath("anomaly-results.png") });
  await locate.press("Enter");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(rows).toHaveCount(6);
  await expect(locate).toBeFocused();
  await locate.click();
  await page
    .getByRole("button", { name: "Discard and continue", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(receive.getByLabel("Selected source bytes")).toContainText(
    "[18, 21)",
  );
  await expect(receive.getByLabel("Selected source bytes")).toContainText(
    "FA 00 0A",
  );
});

test("the workbench scans only visible receive data through the Host action and result file", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 720, height: 600 });
  const action = framingAction();
  const reference = {
    hostId: "workbench-gui-host",
    kind: "plugin_result",
    id: "framed-fixture",
    revision: "1",
  };
  const encoded = Buffer.from(
    JSON.stringify({
      frames: [
        {
          bytesBase64: "QQo=",
          source: {
            hostId: reference.hostId,
            sessionId: "session",
            sessionEpoch: "1",
            direction: "rx",
            eventStart: "4",
            eventEnd: "6",
            byteStart: "7",
            byteEnd: "9",
          },
        },
      ],
      incompleteBytes: 0,
    }),
  );
  await seedWorkbenchFixture(page, {
    language: "en",
    extraActions: [xyCaptureFixture().action],
    framing: {
      action,
      page: {
        fileRef: reference,
        offset: "0",
        nextOffset: String(encoded.length),
        totalBytes: String(encoded.length),
        bytesBase64: encoded.toString("base64"),
        fingerprint: createHash("sha256").update(encoded).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (sample?.kind !== "source") throw new Error("Missing Raw RX fixture");
  const visible = (eventSeq: string, byteStart: string, content: string) => ({
    kind: "source",
    event: {
      ...sample.event,
      kind: "rx",
      eventSeq,
      payload: {
        bytesBase64: Buffer.from(content).toString("base64"),
        byteStart,
        byteEnd: String(Number(byteStart) + content.length),
      },
    },
  });
  await page.evaluate(
    (item) => window.workbenchFixture.emitRaw([item]),
    visible("3", "0", "CLEARED"),
  );
  const log = page.getByRole("log");
  await expect(log).toContainText("CLEARED");
  await page
    .getByRole("button", { name: en["workbench.tools.clearView"], exact: true })
    .click();
  await expect(log).not.toContainText("CLEARED");
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [visible("4", "7", "A"), visible("5", "8", "\n")],
  );
  await expect(log.getByText("A", { exact: true })).toBeVisible();
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  const merged = log.locator('[data-hex-byte-start="7"]');
  await expect(merged).toHaveText("41 0A");
  await expect(merged).toHaveAttribute("data-hex-source", /,"5"\]$/);
  await merged.evaluate((element) => {
    const text = element.firstChild;
    if (!text) throw new Error("Receive HEX bytes are missing");
    document.getSelection()?.setBaseAndExtent(text, 0, text, 2);
  });
  await receive
    .getByRole("button", { name: "Plot selected receive bytes" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await expect(dialog.getByLabel(en["workbench.framing.start"])).toHaveValue(
    "4",
  );
  await expect(dialog.getByLabel(en["workbench.framing.end"])).toHaveValue("6");
  await dialog
    .getByRole("combobox", { name: en["workbench.framing.mode"] })
    .click();
  await page
    .getByRole("option", {
      name: en["workbench.framing.delimiter"],
      exact: true,
    })
    .click();
  await dialog.getByLabel(en["workbench.framing.delimiterHex"]).fill("0A");
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();

  const frames = dialog.getByRole("region", {
    name: en["workbench.framing.results"],
  });
  await expect(frames.getByText("41 0A", { exact: true })).toBeVisible();
  await expect(
    dialog
      .getByRole("region", { name: en["workbench.framing.results"] })
      .getByText(/Bytes 7 to 9/),
  ).toBeVisible();
  const definition = dialog.getByLabel(en["workbench.fields.definition"]);
  await dialog
    .getByRole("button", { name: en["workbench.fields.example"] })
    .click();
  await dialog
    .getByRole("button", { name: en["workbench.fields.decode"] })
    .click();
  await expect(
    dialog.getByRole("row").filter({ hasText: "payload" }),
  ).toContainText("Bytes [7, 9)");
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "reading",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
          scale: "0.5",
          bias: "1",
          labels: { "65": "Ping" },
          unit: "mV",
        },
      ],
    }),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.decode"] })
    .click();
  const reading = dialog.getByRole("row").filter({ hasText: "reading" });
  await expect(reading).toContainText("33.5 mV");
  await expect(reading).toContainText("Ping");
  await expect(reading).toContainText("Bytes [7, 8)");
  await expect(reading.getByText("41", { exact: true })).toBeVisible();

  const byteMap = dialog.getByRole("region", {
    name: en["workbench.fields.byteMap"],
  });
  const rawBytes = byteMap.getByRole("region", {
    name: en["workbench.fields.source"],
  });
  const field = byteMap.getByRole("button", { name: "reading", exact: true });
  await rawBytes.focus();
  await expect(rawBytes).toHaveAccessibleDescription(
    en["workbench.fields.byteKeys"],
  );
  await rawBytes.press("ArrowRight");
  await expect(rawBytes).toBeFocused();
  await expect(field).toHaveAttribute("aria-pressed", "true");
  await rawBytes.press("Tab");
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(field).toHaveAttribute("aria-pressed", "true");
  await expect(byteMap.getByText("Original bytes [7, 9)")).toBeVisible();
  await expect(byteMap.getByText("33.5 mV")).toBeVisible();
  await expect(byteMap.getByText("Ping", { exact: true })).toBeVisible();
  await expect(byteMap.getByText("Bytes [7, 8)")).toBeVisible();
  await byteMap
    .getByRole("combobox", { name: en["workbench.fields.byteRole"] })
    .click();
  await page.getByRole("option", { name: "Address", exact: true }).click();
  await expect(field).toHaveAttribute("data-field-role", "address");
  await expect(
    rawBytes.getByRole("button", { name: "Inspect reading bytes" }),
  ).toHaveAttribute("data-field-role", "address");
  await expect(rawBytes.locator("[data-unclassified-bytes]")).toHaveText("0A");
  await byteMap.screenshot({
    path: testInfo.outputPath("protocol-byte-map.png"),
  });

  const chartTitle = dialog.getByText("Field chart", { exact: true });
  await holdEnter(page, chartTitle);
  await expect(chartTitle).toBeFocused();
  const chart = dialog.getByRole("region", { name: "Field chart" });
  await expect(chart).toBeVisible();
  await chart.getByRole("button", { name: "Plot fields" }).click();
  await chart.getByRole("slider", { name: "Frame cursor" }).focus();
  await chart.getByRole("slider", { name: "Frame cursor" }).press("Enter");
  await expect(chart.getByRole("status")).toContainText("33.5 mV");
  await expect(chart.getByRole("listitem")).toContainText(
    "Event 4 · Bytes [7, 8)",
  );
  await expect(chart.getByRole("listitem").getByText("41")).toBeVisible();
  await dialog.getByText("Bus load", { exact: true }).click();
  const bus = dialog.getByRole("region", { name: "Bus load" });
  await expect(bus.getByText(/Clock fixture-clock/)).toBeVisible();
  await expect(bus.getByText("2 B observed")).toBeVisible();
  await expect(bus.getByText("Partial", { exact: true })).toBeVisible();
  await expect(
    bus.getByRole("columnheader", { name: "Protocol errors" }),
  ).toBeVisible();
  await dialog.getByText("Bus load", { exact: true }).click();
  const capture = chart.getByRole("region", { name: "Cross-source XY" });
  await capture.getByRole("button", { name: "Stage as X" }).click();
  await expect(capture.getByText("X · reading (mV) · 1 sample")).toBeVisible();
  await expect(
    capture.getByRole("button", { name: "Open cross-source XY" }),
  ).toHaveCount(0);
  await expect(capture.getByText(/Live .* @/)).toBeVisible();
  await capture.getByRole("button", { name: "Clear staged samples" }).click();
  await expect(
    capture.getByRole("button", { name: "Stage as X" }),
  ).toBeFocused();
  await expect(capture.getByText(/Live .* @/)).toHaveCount(0);
  await expect(reading).toHaveAttribute("data-chart-selected", "true");
  await dialog
    .getByRole("button", { name: en["workbench.fields.edit"] })
    .click();
  const value = dialog.getByRole("textbox", {
    name: "reading (mV)",
    exact: true,
  });
  await expect(value).toHaveValue("33.5");
  await value.fill("34");
  await dialog
    .getByRole("button", { name: en["workbench.fields.generate"] })
    .click();
  await expect(
    dialog.getByLabel(en["workbench.fields.generated"], { exact: true }),
  ).toHaveText("42 0A");
  await expect(reading).toContainText("34 mV");
  await expect(reading).toContainText("Bytes [0, 1)");
  await expect(rawBytes).toHaveCount(0);
  await expect(byteMap.getByText("Generated frame bytes [0, 2)")).toBeVisible();
  await expect(
    byteMap.getByRole("region", {
      name: en["workbench.fields.generatedSource"],
    }),
  ).toHaveText("42 0A");
  await expect(field).toHaveAttribute("aria-pressed", "true");
  await expect(field).toHaveAccessibleDescription(/34 mV.*Bytes \[0, 1\).*42/);
  await expect(byteMap.getByText("Ping")).toHaveCount(0);
  await value.focus();
  await value.press("End");
  await withComposition(page, async (compose) => {
    await compose("5");
    await expect(value).toHaveValue("345");
    await compose("");
  });
  await expect(value).toHaveValue("34");
  await expect(value).toBeFocused();
  await expect(rawBytes).toHaveCount(0);
  await expect(byteMap.getByText("Generated frame bytes [0, 2)")).toBeVisible();
  await expect(field).toHaveAccessibleDescription(/34 mV.*Bytes \[0, 1\).*42/);
  await value.fill("35");
  await expect(rawBytes).toHaveText("41 0A");
  await expect(byteMap.getByText("Original bytes [7, 9)")).toBeVisible();
  await expect(byteMap.getByText("34 mV")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: en["workbench.fields.resetValues"] })
    .click();
  await definition.fill(
    JSON.stringify({ version: "2", byteLength: 2, fields: [] }),
  );
  await dialog
    .getByRole("button", { name: en["workbench.fields.decode"] })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("version");
  await expect(reading).toHaveCount(0);
  await expect(rawBytes.locator("[data-unclassified-bytes]")).toHaveText(
    "41 0A",
  );
  await expect(rawBytes.getByRole("button")).toHaveCount(0);
  const checked = await page.evaluate((id) => {
    const fixture = window.workbenchFixture;
    return {
      call: fixture.invocations.find((item) => item.actionId === id),
      query: fixture.queryInputs.find(
        (item) =>
          item.actionId === "action.check" && item.params.actionId === id,
      ),
      observed: fixture.hostQueries.includes("operation.get"),
      read: fixture.hostQueries.includes("file.read"),
    };
  }, action.actionId);
  expect(checked.call?.params).toEqual({
    startEventSeq: "4",
    endEventSeq: "6",
    maxFrameLength: 4096,
    delimiterBase64: "Cg==",
  });
  expect(checked.query?.target).toEqual(checked.call?.target);
  expect(checked.observed).toBe(true);
  expect(checked.read).toBe(true);

  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "reading",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
        },
        {
          id: "crc",
          kind: "checksum",
          algorithm: "sum",
          order: "big",
          byteOffset: 1,
          coverageStart: 0,
          coverageEnd: 1,
        },
      ],
    }),
  );
  const anomalies = dialog.getByText(en["workbench.anomalies.title"], {
    exact: true,
  });
  await anomalies.click();
  const review = anomalies.locator("..");
  await review
    .getByRole("button", { name: en["workbench.anomalies.inspect"] })
    .click();
  await expect(review.getByRole("status")).toHaveText(
    "Frames checked 1 · Findings 1",
  );
  await expect(review.getByRole("listitem")).toContainText(
    "Checksum crc · received 0A · expected 41",
  );
  await expect(review.getByRole("listitem")).toContainText(
    "Events [4, 6) · bytes [7, 9)",
  );
  await chart.getByRole("button", { name: "Plot fields" }).click();
  const statistics = chart.getByText("Statistics", { exact: true });
  await holdEnter(page, statistics);
  await expect(statistics).toBeFocused();
  await expect(chart.getByText("1 / 1 (100%)", { exact: true })).toBeVisible();
  await expect(
    chart
      .getByText("Recognized frames without a field value", { exact: true })
      .locator("+ dd"),
  ).toHaveText("1");
  await expect(chart.getByText("Missing fixed frame positions")).toHaveCount(0);
  await expect(
    chart.getByRole("definition").filter({ hasText: "—" }),
  ).toHaveCount(7);
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "reading",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
        },
      ],
    }),
  );
  await chart.getByRole("button", { name: "Plot fields" }).click();
  await chart
    .getByRole("button", { name: "Show bytes in receive view" })
    .click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(definition).toHaveValue(/"id":"reading"/);
  await chart
    .getByRole("button", { name: "Show bytes in receive view" })
    .click();
  await page
    .getByRole("button", { name: "Discard and continue", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(receive.getByLabel("Selected source bytes")).toContainText("41");
  await expect(receive.getByLabel("Selected source bytes")).toContainText(
    "[7, 8)",
  );
  await expect(log.locator('[data-location-target="true"]')).toContainText(
    "41 0A",
  );
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe("41");
});

test("bus load marks earlier windows as uncovered after moving to the next frame page", async ({
  page,
}, info) => {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-framing/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid framing catalog fixture");
  const action = manifest.contributes.parsers[0];
  if (!action) throw new Error("Missing framing catalog fixture");
  const prototype = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (prototype?.kind !== "source") throw new Error("Missing Raw RX fixture");
  const reference = {
    hostId: prototype.event.hostId,
    kind: "plugin_result",
    id: "paged-framing-fixture",
    revision: "1",
  };
  const { sessionId, sessionEpoch } = prototype.event;
  function file(body: unknown) {
    const data = Buffer.from(JSON.stringify(body));
    return {
      fileRef: reference,
      offset: "0",
      nextOffset: String(data.length),
      totalBytes: String(data.length),
      bytesBase64: data.toString("base64"),
      fingerprint: createHash("sha256").update(data).digest("hex"),
      atEnd: true,
    };
  }
  const blocks = [
    { seq: 3, ms: 0, start: 0, data: "A".repeat(127) },
    { seq: 4, ms: 100, start: 127, data: "BCD" },
    { seq: 5, ms: 250, start: 130, data: "E" },
    { seq: 6, ms: 300, start: 131, data: "F" },
    { seq: 8, ms: 410, start: 132, data: "G" },
    { seq: 9, ms: 510, start: 133, data: "H" },
  ];
  const frames = blocks.flatMap(({ seq, start, data }) =>
    Array.from(data, (character, offset) => ({
      bytesBase64: Buffer.from(character).toString("base64"),
      source: {
        hostId: reference.hostId,
        sessionId,
        sessionEpoch,
        direction: "rx",
        byteStart: String(start + offset),
        byteEnd: String(start + offset + 1),
        eventStart: String(seq),
        eventEnd: String(seq + 1),
      },
    })),
  );
  await seedWorkbenchFixture(page, {
    language: "en",
    framing: {
      action,
      page: file({
        frames: frames.slice(0, 128),
        incompleteBytes: 0,
        nextCursor: { eventSeq: "4", byteStart: "128" },
      }),
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const events = blocks.map(({ seq, ms, start, data }) => ({
    kind: "source" as const,
    event: {
      ...prototype.event,
      kind: "rx" as const,
      eventSeq: String(seq),
      time: {
        ...prototype.event.time,
        sourceMonoNs: String(1000000 + ms * 1000000),
      },
      payload: {
        bytesBase64: Buffer.from(data).toString("base64"),
        byteStart: String(start),
        byteEnd: String(start + data.length),
      },
    },
  }));
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [
      ...events.slice(0, 4),
      {
        kind: "reader_gap" as const,
        gap: {
          hostId: reference.hostId,
          sessionId,
          sessionEpoch,
          instanceEpoch: prototype.event.instanceEpoch,
          reason: "reader_overflow" as const,
          missingEventRange: { start: "7", end: "8" },
        },
      },
      ...events.slice(4),
    ],
  );
  await expect(page.getByRole("log")).toContainText("BCD");
  const menu = page.getByRole("button", {
    name: en["workbench.tools.more"],
    exact: true,
  });
  const name = en["workbench.tools.framing"];
  const dialog = page.getByRole("dialog", { name, exact: true });
  const open = async () => {
    await menu.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const { requests, release } = await holdWorkbenchChunk(page, "framing-tool");
  try {
    await open();
    await expect.poll(requests).toBe(1);
    await expect(dialog.getByRole("status")).toHaveText("Loading…");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
  } finally {
    release();
  }
  await open();
  await dialog
    .getByRole("combobox", { name: en["workbench.framing.mode"] })
    .click();
  await page
    .getByRole("option", { name: en["workbench.framing.fixed"], exact: true })
    .click();
  await dialog
    .getByLabel(en["workbench.framing.fixedLength"], { exact: true })
    .fill("1");
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();
  const next = dialog.getByRole("button", {
    name: en["workbench.framing.next"],
  });
  await expect(next).toBeVisible();
  const loadTitle = dialog.getByText("Bus load", { exact: true });
  await holdEnter(page, loadTitle);
  await expect(loadTitle).toBeFocused();
  const bus = dialog.getByRole("region", { name: "Bus load" });
  await expect(bus).toBeVisible();
  const row = (range: string) =>
    bus.getByRole("row").filter({
      has: page.getByRole("rowheader", { name: range, exact: true }),
    });
  await expect(row("0–100").getByRole("cell").nth(3)).toHaveText("1,270");
  const trend = bus.getByRole("group", { name: "Bus load trend" });
  const bars = trend.getByRole("button");
  await expect(bars).toHaveCount(6);
  await expect(bars.first()).toHaveAccessibleName(
    "0–100 ms · RX (B/s) · 1,270",
  );
  await bars.first().press("ArrowRight");
  await expect(bars.nth(1)).toBeFocused();
  await expect(bars.nth(1)).toHaveAccessibleName("100–200 ms · RX (B/s) · 30");
  await bus.getByRole("combobox", { name: "Trend metric" }).click();
  await page.getByRole("option", { name: "Frames/s", exact: true }).click();
  await expect(bars.first()).toHaveAccessibleName(
    "0–100 ms · Frames/s · 1,270",
  );
  await page.evaluate(
    (data) => window.workbenchFixture.setFramingResult(data),
    file({ frames: frames.slice(128), incompleteBytes: 0 }),
  );
  await next.click();
  await expect(next).toHaveCount(0);
  await expect(
    dialog.getByRole("region", { name: "Frame results" }).getByRole("status"),
  ).toBeFocused();
  await expect(row("0–100").getByRole("cell").nth(0)).toHaveText("1,270");
  await expect(row("0–100").getByRole("cell").nth(3)).toHaveText("—");
  await expect(row("100–200").getByRole("cell").nth(3)).toHaveText("—");
  await expect(row("0–100")).toContainText(
    "Raw complete · partial frame coverage",
  );
  await expect(row("200–300").getByRole("cell").nth(3)).toHaveText("10");
  for (const interval of ["300–400", "400–500"]) {
    await expect(row(interval).getByRole("cell").last()).toHaveText(
      "Reader gap",
    );
    await expect(row(interval).getByRole("cell").nth(0)).toHaveText(
      "1 B observed",
    );
    await expect(row(interval).getByRole("cell").nth(3)).toHaveText("—");
  }
  await expect(row("500–600").getByRole("cell").last()).toHaveText("Partial");
  await expect(bars.first()).toHaveAccessibleName(/Rate unavailable/);
  await expect(bars.nth(2)).toHaveAccessibleName("200–300 ms · Frames/s · 10");
  await bars.nth(2).click();
  await expect(bars.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(bars.nth(3)).toHaveAccessibleName(/Rate unavailable/);
  await page.mouse.move(0, 0);
  await expect(bars.first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(bars.first().locator("span")).toHaveCSS("height", "1px");
  expect(
    (await bars.nth(2).locator("span").boundingBox())?.height,
  ).toBeGreaterThan(40);
  for (const name of ["Window width", "Trend metric"]) {
    const label = bus.getByText(name, { exact: true });
    const box = bus.getByRole("combobox", { name, exact: true });
    const bounds = await label.boundingBox();
    const field = await box.boundingBox();
    if (!bounds || !field) throw Error("Missing bus load controls");
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(field.x);
    expect(
      await label.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await bus.screenshot({ path: info.outputPath("bus-trend.png") });
  const pane = bus.getByRole("group", { name: "Bus load", exact: true });
  const expectMetricColumn = async (name: string) => {
    const header = pane.getByRole("columnheader", { name, exact: true });
    await expect(header).toHaveAttribute("aria-current", "true");
    await expect
      .poll(() =>
        header.evaluate((el) => {
          const bounds = el.getBoundingClientRect();
          const offset =
            el.parentElement!.firstElementChild!.getBoundingClientRect();
          const table = el.closest('[role="group"]')!.getBoundingClientRect();
          return (
            bounds.left >= offset.right - 1 && bounds.right <= table.right + 1
          );
        }),
      )
      .toBe(true);
  };
  await page.setViewportSize({ width: 420, height: 580 });
  await bars.nth(2).scrollIntoViewIfNeeded();
  await expectMetricColumn("Frames/s");
  await expect(row("200–300")).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("bus-narrow.png") });
  const interval = bus.getByRole("combobox", { name: "Window width" });
  const metric = bus.getByRole("combobox", { name: "Trend metric" });
  const help = bus.getByRole("button", { name: en["workbench.busLoad.help"] });
  await expect(
    bus.getByText(en["workbench.busLoad.noDefinition"]),
  ).toBeHidden();
  await metric.press("Tab");
  await expect(help).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText(
    en["workbench.busLoad.scope"],
  );
  await help.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
  await expect(help).toBeFocused();
  for (const name of [
    "RX (B/s)",
    "Protocol errors",
    "Confirmed TX (B/s)",
    "Frames/s",
  ]) {
    await metric.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expectMetricColumn(name);
    await expect(metric).toBeFocused();
    await expect(
      bus.getByText(en["workbench.busLoad.noDefinition"]),
    ).toBeVisible({ visible: name === "Protocol errors" });
    await expect(row("200–300")).toHaveAttribute("aria-current", "true");
  }
  await interval.click();
  await page.getByRole("option", { name: "10 ms", exact: true }).click();
  await expect(metric).toHaveText("Frames/s");
  await expectMetricColumn("Frames/s");
  await expect(bars.nth(20)).toHaveAttribute("aria-pressed", "true");
  await expect(row("200–210")).toHaveAttribute("aria-current", "true");
  await expect(row("200–210")).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("bus-anchor.png") });
  await holdEnter(page, loadTitle);
  await expect(bus).toBeHidden();
  await expect(loadTitle).toBeFocused();
  await loadTitle.press("Space");
  await expect(interval).toHaveText("10 ms");
  await expect(metric).toHaveText("Frames/s");
  await expect(bars.nth(20)).toHaveAttribute("aria-pressed", "true");
  await expect(row("200–210")).toHaveAttribute("aria-current", "true");
  await expectMetricColumn("Frames/s");
  await pane.scrollIntoViewIfNeeded();
  await expect(row("200–210")).toBeInViewport();
  await bars.first().press("End");
  await expect(bars.last()).toBeFocused();
  await expect(bars.last()).toHaveAccessibleName(/Rate unavailable/);
  await expect(row("510–520")).toHaveAttribute("aria-current", "true");
  await expect(bars.last()).toHaveAccessibleName(/Partial/);
  await pane.scrollIntoViewIfNeeded();
  await expect(row("510–520")).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("bus-last.png") });
  await pane.focus();
  await pane.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await expect(row("510–520").getByRole("rowheader")).toBeInViewport();
  await expect(row("510–520").getByRole("cell").last()).toBeInViewport();
  const timeHeader = await pane.getByRole("columnheader").first().boundingBox();
  const rateHeader = await pane
    .getByRole("columnheader", { name: "Frames/s", exact: true })
    .boundingBox();
  if (!timeHeader || !rateHeader) throw Error("Missing rate headers");
  expect(rateHeader.x).toBeGreaterThanOrEqual(
    timeHeader.x + timeHeader.width - 1,
  );
  await dialog.screenshot({ path: info.outputPath("bus-coverage.png") });
  await pane.evaluate((node) => {
    node.scrollLeft = 0;
  });
  await bars.last().press("Home");
  await expect(bars.first()).toBeFocused();
  expect(await pane.evaluate((node) => node.scrollLeft)).toBe(0);
  await interval.click();
  await page.getByRole("option", { name: "1000 ms", exact: true }).click();
  await expect(bars).toHaveCount(1);
  await expect(bars.first()).toHaveAccessibleName(/Rate unavailable/);
  await interval.click();
  await page.getByRole("option", { name: "100 ms", exact: true }).click();
  await expect(bars).toHaveCount(6);
  await expect(metric).toHaveText("Frames/s");
  await bars.nth(3).click();
  await expect(bars.nth(3)).toHaveAccessibleName(
    /Rate unavailable.*Reader gap/,
  );
  await expect(row("300–400")).toHaveAttribute("aria-current", "true");
  await expect
    .poll(() => bus.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("bus-gap.png") });
  await page.setViewportSize({ width: 1200, height: 750 });
  await auditAccessibility(page, info, "bus-load");
  const length = dialog.getByLabel(en["workbench.framing.fixedLength"], {
    exact: true,
  });
  await length.fill("2");
  await replaceRawReader(page);
  await expect(bus).toHaveCount(0);
  await expect(dialog.getByText(/^Requested events /)).toHaveCount(0);
  await expect(length).toHaveValue("2");
  await length.fill("1");
  await page.evaluate(
    (data) => window.workbenchFixture.setFramingResult(data),
    file({
      frames: frames.slice(0, 128),
      incompleteBytes: 0,
      nextCursor: { eventSeq: "4", byteStart: "128" },
    }),
  );
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"] })
    .click();
  await expect(next).toBeEnabled();
  await replaceRawReader(page);
  await expect(next).toHaveCount(0);
  await expect(dialog.getByText(/^Requested events /)).toHaveCount(0);
});

for (const language of ["zh", "en"] as const) {
  test(`terminal floating tools preserve the terminal viewport in large type (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: 440, height: 440 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sharedSettings: { fontSize: "lg" },
      motion: "reduced",
    });
    await page.goto("./#/terminal");
    const toolbar = page.locator(".workbench-ansi-tools");
    const screen = page.locator(".workbench-ansi-screen");
    const history = toolbar.locator(".workbench-ansi-history");
    const search = toolbar.locator(".workbench-ansi-search");
    await expect(history).toContainText(/\d+ × \d+/);
    const screenBefore = await screen.boundingBox();
    const searchBefore = await search.boundingBox();
    await search.click();
    const field = page.getByRole("textbox", {
      name: t["workbench.ansiSearch"],
    });
    await expect(field).toBeFocused();
    await field.fill("READY");
    await page.screenshot({
      path: info.outputPath("search-" + language + ".png"),
    });
    await expect.poll(() => screen.boundingBox()).toEqual(screenBefore);
    await history.click();
    await expect(field).toBeHidden();
    const panel = page.getByRole("dialog", {
      name: t["workbench.ansiScrollback"],
    });
    await expect(panel).toBeVisible();
    await page.screenshot({
      path: info.outputPath("history-" + language + ".png"),
    });
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(440);
    expect(
      await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(await screen.boundingBox()).toEqual(screenBefore);
    expect(await search.boundingBox()).toEqual(searchBefore);
    await page.keyboard.press("Escape");
    await expect(history).toBeFocused();
    await search.press("Enter");
    await expect(field).toHaveValue("READY");
    await page.keyboard.press("Escape");
    await expect(search).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`terminal page aligns its toolbar and fills the reading surface (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: 1120, height: 740 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      motion: "reduced",
    });
    await page.goto("./#/");
    const receive = page.locator(".workbench-receive-toolbar");
    await expect(receive).toBeVisible();
    const row = (await receive.boundingBox())!;
    await page.goto("./#/terminal");
    const screen = page.locator(".workbench-ansi-screen");
    const toolbar = page.locator(".workbench-ansi-tools");
    const footer = page.locator(".workbench-stream-totals");
    await expect(screen.locator(".xterm-screen")).toBeVisible();
    await expect(toolbar.locator(".workbench-ansi-history")).toContainText(
      /\d+ × \d+/,
    );
    await page.screenshot({
      path: info.outputPath("terminal-" + language + ".png"),
    });
    async function checkLayout(reference: typeof row, controlCount: number) {
      const bar = (await toolbar.boundingBox())!;
      const surface = (await page
        .locator(".workbench-ansi-body")
        .boundingBox())!;
      const viewport = (await screen.boundingBox())!;
      const stats = (await footer.boundingBox())!;
      expect(bar.height).toBeCloseTo(reference.height, 0);
      expect(bar.x).toBeCloseTo(reference.x, 0);
      expect(bar.y).toBeCloseTo(reference.y, 0);
      expect(bar.width).toBeCloseTo(reference.width, 0);
      expect(surface.x).toBeCloseTo(bar.x, 0);
      expect(surface.width).toBeCloseTo(bar.width, 0);
      expect(surface.y).toBeCloseTo(bar.y + bar.height, 0);
      expect(viewport.y + viewport.height).toBeCloseTo(stats.y, 0);
      expect(surface.y + surface.height).toBeCloseTo(stats.y + stats.height, 0);
      const controls = await toolbar
        .locator("button:visible")
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const { y, height } = node.getBoundingClientRect();
            return y + height / 2;
          }),
        );
      expect(controls).toHaveLength(controlCount);
      for (const center of controls)
        expect(center).toBeCloseTo(bar.y + bar.height / 2, 0);
    }
    await checkLayout(row, 7);
    await page.setViewportSize({ width: 420, height: 640 });
    await page.screenshot({
      path: info.outputPath("compact-tools-" + language + ".png"),
      animations: "disabled",
    });
    const compact = (await toolbar.boundingBox())!;
    expect(compact.height).toBeLessThanOrEqual(row.height * 2);
    const keys = toolbar.getByRole("switch");
    await expect(keys).toHaveAccessibleName(
      (zh ? zhCN : en)["workbench.ansiKeyboardShort"],
    );
    await expect(keys).toBeDisabled();
    const history = toolbar.locator(".workbench-ansi-history");
    const search = toolbar.locator(".workbench-ansi-search");
    const searchBox = (await search.boundingBox())!;
    expect(searchBox.x + searchBox.width).toBeCloseTo(
      compact.x + compact.width,
      0,
    );
    expect((await history.boundingBox())!.y).toBeCloseTo(searchBox.y, 0);
    for (const panel of [search, history]) {
      await panel.press("Enter");
      await expect(panel).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(panel).toBeFocused();
      await expect(panel).toHaveAttribute("aria-expanded", "false");
    }

    await page.setViewportSize({ width: 1120, height: 740 });
    const t = zh ? zhCN : en;
    const nav = page.locator("#app-sidebar");
    const overview = nav.getByRole("link", {
      name: t["nav.overview"],
      exact: true,
    });
    const terminal = nav.getByRole("link", {
      name: t["nav.terminal"],
      exact: true,
    });
    await overview.press("Enter");
    await page
      .getByRole("button", {
        name: t["workbench.open"] + " Virtual serial",
        exact: true,
      })
      .click();
    const active = page.getByRole("tab", {
      name: "Virtual serial",
      exact: true,
    });
    await expect(active).toBeVisible();
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP 42");
    await nav
      .getByRole("button", { name: t["workbench.dockRight"] })
      .press("Space");
    await expect(nav).toHaveAttribute("data-dock", "right");
    const rightRow = (await receive.boundingBox())!;
    await terminal.press("Enter");
    await expect(keys).toBeEnabled();
    await expect(keys).not.toBeChecked();
    await expect(active).toBeVisible();
    await expect(nav).toHaveAttribute("data-dock", "right");
    await expect(screen.locator(".xterm-screen")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("connected-right-" + language + ".png"),
      animations: "disabled",
    });
    await checkLayout(rightRow, 8);
    await keys.click();
    await expect(keys).toBeChecked();
    await expect(toolbar.locator(".workbench-ansi-shell")).toBeVisible();
    await checkLayout(rightRow, 10);
    await page.screenshot({
      path: info.outputPath("keyboard-right-" + language + ".png"),
      animations: "disabled",
    });
    await search.press("Enter");
    await page.keyboard.press("Escape");
    await expect(search).toBeFocused();
    await page.setViewportSize({ width: 420, height: 550 });
    const codec = toolbar.getByRole("combobox", {
      name: t["workbench.receiveEncoding"],
      exact: true,
    });
    await expect(codec).toHaveText("UTF-8");
    const anchor = (await codec.boundingBox())!;
    const menu = page.getByRole("listbox");
    await codec.press("Enter");
    await expect(menu).toBeVisible();
    const gbk = menu.getByRole("option", { name: "GBK", exact: true });
    await page.keyboard.press("ArrowDown");
    await expect(gbk).toBeFocused();
    await expect(gbk).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("keyboard-codec-" + language + ".png"),
      animations: "disabled",
    });
    const popup = (await menu.boundingBox())!;
    await expect(menu).not.toContainText(t["workbench.encodingSampleBytes"]);
    await page.keyboard.press("Escape");
    await expect(codec).toBeFocused();
    await expect(codec).toHaveText("UTF-8");
    await expect(keys).toBeChecked();
    await codec.press("Enter");
    await page.keyboard.press("ArrowDown");
    await expect(gbk).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(codec).toBeFocused();
    await expect(codec).toHaveText("GBK");
    // 首次加载旧编码时终端暂停，重新就绪后须手动开启发送。
    await expect(keys).toBeEnabled();
    await expect(keys).not.toBeChecked();
    await keys.click();
    await expect(keys).toBeChecked();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    expect(popup.width).toBeCloseTo(anchor.width, 0);
    expect(popup.x).toBeCloseTo(Math.max(anchor.x, 8), 0);
    await page.setViewportSize({ width: 1120, height: 740 });
    await overview.press("Enter");
    await expect(draft).toHaveValue("KEEP 42");
    await expect(draft).toBeVisible();
    await expect(active).toBeVisible();
    await expect(nav).toHaveAttribute("data-dock", "right");
    await terminal.press("Enter");
    await expect(keys).toBeEnabled();
    await expect(keys).not.toBeChecked();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("direct tool routes and browser history keep one workspace without opening a device", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/terminal");
  const terminal = page.getByRole("region", {
    name: en["workbench.ansiScreen"],
    exact: true,
  });
  await expect(terminal).toBeVisible();
  await expect(page.locator("main h1")).toHaveText(en["nav.terminal"]);
  await page.screenshot({
    path: info.outputPath("narrow-terminal.png"),
    animations: "disabled",
  });
  await page.goto("./#/modbus/master");
  await expect(
    page.getByText(en["workbench.modbus.unavailable"]),
  ).toBeVisible();
  await expect(
    page.locator('[data-tool-page="master"] a[href="#/plugins"]'),
  ).toBeVisible();
  await page.goto("./#/modbus/slave");
  await expect(page.locator('[data-protocol-tool="server"]')).toBeVisible();
  await page.goBack();
  await expect(page.locator('[data-tool-page="master"]')).toBeVisible();
  await page.goBack();
  await expect(terminal).toBeVisible();
  await page.reload();
  await expect(terminal).toBeVisible();
  await expect(page.locator(".workbench")).toHaveCount(1);
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.sentBytes,
      window.workbenchFixture.workspaceWrites,
      window.workbenchFixture.rawSubscriptions,
    ]),
  ).toEqual([[], [], []]);
});
