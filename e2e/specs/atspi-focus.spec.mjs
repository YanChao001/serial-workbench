import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $ } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { focusMainWindow, hostQuery } from "../settings.mjs";
import { openVirtual } from "./workbench.mjs";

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

async function checkFocus(names) {
  await focusMainWindow();
  const controls = [];
  for (const [index, [key, selector, roles]] of steps.entries()) {
    const name = names[index];
    const { stdout } = await execute(
      "/usr/bin/python3",
      ["-B", "e2e/atspi-focus.py", process.env.STARTER_E2E_APP_PID, key, name],
      { timeout: 15000 },
    );
    const control = JSON.parse(stdout);
    assert.equal(control.name, name);
    assert.ok(roles.includes(control.role), JSON.stringify(control));
    const element = $(selector);
    await element.waitForDisplayed();
    assert.ok(await element.isFocused(), key + " should focus " + selector);
    controls.push(control);
  }
  return controls;
}

describe("Linux native accessibility", () => {
  it("exposes keyboard focus in both languages without sending the draft", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    await ready();
    await language("en");
    await navigate("/");
    const devices = await hostQuery("device.list", "host");
    assert.equal(devices.kind, "devices");
    assert.ok(
      !devices.value.devices.some((d) => d.fingerprint.transport === "serial"),
    );
    await openVirtual();
    const { session, read } = await virtualEchoRawProbe();
    const draft = () => $("textarea.workbench-draft");
    const original = "UNSENT";
    await draft().setValue(original);
    const controls = await checkFocus([
      "Choose device",
      "Receive",
      "Search bytes",
      "Send draft",
    ]);
    assert.equal(await draft().getValue(), original);
    await language("zh-CN");
    await navigate("/");
    await draft().waitForDisplayed();
    const zhControls = await checkFocus([
      "选择设备",
      "接收",
      "查找字节",
      "发送草稿",
    ]);
    assert.equal(await draft().getValue(), original);
    const current = await virtualEchoRawProbe();
    assert.equal(current.session.sessionId, session.sessionId);
    assert.equal(current.session.sessionEpoch, session.sessionEpoch);
    const writes = (await read()).events.filter(
      ({ kind }) => kind === "tx_intent" || kind === "tx",
    ).length;
    assert.equal(writes, 0);
    writeFileSync(
      join(process.env.STARTER_E2E_ATSPI_DIR, "atspi-focus.json"),
      JSON.stringify(
        { candidate: process.env.GITHUB_SHA, controls, zhControls, writes },
        null,
        2,
      ),
    );
  });
});
