import assert from "node:assert/strict";

import { verifyChartFocus } from "./chart-focus.mjs";
import { focusPath as controls } from "./workbench-focus.mjs";
export const focusPath = controls.map((step) => ({
  ...step,
  action: "Zoom" + step.action,
}));

export function verifyWindowsFocus(receipt, candidate, owner) {
  assert.equal(receipt.candidate, candidate);
  assert.ok(owner.pid > 0 && owner.handle > 0);
  verifyChartFocus(receipt.chart, {
    pid: owner.pid,
    handle: owner.handle,
    slider: "ControlType.Slider",
    device: "ControlType.ComboBox",
  });
  assert.equal(receipt.writes, 0);
  assert.ok(receipt.sessionId && receipt.sessionEpoch);
  assert.equal(receipt.draftPreserved, true);
  for (const locale of ["en", "zh-CN"]) {
    assert.deepEqual(
      receipt.controls[locale],
      focusPath.map((step) => ({
        action: step.action,
        pid: owner.pid,
        handle: owner.handle,
        name: step[locale],
        role: step.role,
        hasFocus: true,
      })),
    );
  }
}
