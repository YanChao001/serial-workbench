import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { browser } from "@wdio/globals";
import { values, reading } from "../chart-focus.mjs";
import {
  checkFrame,
  inSecondary,
  slider,
  waitForSamples,
  withChartSamples,
  focusPause,
} from "./chart-samples.mjs";

async function sampleInBackground(deviceId, peer, drive, primary, onReturn) {
  return inSecondary(
    deviceId,
    peer,
    async ({ main, selector, receiveLast }) => {
      const focus = await drive("F4", "Choose device");
      assert.notEqual(focus.window, primary);
      assert.ok(await selector.isFocused());

      const offset = statSync(process.env.SWB_E2E_ORCA_LOG).size;
      const received = await receiveLast();
      const quiet = await drive("observe", focus.name, String(offset));
      assert.equal(quiet.window, focus.window);
      assert.equal(quiet.utterances, 0);
      assert.ok(await selector.isFocused());
      // 保持两窗同时存在，避免销毁次窗口干扰读屏器切换活动上下文。
      const returned = await drive("alt+Tab", "Frame cursor", primary);
      assert.equal(returned.window, primary);
      assert.equal(returned.role, "slider");
      await browser.switchToWindow(main);
      try {
        await onReturn();
      } catch (error) {
        console.error("Orca after Alt+Tab", returned.focusTrace);
        throw error;
      }
      return { focus, returned, rx: received, utterances: quiet.utterances };
    },
  );
}

export function chartSpeech(deviceId, drive) {
  return withChartSamples(deviceId, async (peer) => {
    await focusPause();
    const moves = [];
    async function move(key, frame) {
      await browser.execute(
        (node) => {
          const changes = [];
          let batches = 0;
          const observer = new MutationObserver((records) => {
            batches++;
            for (const record of records) {
              changes.push([
                record.attributeName,
                record.oldValue,
                node.getAttribute(record.attributeName),
              ]);
            }
          });
          observer.observe(node, {
            attributeOldValue: true,
            attributeFilter: ["aria-valuenow", "aria-valuetext"],
          });
          window.finishCursorObservation = () => {
            observer.disconnect();
            delete window.finishCursorObservation;
            return { changes, batches };
          };
        },
        await slider(),
      );
      let control, observation;
      try {
        control = await drive(key, "Frame cursor", reading(frame));
      } finally {
        observation = await browser.execute(() =>
          window.finishCursorObservation(),
        );
        if (!control) console.error("Missing cursor speech", key, observation);
      }
      control.changes = observation.changes;
      control.domBatches = observation.batches;
      if (control.readings !== 1)
        console.error("Orca cursor", JSON.stringify(control));
      assert.equal(control.role, "slider");
      await checkFrame(frame);
      moves.push(control);
    }
    await move("Tab", 3);
    const offset = statSync(process.env.SWB_E2E_ORCA_LOG).size;
    for (const count of [4, 5]) {
      await peer.write(Buffer.from([values[count - 1]]));
      await waitForSamples(count);
      await checkFrame(3);
    }
    const quiet = await drive("observe", "Frame cursor", String(offset));
    assert.equal(quiet.role, "slider");
    assert.equal(quiet.utterances, 0);
    // 同一个焦点连续往返，收集每次按键对应的属性、系统通知和实际读数。
    for (let round = 0; round < 3; round++) {
      await move("Home", 1);
      await move("Right", 2);
      await move("End", 5);
      await move("Left", 4);
    }
    const primary = quiet.window;
    const background = await sampleInBackground(
      deviceId,
      peer,
      drive,
      primary,
      async () => {
        await waitForSamples(values.length);
        await checkFrame(4);
        await move("End", values.length);
      },
    );
    assert.ok(moves.every(({ window }) => window === primary));
    return {
      moves,
      background,
      whileReceiving: quiet.utterances,
    };
  });
}
