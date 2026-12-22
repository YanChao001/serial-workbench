import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { browser } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { documentFocused, hostQuery, nativeValue } from "../settings.mjs";
import { openVirtual, sendDraft, setRunInBackground } from "./workbench.mjs";

const directory = join("artifacts", "e2e", "macos-restore");
const target = { label: "main" };
const visible = () => nativeValue("plugin:window|is_visible", target);

async function reopen(hasVisibleWindows) {
  const log = () => readFileSync(join(directory, "native.log"), "utf8");
  const offset = log().length;
  await promisify(execFile)(
    "/usr/bin/swift",
    [
      "e2e/macos-reopen.swift",
      process.env.STARTER_E2E_APP_PID,
      process.env.STARTER_E2E_BINARY,
    ],
    { timeout: 30000 },
  );
  await browser.waitUntil(
    () =>
      log()
        .slice(offset)
        .includes("macOS Reopen visible=" + hasVisibleWindows),
    {
      timeoutMsg: "Missing AppKit Reopen with visible=" + hasVisibleWindows,
    },
  );
}

describe("macOS Reopen", () => {
  it("restores the hidden main window with its original unsent draft", async () => {
    assert.equal(process.platform, "darwin");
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
    const main = await browser.getWindowHandle();
    const { session, read } = await virtualEchoRawProbe();
    const draft = "UNSENT ON MAC";
    await sendDraft().setValue(draft);
    const { runInBackground } = await nativeValue("get_desktop_status");
    try {
      assert.equal((await setRunInBackground(true)).trayAvailable, true);
      assert.equal(await visible(), true);
      await reopen(true);
      assert.deepEqual(await browser.getWindowHandles(), [main]);
      await nativeValue("plugin:window|close", target);
      await browser.waitUntil(async () => !(await visible()));
      await reopen(false);
      await browser.waitUntil(visible, {
        timeoutMsg: "Main window stayed hidden",
      });
      await browser.waitUntil(documentFocused);
      assert.deepEqual(await browser.getWindowHandles(), [main]);
      assert.equal(await sendDraft().getValue(), draft);
      const { session: current } = await virtualEchoRawProbe();
      assert.equal(current.sessionId, session.sessionId);
      assert.equal(current.sessionEpoch, session.sessionEpoch);
      const writes = (await read()).events.filter(
        ({ kind }) => kind === "tx" || kind === "tx_intent",
      );
      assert.deepEqual(writes, []);
      writeFileSync(
        join(directory, "restore.json"),
        JSON.stringify(
          {
            candidate: process.env.GITHUB_SHA,
            arch: process.arch,
            pid: Number(process.env.STARTER_E2E_APP_PID),
            main,
            sessionId: current.sessionId,
            sessionEpoch: current.sessionEpoch,
            writes: writes.length,
          },
          null,
          2,
        ),
        { flag: "wx" },
      );
    } finally {
      if (!(await visible())) await nativeValue("plugin:window|show", target);
      await setRunInBackground(runInBackground);
    }
  });
});
