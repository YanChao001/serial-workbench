import assert from "node:assert/strict";
import test from "node:test";
import { chartFixture } from "./chart-focus.fixture.mjs";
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
    chart: chartFixture({
      ...owner,
      slider: "ControlType.Slider",
      device: "ControlType.ComboBox",
    }),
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
  receipt.chart.moves[0].text = "Frame 3 · sample 71 V";
  receipt.chart.moves[0].index = null;
  verifyWindowsFocus(receipt, candidate, owner);
  for (const change of [
    (r) => {
      delete r.chart;
    },
    (r) => {
      r.chart.moves[0].text = "";
    },
    (r) => {
      r.chart.moves[0].text = "Frame 3 · sample 82 V";
    },
    (r) => {
      r.chart.moves[1].index++;
    },
    (r) => {
      r.chart.moves.at(-2).index = 5;
    },
    (r) => {
      r.chart.moves.at(-1).handle++;
    },
    (r) => {
      r.chart.moves.pop();
    },
    (r) => {
      r.chart.moves[2].hasFocus = false;
    },
    (r) => {
      r.chart.background.before.handle = owner.handle;
      r.chart.background.after.handle = owner.handle;
    },
    (r) => {
      r.chart.background.after.pid++;
    },
    (r) => {
      r.chart.background.rx = [];
    },
    (r) => {
      r.chart.rx.pop();
    },
    (r) => {
      r.chart.peerBytes++;
    },
    (r) => {
      r.chart.writes++;
    },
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
