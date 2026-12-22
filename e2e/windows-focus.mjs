import assert from "node:assert/strict";

export const focusPath = [
  {
    action: "ZoomDevice",
    selector: ".workbench-device-select",
    role: "ControlType.ComboBox",
    en: "Choose device",
    "zh-CN": "选择设备",
  },
  {
    action: "ZoomReceive",
    selector: '[data-panel-id="terminal"] [role="log"]:not([hidden])',
    role: "ControlType.Group",
    en: "Receive",
    "zh-CN": "接收",
  },
  {
    action: "ZoomSearch",
    selector: "input.workbench-search",
    role: "ControlType.Edit",
    en: "Search bytes",
    "zh-CN": "查找字节",
  },
  {
    action: "ZoomDraft",
    selector: "textarea.workbench-draft",
    role: "ControlType.Edit",
    en: "Send draft",
    "zh-CN": "发送草稿",
  },
];

export function verifyWindowsFocus(receipt, candidate, owner) {
  assert.equal(receipt.candidate, candidate);
  assert.ok(owner.pid > 0 && owner.handle > 0);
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
