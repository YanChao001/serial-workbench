import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { browser, $ } from "@wdio/globals";
import { language, navigate, ready } from "../helpers.mjs";
import {
  approveMarketPublisher,
  dialog,
  readMarketInstalled,
  searchMarketRelease,
} from "./marketplace-controls.mjs";
import {
  byText,
  click,
  closePluginDetails,
  dialogButton,
} from "./reference-plugin.mjs";

const dir = process.env.STARTER_E2E_MARKETPLACE_DIR;
const fixture = process.env.SWB_MARKETPLACE_FIXTURE_DIR;

describe("native marketplace", () => {
  it("shows signed rating provenance and installs and upgrades the approved package", async () => {
    const input = JSON.parse(readFileSync(join(fixture, "ready.json"), "utf8"));
    await ready();
    await language("en");
    await navigate("/plugins");
    await click(byText("*[@role='tab']", "Plugin market"));
    await searchMarketRelease("terminal", input.label, input.first.version);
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

    await approveMarketPublisher(input.publisher);

    await searchMarketRelease("terminal", input.label, input.first.version);
    await click(dialogButton("Install 1.0.0"));
    await byText("*", "This release is installed.", dialog).waitForDisplayed();
    const first = await readMarketInstalled(input.first);
    await closePluginDetails();

    writeFileSync(join(fixture, "upgrade"), "", { flag: "wx" });
    const next = join(fixture, "next.json");
    await browser.waitUntil(() => existsSync(next), { timeout: 15000 });
    const expected = JSON.parse(readFileSync(next, "utf8"));
    await searchMarketRelease("terminal", input.label, expected.version);
    await byText("*", "Installed 1.0.0", dialog).waitForDisplayed();
    await click(dialogButton("Upgrade to 1.1.0"));
    await byText("*", "This release is installed.", dialog).waitForDisplayed();
    const second = await readMarketInstalled(expected);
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
