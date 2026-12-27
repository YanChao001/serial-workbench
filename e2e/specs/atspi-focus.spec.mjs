import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { Key } from "webdriverio";
import { $, browser } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { focusMainWindow } from "../settings.mjs";
import { checkPinyin } from "./linux-pinyin.mjs";
import { checkNotificationReturn } from "./notification-return.mjs";
import { chartSpeech } from "./atspi-chart.mjs";
import { click } from "./reference-plugin.mjs";
import { openIsolatedEcho } from "./workbench.mjs";

const execute = promisify(execFile);
const steps = [
  ["F4", ".workbench-device-select", ["combo box"]],
  [
    "shift+F6",
    '[data-panel-id="terminal"] [role="log"]:not([hidden])',
    ["log"],
  ],
  ["ctrl+shift+f", "input.workbench-search", ["entry", "text"]],
  ["F6", "textarea.workbench-draft", ["entry", "text"]],
];

async function drive(key, name, message = name) {
  const { stdout } = await execute(
    "/usr/bin/python3",
    [
      "-B",
      "e2e/atspi-focus.py",
      process.env.STARTER_E2E_APP_PID,
      key,
      name,
      message,
    ],
    { timeout: 22000 },
  );
  const control = JSON.parse(stdout);
  assert.equal(control.name, name);
  if (key === "alt+Tab") assert.equal(control.window, message);
  else if (key !== "observe") assert.ok(control.speech.includes(message));
  return control;
}

async function checkError(search, regex, invalid) {
  const toggle = $("button[aria-label='" + regex + "']");
  if ((await toggle.getAttribute("aria-pressed")) !== "true")
    await click(toggle);
  const query = $("input.workbench-search");
  if (await query.getValue()) {
    // 再次按快捷键会选中上次的查询。先用真实按键清除，避免误认上次的错误。
    assert.ok(await query.isFocused());
    await browser.keys(Key.Backspace);
    await browser.waitUntil(
      async () =>
        (await query.getValue()) === "" &&
        (await query.getAttribute("aria-invalid")) !== "true" &&
        !(await $(".workbench-stream-search [role='status']").getText()),
    );
  }
  await click(query);
  const error = await drive("bracketleft", search, invalid);
  // 读屏器可能先读到旧查询的迟到提示，等待本次异步查找与输入框一致。
  await browser.waitUntil(
    async () =>
      (await query.getValue()) === "[" &&
      (await query.getAttribute("aria-invalid")) === "true" &&
      (await $(".workbench-stream-search [role='status']").getText()) ===
        invalid,
    { timeoutMsg: "Expected the current search and its syntax error to agree" },
  );
  assert.ok(await query.isFocused());
  const button = await drive("Escape", search);
  assert.ok(
    ["push button", "toggle button"].includes(button.role),
    JSON.stringify(button),
  );
  await query.waitForExist({ reverse: true });
  assert.ok(await $("button[aria-label='" + search + "']").isFocused());
  return { message: error.speech, returned: button.speech };
}

async function checkFocus(names, regex, invalid, format) {
  let errors;
  await focusMainWindow();
  const controls = [];
  for (const [index, [key, selector, roles]] of steps.entries()) {
    const name = names[index];
    const control = await drive(
      key,
      name,
      key === "F6" ? name + ", " + format : name,
    );
    assert.ok(roles.includes(control.role), JSON.stringify(control));
    const element = $(selector);
    await element.waitForDisplayed();
    assert.ok(await element.isFocused(), key + " should focus " + selector);
    controls.push(control);
    if (key === "ctrl+shift+f") errors = await checkError(name, regex, invalid);
  }
  return { controls, errors };
}

describe("Linux native accessibility", () => {
  let readEcho;
  it("exposes keyboard focus in both languages without sending the draft", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    await ready();
    await language("en");
    await navigate("/");
    const devices = await openIsolatedEcho();
    const { session, read } = await virtualEchoRawProbe();
    readEcho = read;
    const draft = () => $("textarea.workbench-draft");
    const original = "UNSENT";
    await draft().setValue(original);
    const { controls, errors } = await checkFocus(
      ["Choose device", "Receive", "Search bytes", "Send draft"],
      "Regular expression",
      "Invalid expression",
      "Text",
    );
    assert.equal(await draft().getValue(), original);
    await language("zh-CN");
    await navigate("/");
    await draft().waitForDisplayed();
    const { controls: zhControls, errors: zhErrors } = await checkFocus(
      ["选择设备", "接收", "查找字节", "发送草稿"],
      "正则表达式",
      "表达式无效",
      "文本",
    );
    assert.equal(await draft().getValue(), original);
    const current = await virtualEchoRawProbe();
    assert.equal(current.session.sessionId, session.sessionId);
    assert.equal(current.session.sessionEpoch, session.sessionEpoch);
    await language("en");
    await navigate("/");
    const originalTab = await $(
      ".workbench-tablist [role=tab][aria-selected=true]",
    ).getAttribute("id");
    assert.ok(originalTab);
    const tcp = devices.filter(
      (device) =>
        device.driver === "swb.builtin.tcp" &&
        device.systemName === "swb.builtin.tcp.transport",
    );
    assert.equal(tcp.length, 1);
    const chart = await chartSpeech(tcp[0].deviceId, drive);
    await click($("[role=tab][id=" + JSON.stringify(originalTab) + "]"));
    assert.equal(await draft().getValue(), original);
    assert.equal(
      (await virtualEchoRawProbe()).session.sessionEpoch,
      session.sessionEpoch,
    );
    const writes = (await read()).events.filter(
      ({ kind }) => kind === "tx_intent" || kind === "tx",
    ).length;
    assert.equal(writes, 0);
    writeFileSync(
      join(process.env.STARTER_E2E_ATSPI_DIR, "atspi-focus.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          controls,
          zhControls,
          errors,
          zhErrors,
          chart,
          writes,
        },
        null,
        2,
      ),
    );
    // 先保留整轮原始证据。Tab 仅移焦，其余按键均实际切换到不同帧。
    for (const { key, domBatches, changes } of chart.moves) {
      if (key === "Tab") continue;
      assert.equal(domBatches, 1, `Expected one cursor update on ${key}`);
      assert.deepEqual(
        changes.map(([name]) => name).sort(),
        ["aria-valuenow", "aria-valuetext"],
        `Expected one numeric and one spoken value change on ${key}`,
      );
    }
    const repeated = chart.moves.filter((move) => move.readings !== 1);
    assert.deepEqual(repeated, [], "Expected one spoken chart reading per key");
  });

  it(
    "restores the original draft via the tray, then opens the rule session from its notification",
    checkNotificationReturn,
  );

  it("commits and cancels Pinyin before sending the Echo draft once", () =>
    checkPinyin(readEcho));
});
