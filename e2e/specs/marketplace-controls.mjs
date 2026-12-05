import assert from "node:assert/strict";
import { $ } from "@wdio/globals";
import { hostQuery } from "../settings.mjs";
import {
  byText,
  button,
  click,
  closePluginDetails,
  dialogButton,
} from "./reference-plugin.mjs";

export const dialog = "//*[@role='dialog']";
const market =
  "//section[@aria-labelledby and ./h3[normalize-space()='Plugin market']]";

export async function searchMarketRelease(query, label, version) {
  const input = $("input[type='search'][aria-label='Search plugins']");
  await input.waitForDisplayed();
  await input.setValue(query);
  await click($("form[role='search'] button[type='submit']"));
  await click(
    $(
      `${market}//button[.//*[normalize-space()=${JSON.stringify(label)}] and .//*[normalize-space()=${JSON.stringify(version)}]]`,
    ),
  );
  await byText(
    "*[@data-slot='dialog-title']",
    label,
    dialog,
  ).waitForDisplayed();
}

export async function approveMarketPublisher(publisher) {
  await closePluginDetails();
  await click(button("Manage sources"));
  const field = (name) => $(`[role='dialog'] input[id$='-${name}']`);
  await field("source").setValue(publisher.source);
  await field("key").setValue(publisher.keyId);
  await field("public").setValue(publisher.publicKeyHex);
  await click(button("Add source"));
  await click(dialogButton("Trust this source"));
  await byText("*", publisher.source, dialog).waitForDisplayed();
  await closePluginDetails();
}

export async function readMarketInstalled(expected) {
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
