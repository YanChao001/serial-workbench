import assert from "node:assert/strict";
import test from "node:test";
import { chartFixture } from "./chart-focus.fixture.mjs";
import { verifyMacFocus } from "./workbench-focus.mjs";

test("macOS binds bilingual focus, Escape and chart windows to the reopened session", () => {
  const restored = {
    candidate: "abc",
    arch: "arm64",
    pid: 9,
    main: "main",
    sessionId: "virtual",
    sessionEpoch: 3,
    writes: 0,
  };
  const controls = (device, receive, search, draft) =>
    [
      ["Device", device, "AXComboBox"],
      ["Receive", receive, "AXGroup"],
      ["Search", search, "AXTextField"],
      ["Escape", search, "AXButton"],
      ["Draft", draft, "AXTextArea"],
    ].map(([action, name, role]) => ({
      action,
      name,
      role,
      pid: 9,
      hasFocus: true,
    }));
  const chart = {
    pid: restored.pid,
    handle: 1,
    slider: "AXSlider",
    device: "AXComboBox",
  };
  const receipt = {
    ...restored,
    draftPreserved: true,
    composition: {
      started: 1,
      ended: 1,
      suffix: "ã",
      preview: "15 B",
      restored: true,
    },
    chart: chartFixture(chart),
    controls: {
      en: controls("Choose device", "Receive", "Search bytes", "Send draft"),
      "zh-CN": controls("选择设备", "接收", "查找字节", "发送草稿"),
    },
  };
  verifyMacFocus(receipt, restored);
  verifyMacFocus(
    {
      ...receipt,
      composition: {
        ...receipt.composition,
        suffix: "a\u0303",
        preview: "16 B",
      },
    },
    restored,
  );
  for (const change of [
    (r) => delete r.composition,
    (r) => r.composition.started++,
    (r) => r.composition.ended--,
    (r) => (r.composition.suffix = "~a"),
    (r) => (r.composition.preview = "14 B"),
    (r) => (r.composition.restored = false),
    (r) => r.sessionEpoch++,
    (r) => (r.main = "other"),
    (r) => (r.candidate = "other"),
    (r) => (r.draftPreserved = false),
    (r) => r.writes++,
    (r) => delete r.chart,
    (r) => (r.controls.en[0].role = "AXPopUpButton"),
    (r) => (r.chart = chartFixture({ ...chart, pid: restored.pid + 1 })),
    (r) => (r.chart = chartFixture({ ...chart, handle: 3 })),
    (r) => delete r.chart.moves[0].index,
    (r) => delete r.chart.moves[0].text,
    (r) => (r.chart.moves[0].text = "Frame 1 · sample 41 V"),
    (r) => r.chart.background.after.handle++,
    (r) => r.controls.en[0].pid++,
    (r) => (r.controls.en[1].hasFocus = false),
    (r) => (r.controls.en[3].role = "AXTextField"),
    (r) => (r.controls["zh-CN"][2].name = "Search bytes"),
    (r) => r.controls["zh-CN"].pop(),
    (r) => r.controls.en.reverse(),
  ]) {
    const broken = structuredClone(receipt);
    change(broken);
    assert.throws(
      () => verifyMacFocus(broken, restored),
      assert.AssertionError,
    );
  }
});
