import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { browser } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { openVirtual, sendDraft } from "./workbench.mjs";

function sway(type, ...args) {
  return JSON.parse(
    execFileSync("swaymsg", ["-r", "-t", type, ...args], {
      encoding: "utf8",
      timeout: 5000,
    }),
  );
}

function findWindow(node, pid) {
  if (node.pid === pid) return node;
  for (const child of [...node.nodes, ...node.floating_nodes]) {
    const found = findWindow(child, pid);
    if (found) return found;
  }
}

async function measure(pid, output) {
  const outputs = sway("get_outputs").filter((o) => o.active);
  const screen = outputs.find((o) => o.name === output);
  const root = sway("get_tree").nodes.find((node) => node.name === output);
  const view = root && findWindow(root, pid);
  const windowState = await browser.execute(async () => {
    const api = window.__TAURI__.window;
    const win = api.getCurrentWindow();
    const [inner, scale, monitors] = await Promise.all([
      win.innerSize(),
      win.scaleFactor(),
      api.availableMonitors(),
    ]);
    return {
      inner,
      scale,
      monitors: monitors.map((m) => m.scaleFactor).sort(),
      width: innerWidth,
      height: innerHeight,
      ratio: devicePixelRatio,
    };
  });
  return {
    ...windowState,
    outputs: outputs.length,
    output,
    screen: screen?.rect,
    outputScale: screen?.scale,
    id: view?.id,
    visible: view?.visible,
    rect: view?.rect,
  };
}

describe("Wayland mixed DPI", () => {
  it("keeps the same window, session and unsent draft after losing the 2x display", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    assert.equal(process.env.SWB_E2E_DISPLAYS, "1");
    assert.ok(!process.env.DISPLAY);
    const pid = Number(process.env.STARTER_E2E_APP_PID);
    assert.ok(pid > 0);
    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const { session, read } = await virtualEchoRawProbe();
    const draft = "DO NOT SEND · 1x → 2x → 1x";
    await sendDraft().setValue(draft);
    const stages = [];
    const record = async (output, scale, outputs) => {
      let last;
      try {
        await browser.waitUntil(
          async () => {
            last = await measure(pid, output);
            return (
              last.id &&
              last.visible &&
              last.scale === scale &&
              last.ratio === scale &&
              last.outputScale === scale &&
              last.outputs === outputs &&
              last.monitors.length === outputs
            );
          },
          { timeout: 12000, interval: 250 },
        );
        // 等待布局轮询和尺寸事件结束，再检查最终状态。
        await browser.pause(1800);
        last = await measure(pid, output);
        const { screen, rect, inner, width, height } = last;
        assert.ok(last.visible && last.id > 0);
        assert.deepEqual(
          [last.scale, last.ratio, last.outputScale, last.outputs],
          [scale, scale, scale, outputs],
        );
        assert.deepEqual(last.monitors, outputs === 2 ? [1, 2] : [1]);
        assert.ok(
          rect.x >= screen.x &&
            rect.y >= screen.y &&
            rect.x + rect.width <= screen.x + screen.width &&
            rect.y + rect.height <= screen.y + screen.height,
        );
        assert.deepEqual(
          [inner.width, inner.height],
          [width * scale, height * scale],
        );
        assert.ok(width > 0 && height > 0);
        if (stages.length) {
          const first = stages[0];
          assert.deepEqual(
            [last.id, width, height],
            [first.id, first.width, first.height],
          );
        }
        assert.equal(await sendDraft().getValue(), draft);
        const { session: current } = await virtualEchoRawProbe();
        assert.equal(current.sessionId, session.sessionId);
        assert.equal(current.sessionEpoch, session.sessionEpoch);
        stages.push(last);
      } finally {
        console.log("Wayland display", output, JSON.stringify(last));
      }
    };
    await record("HEADLESS-1", 1, 2);
    const target = "[con_id=" + stages[0].id + "]";
    sway("command", target + " move container to output HEADLESS-2, focus");
    await record("HEADLESS-2", 2, 2);
    sway("command", "output HEADLESS-2 disable");
    await record("HEADLESS-1", 1, 1);
    const writes = (await read()).events.filter(
      ({ kind }) => kind === "tx" || kind === "tx_intent",
    );
    assert.deepEqual(writes, []);
    writeFileSync(
      join(process.env.STARTER_E2E_DISPLAYS_DIR, "screens.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          pid,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
          stages,
          draftPreserved: true,
          writes: writes.length,
        },
        null,
        2,
      ),
    );
  });
});
