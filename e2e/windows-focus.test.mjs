import assert from "node:assert/strict";
import test from "node:test";
import { verifyWindowsFocus } from "./windows-focus.mjs";

test("Windows focus requires ordered bilingual controls in the original window with no writes", () => {
  const owner = { pid: 12, handle: 39 };
  const candidate = "b".repeat(40);
  const controls = (device, receive, search, draft) =>
    [
      ["ZoomDevice", device, "ComboBox"],
      ["ZoomReceive", receive, "Group"],
      ["ZoomSearch", search, "Edit"],
      ["ZoomDraft", draft, "Edit"],
    ].map(([action, name, role]) => ({
      ...owner,
      action,
      name,
      role: "ControlType." + role,
      hasFocus: true,
    }));
  const receipt = {
    candidate,
    sessionId: "echo",
    sessionEpoch: "1",
    writes: 0,
    draftPreserved: true,
    controls: {
      en: controls("Choose device", "Receive", "Search bytes", "Send draft"),
      "zh-CN": controls("选择设备", "接收", "查找字节", "发送草稿"),
    },
  };
  verifyWindowsFocus(receipt, candidate, owner);
  for (const change of [
    (r) => {
      r.candidate = "stale";
    },
    (r) => {
      r.draftPreserved = false;
    },
    (r) => {
      r.writes = 1;
    },
    (r) => {
      r.controls.en.pop();
    },
    (r) => {
      r.controls.en.reverse();
    },
    (r) => {
      r.controls["zh-CN"][0].name = "Choose device";
    },
    (r) => {
      r.controls.en[1].hasFocus = false;
    },
    (r) => {
      r.controls.en[2].handle++;
    },
    (r) => {
      r.controls.en[3].pid++;
    },
    (r) => {
      r.controls.en[0].role = "ControlType.Button";
    },
  ]) {
    const broken = structuredClone(receipt);
    change(broken);
    assert.throws(
      () => verifyWindowsFocus(broken, candidate, owner),
      assert.AssertionError,
    );
  }
});
