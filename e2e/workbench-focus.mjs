import assert from "node:assert/strict";
import { verifyChartFocus } from "./chart-focus.mjs";

export const focusPath = [
  {
    action: "Device",
    selector: ".workbench-device-select",
    role: "ControlType.ComboBox",
    mac: ["AXComboBox", "AXPopUpButton"],
    en: "Choose device",
    "zh-CN": "选择设备",
  },
  {
    action: "Receive",
    selector: '[data-panel-id="terminal"] [role="log"]:not([hidden])',
    role: "ControlType.Group",
    mac: ["AXGroup"],
    en: "Receive",
    "zh-CN": "接收",
  },
  {
    action: "Search",
    selector: "input.workbench-search",
    role: "ControlType.Edit",
    mac: ["AXTextField"],
    en: "Search bytes",
    "zh-CN": "查找字节",
  },
  {
    action: "Draft",
    selector: "textarea.workbench-draft",
    role: "ControlType.Edit",
    mac: ["AXTextArea"],
    en: "Send draft",
    "zh-CN": "发送草稿",
  },
];

const [device, receive, search, draft] = focusPath;
export const macDraft = "UNSENT ON MAC";
export const macFocusPath = [
  device,
  receive,
  search,
  {
    ...search,
    action: "Escape",
    selector: "button[aria-keyshortcuts]",
    mac: ["AXButton"],
  },
  draft,
];

export function verifyMacFocus(receipt, restored) {
  for (const key of [
    "candidate",
    "arch",
    "pid",
    "main",
    "sessionId",
    "sessionEpoch",
  ]) {
    assert.ok(restored[key], key);
    assert.equal(receipt[key], restored[key], key);
  }
  assert.equal(receipt.writes, 0);
  assert.equal(receipt.draftPreserved, true);
  for (const locale of ["en", "zh-CN"]) {
    const controls = receipt.controls[locale];
    assert.equal(controls.length, macFocusPath.length);
    for (const [i, step] of macFocusPath.entries()) {
      const { role, ...control } = controls[i];
      assert.ok(step.mac.includes(role), step.action + " received " + role);
      assert.deepEqual(control, {
        pid: restored.pid,
        action: step.action,
        name: step[locale],
        hasFocus: true,
      });
    }
  }
  const suffix = receipt.composition?.suffix;
  assert.ok(suffix === "ã" || suffix === "a\u0303");
  assert.deepEqual(receipt.composition, {
    started: 1,
    ended: 1,
    suffix,
    preview: Buffer.byteLength(macDraft + suffix) + " B",
    restored: true,
  });
  verifyChartFocus(receipt.chart, {
    pid: restored.pid,
    handle: 1,
    slider: "AXSlider",
    device: receipt.controls.en[0].role,
  });
}
