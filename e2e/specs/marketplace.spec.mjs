import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browser, $ } from "@wdio/globals";
import { Key } from "webdriverio";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery } from "../settings.mjs";
import {
  byText,
  button,
  click,
  closePluginDetails,
  dialogButton,
} from "./reference-plugin.mjs";

const dir = process.env.STARTER_E2E_MARKETPLACE_DIR;
const fixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;
const dialog = "//*[@role='dialog']";
const market =
  "//section[@aria-labelledby and ./h3[normalize-space()='Plugin market']]";

async function search(label, version) {
  const input = $("input[type='search'][aria-label='Search plugins']");
  await input.waitForDisplayed();
  await input.setValue("terminal");
  await input.keys(Key.Enter);
  const card = $(
    `${market}//button[.//*[normalize-space()=${JSON.stringify(label)}] and .//*[normalize-space()=${JSON.stringify(version)}]]`,
  );
  await click(card);
  await byText(
    "*[@data-slot='dialog-title']",
    label,
    dialog,
  ).waitForDisplayed();
}

async function readInstalled(expected) {
  const { value } = await hostQuery("node.packages.list", "host", undefined, {
    pageSize: "100",
  });
  const installed = value.packages.find(({ id }) => id === expected.packageId);
  assert.ok(installed, "The Host did not record the selected market package");
  assert.equal(installed.version, expected.version);
  assert.equal(installed.archiveSha256, expected.archiveSha256);
  assert.equal(installed.sourceVerified, true);
  assert.equal(installed.enabled, false);
  return {
    revision: value.revision,
    version: installed.version,
    archiveSha256: installed.archiveSha256,
  };
}

describe("native marketplace", () => {
  it("shows signed rating provenance and installs and upgrades the approved package", async () => {
    const input = JSON.parse(readFileSync(join(fixture, "ready.json"), "utf8"));
    await ready();
    await language("en");
    await navigate("/plugins");
    await click(byText("*[@role='tab']", "Plugin market"));
    await search(input.label, input.first.version);
    await byText("*", "4.25 / 5 (12)", dialog).waitForDisplayed();
    const observedAt = await $("[role='dialog'] time").getAttribute("datetime");
    assert.ok(
      Number.isFinite(Date.parse(observedAt)),
      "Missing signed rating date",
    );
    await dialogButton("View discussion").waitForDisplayed();
    await byText(
      "*",
      "Trust this exact publisher key in Manage sources before installing.",
      dialog,
    ).waitForDisplayed();
    assert.equal(await dialogButton("Install 1.0.0").isEnabled(), false);

    await closePluginDetails();
    await click(button("Manage sources"));
    const field = (name) => $(`[role='dialog'] input[id$='-${name}']`);
    await field("source").setValue(input.publisher.source);
    await field("key").setValue(input.publisher.keyId);
    await field("public").setValue(input.publisher.publicKeyHex);
    await click(button("Add source"));
    await click(dialogButton("Trust this source"));
    await byText("*", input.publisher.source, dialog).waitForDisplayed();
    await closePluginDetails();

    await search(input.label, input.first.version);
    await click(dialogButton("Install 1.0.0"));
    await byText("*", "This release is installed.", dialog).waitForDisplayed();
    const first = await readInstalled(input.first);
    await closePluginDetails();

    writeFileSync(join(fixture, "upgrade"), "", { flag: "wx" });
    const next = join(fixture, "next.json");
    await browser.waitUntil(() => existsSync(next), { timeout: 15000 });
    const expected = JSON.parse(readFileSync(next, "utf8"));
    await search(input.label, expected.version);
    await byText("*", "Installed 1.0.0", dialog).waitForDisplayed();
    await click(dialogButton("Install 1.1.0"));
    await byText("*", "This release is installed.", dialog).waitForDisplayed();
    const second = await readInstalled(expected);
    assert.ok(BigInt(second.revision) > BigInt(first.revision));
    await browser.saveScreenshot(join(dir, "marketplace-upgraded.png"));
    writeFileSync(
      join(dir, "marketplace-desktop-receipt.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          unapprovedPublisherBlocked: true,
          ratingObservedAt: observedAt,
          installed: [first, second],
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  });
});
