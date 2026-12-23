import assert from "node:assert/strict";
import { checkVirtualPinyin } from "./linux-pinyin.mjs";

describe("Linux Fcitx input", () => {
  it("anchors the popup to the draft and sends only after composition", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    assert.equal(
      process.env.GTK_IM_MODULE,
      process.env.STARTER_E2E_PHASE === "sway-fcitx" ? "wayland" : "fcitx",
    );
    assert.match(process.env.SWB_E2E_FCITX_PID, /^[1-9]\d*$/);
    await checkVirtualPinyin();
  });
});
