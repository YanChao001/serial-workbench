import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, browser } from "@wdio/globals";
import {
  checkGlobalSendRaw,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { protocolLearningNativeLocators } from "../protocol-learning-native-locators.ts";
import { hostQuery } from "../settings.mjs";
import {
  approveMarketPublisher,
  dialog,
  readMarketInstalled,
  searchMarketRelease,
} from "./marketplace-controls.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import {
  byText,
  click,
  closePluginDetails,
  dialogButton,
  showPluginDetails,
  trustAndEnablePlugin,
} from "./reference-plugin.mjs";
import { openTool, openVirtual, sendDraft } from "./workbench.mjs";

const marketPackage = "swb.market.protocol-learning";
const previousPackage = "swb.builtin.protocol-learning";
const sampleBytes = Buffer.from("A5F1037EA5F1057EA5F1087E", "hex");
const proposedName = "protocol-draft.json";

describe("native protocol learning", () => {
  it("installs the signed market package and saves only the confirmed draft", async () => {
    const fixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;
    const output = process.env.STARTER_E2E_MARKETPLACE_DIR;
    const input = JSON.parse(readFileSync(join(fixture, "ready.json"), "utf8"));
    assert.equal(input.first.packageId, marketPackage);
    await ready();
    await language("en");
    await navigate("/plugins");
    const { value: before } = await hostQuery(
      "node.packages.list",
      "host",
      undefined,
      { pageSize: "100" },
    );
    assert.ok(
      !before.packages.some(
        ({ id }) => id === marketPackage || id === previousPackage,
      ),
    );
    await click(byText("*[@role='tab']", "Plugin market"));
    const query = "Protocol Learning";
    const installLabel = `Install ${input.first.version}`;
    await searchMarketRelease(query, input.label, input.first.version);
    assert.equal(await dialogButton(installLabel).isEnabled(), false);
    await approveMarketPublisher(input.publisher);
    await searchMarketRelease(query, input.label, input.first.version);
    await click(dialogButton(installLabel));
    await byText("*", "This release is installed.", dialog).waitForDisplayed();
    const installed = await readMarketInstalled(input.first);
    await closePluginDetails();
    await click(byText("*[@role='tab']", "Installed"));
    await showPluginDetails(input.label);
    await trustAndEnablePlugin({ opensView: false });
    await browser.waitUntil(async () => {
      const { value } = await hostQuery(
        "node.packages.runtime",
        "host",
        undefined,
        { id: marketPackage },
      );
      assert.notEqual(value.phase, "failed", JSON.stringify(value.error));
      return (
        value.phase === "active" &&
        value.archiveSha256 === installed.archiveSha256
      );
    });
    await closePluginDetails();

    await navigate("/");
    await openVirtual();
    const { read } = await virtualEchoRawProbe();
    await click(
      byText("*[@role='radio']", "HEX", "//*[@data-panel-id='send']"),
    );
    await sendDraft().setValue(
      sampleBytes.toString("hex").match(/../g).join(" "),
    );
    await click($("button[aria-label='Send']"));
    await browser.waitUntil(async () =>
      rawRxBytes(await read()).equals(sampleBytes),
    );
    checkGlobalSendRaw(await read(), sampleBytes);
    await openTool("Protocol framing");
    const length = $(
      `${dialog}//input[@id=${dialog}//label[normalize-space()='Frame length (bytes)']/@for] | ${dialog}//label[normalize-space()='Frame length (bytes)']//input`,
    );
    await length.waitForDisplayed();
    await length.setValue("4");
    await click(dialogButton("Scan frames"));
    await click(byText("summary", "Protocol learning", dialog));
    const group = `${dialog}//fieldset[./legend[normalize-space()='Capture samples']]`;
    await browser.waitUntil(
      async () => (await $$(`${group}//input[@type='checkbox']`)).length === 3,
      { timeoutMsg: "The framing panel did not offer all three samples" },
    );
    const samples = await $$(`${group}//input[@type='checkbox']`);
    for (const sample of samples) {
      await click(sample);
      assert.equal(await sample.isSelected(), true);
    }
    await click(dialogButton("Analyze selected frames"));
    await byText(
      "*",
      "3 distinct samples · 0 duplicates",
      dialog,
    ).waitForDisplayed();
    await browser.waitUntil(
      async () =>
        (await $$(protocolLearningNativeLocators.evidence)).length === 3,
      {
        timeoutMsg:
          "The sample evidence did not show A5F1 for all three frames",
      },
    );
    await click($(protocolLearningNativeLocators.edit));
    const editor = $(protocolLearningNativeLocators.editor);
    await editor.waitForDisplayed();
    const original = await editor.getValue();
    const draft = original.replace("constant_0", "serial_header");
    assert.notEqual(draft, original);
    const decoded = JSON.parse(draft);
    assert.equal(decoded.version, "1");
    assert.equal(decoded.byteLength, 4);
    assert.ok(decoded.fields.some(({ name }) => name === "serial_header"));
    await editor.setValue(draft);
    assert.equal(await editor.getValue(), draft);

    const savedPath = join(output, "learning-saved.json");
    const saveButton = $(protocolLearningNativeLocators.save);
    assert.equal(existsSync(savedPath), false);
    const cancel = await selectNativeFile(saveButton, "Cancel", "");
    await $(protocolLearningNativeLocators.cancelled).waitForDisplayed();
    assert.equal(await editor.getValue(), draft);
    assert.equal(existsSync(savedPath), false);
    const save = await selectNativeFile(
      saveButton,
      "Save",
      savedPath,
      proposedName,
    );
    await $(protocolLearningNativeLocators.saved).waitForDisplayed();
    const bytes = readFileSync(savedPath);
    assert.deepEqual(bytes, Buffer.from(draft, "utf8"));
    checkGlobalSendRaw(await read(), sampleBytes);
    await browser.saveScreenshot(join(output, "native-protocol-learning.png"));
    writeFileSync(
      join(output, "protocol-learning-desktop-receipt.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: nativeFilePickerPlatform,
          installed,
          unapprovedPublisherBlocked: true,
          freshWithoutPreset: true,
          sampleHex: sampleBytes.toString("hex"),
          sampleCount: samples.length,
          evidenceHex: "A5F1",
          cancelledWithoutWrite: true,
          cancel,
          save,
          draftSha256: createHash("sha256").update(bytes).digest("hex"),
          draftBytes: bytes.length,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  });
});
