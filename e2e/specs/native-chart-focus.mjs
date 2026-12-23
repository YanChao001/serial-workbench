import assert from "node:assert/strict";
import { $, browser } from "@wdio/globals";
import { values } from "../chart-focus.mjs";
import { activateWindow, hostQuery } from "../settings.mjs";
import {
  checkFrame,
  inSecondary,
  slider,
  waitForSamples,
  withChartSamples,
} from "./chart-samples.mjs";
import { click } from "./reference-plugin.mjs";

export async function checkNativeChartFocus(observe, press) {
  assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
  const devices = await hostQuery("device.list", "host");
  assert.equal(devices.kind, "devices");
  assert.ok(
    !devices.value.devices.some((d) => d.fingerprint.transport === "serial"),
  );
  const tcp = devices.value.devices.filter(
    (device) =>
      device.driver === "swb.builtin.tcp" &&
      device.systemName === "swb.builtin.tcp.transport",
  );
  assert.equal(tcp.length, 1);
  const { deviceId } = tcp[0];
  const tab = await $(
    ".workbench-tablist [role=tab][aria-selected=true]",
  ).getAttribute("id");
  assert.ok(tab);
  const chart = await withChartSamples(deviceId, async (peer) => {
    const moves = [];
    async function capture(action, frame) {
      await browser.waitUntil(
        async () =>
          (await slider().isFocused()) &&
          (await slider().getAttribute("aria-valuenow")) === String(frame - 1),
        {
          timeoutMsg:
            "Expected chart cursor at frame " + frame + " after " + action,
        },
      );
      await checkFrame(frame);
      moves.push({ action, ...(await observe("main", "Frame cursor")) });
    }
    async function move(key, frame) {
      await press(key);
      await capture(key, frame);
    }

    // 仅在起点设置 DOM 焦点。切窗回来必须由工作台自己保留原帧和焦点。
    await browser.execute((node) => node.focus(), await slider());
    await capture("focus", 3);
    for (const count of [4, 5]) {
      await peer.write(Buffer.from([values[count - 1]]));
      await waitForSamples(count);
      await capture("rx" + count, 3);
    }
    for (let i = 0; i < 3; i++) {
      await move("Home", 1);
      await move("ArrowRight", 2);
      await move("End", 5);
      await move("ArrowLeft", 4);
    }
    const background = await inSecondary(
      deviceId,
      peer,
      async ({ main, selector, receiveLast }) => {
        await press("F4");
        await browser.waitUntil(() => selector.isFocused());
        const before = await observe("secondary", "Choose device");
        const rx = await receiveLast();
        const after = await observe("secondary", "Choose device");
        assert.ok(await selector.isFocused());
        await activateWindow(main, "main");
        await waitForSamples(values.length);
        await capture("return", 4);
        await move("End", values.length);
        return { before, after, rx };
      },
    );
    return { moves, background, peerBytes: peer.received() };
  });
  await click($("[role=tab][id=" + JSON.stringify(tab) + "]"));
  return chart;
}
