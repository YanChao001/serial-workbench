import assert from "node:assert/strict";
import { $ } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery } from "../settings.mjs";
import { checkPinyin } from "./linux-pinyin.mjs";
import { openVirtual } from "./workbench.mjs";

describe("Linux Fcitx input", () => {
  it("anchors the popup to the draft and sends only after composition", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    assert.equal(process.env.GTK_IM_MODULE, "fcitx");
    assert.match(process.env.SWB_E2E_FCITX_PID, /^[1-9]\d*$/);
    await ready();
    await language("en");
    await navigate("/");
    const devices = await hostQuery("device.list", "host");
    assert.equal(devices.kind, "devices");
    assert.ok(
      !devices.value.devices.some((d) => d.fingerprint.transport === "serial"),
    );
    await openVirtual();
    const { read } = await virtualEchoRawProbe();
    await $("textarea.workbench-draft").setValue("UNSENT");
    await checkPinyin(read);
  });
});
