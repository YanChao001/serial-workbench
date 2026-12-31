import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { browser, $ } from "@wdio/globals";
import { navigate } from "../helpers.mjs";
import { nativeValue } from "../settings.mjs";
import { hostRetry, listRetry } from "../plugin-recovery-locators.ts";

const execute = promisify(execFile);

export async function selectWindowsFile(
  element,
  action,
  path,
  suggestedName,
  activate = click,
) {
  const pid = Number(process.env.STARTER_E2E_APP_PID);
  assert.ok(
    Number.isSafeInteger(pid) && pid > 0,
    "Missing owned application PID",
  );
  const args = [String(pid), action, path];
  if (suggestedName) args.push(suggestedName);
  const [{ stdout }] = await Promise.all([
    execute(process.env.SWB_E2E_WINDOWS_PICKER_BIN, args, {
      timeout: 30000,
      windowsHide: true,
    }).catch((error) => {
      throw new Error(
        `Native ${action} picker failed (exit=${error.code}, signal=${error.signal}, killed=${error.killed}): ${error.message}`,
        { cause: error },
      );
    }),
    activate(element),
  ]);
  const evidence = JSON.parse(stdout);
  assert.equal(evidence.action, action);
  assert.equal(evidence.applicationPid, pid);
  assert.equal(evidence.path, path);
  if (action === "Folder" || action === "OpenForSave")
    assert.ok(evidence.returnedFocus || evidence.openedNext);
  else assert.equal(evidence.returnedFocus, true);
  if (action === "Folder") assert.equal(evidence.confirmation, "select-folder");
  if (action === "Replace") assert.equal(evidence.replaceConfirmed, true);
  return evidence;
}

export function byText(tag, text, within = "") {
  return $(`${within}//${tag}[normalize-space()=${JSON.stringify(text)}]`);
}

export async function click(element) {
  await element.waitForDisplayed();
  await element.waitForEnabled();
  await element.click();
}

export const button = (text) => byText("button", text);
export const dialogButton = (text) =>
  byText("button", text, "//*[@role='dialog']");

export async function revealPlugin(view) {
  // A fully occluded WKWebView suspends pulls until visibilitychange.
  if (process.platform === "darwin")
    await nativeValue("plugin:window|set_focus", { label: view });
}

export async function closePluginDetails() {
  if (
    !(await browser.execute(() =>
      globalThis.location.hash.startsWith("#/plugins"),
    ))
  )
    return;
  const dialog = $("[role='dialog']");
  if (await dialog.isDisplayed()) {
    await click(dialog.$("[data-slot='dialog-close']"));
    await dialog.waitForDisplayed({ reverse: true });
  }
}

export async function showPluginDetails(name) {
  const heading = byText(
    "*[@data-slot='dialog-title']",
    name,
    "//*[@role='dialog']",
  );
  if (await heading.isDisplayed()) return;
  await closePluginDetails();
  await navigate("/plugins");
  const card = $(
    `//button[@aria-haspopup='dialog' and .//*[normalize-space()=${JSON.stringify(name)}]]`,
  );
  await click(card);
  await heading.waitForDisplayed();
}

export async function installPlugin(
  fixture,
  selectFile = click,
  { opensView = true, permission, expectedHost } = {},
) {
  const field = (suffix) => $(`[role='dialog'] input[id$='-${suffix}']`);
  await navigate("/plugins");
  // Reconnecting the Host and refreshing its plugin catalog have distinct retry controls.
  const ready = async () => {
    const manage = button("Manage sources");
    return (await manage.isDisplayed()) && (await manage.isEnabled());
  };
  await browser.waitUntil(
    async () =>
      (await $(hostRetry).isDisplayed()) ||
      (await $(listRetry).isDisplayed()) ||
      ready(),
    { timeoutMsg: "The plugin page did not settle after Host attachment" },
  );
  if (await $(hostRetry).isDisplayed()) await click($(hostRetry));
  await browser.waitUntil(
    async () => (await $(listRetry).isDisplayed()) || ready(),
    { timeoutMsg: "The plugin list did not settle after reconnecting" },
  );
  if (await $(listRetry).isDisplayed()) await click($(listRetry));
  await button("Manage sources").waitForEnabled();
  if (expectedHost) {
    const { attachment } = await nativeValue("host_attachment");
    assert.equal(attachment.hostId, expectedHost.hostId);
    assert.equal(attachment.instanceEpoch, expectedHost.instanceEpoch);
  }
  await click(button("Manage sources"));
  await field("source").setValue(fixture.source);
  await field("keyId").setValue(fixture.keyId);
  await field("publicKey").setValue(fixture.publicKeyHex);
  await click(button("Add source"));
  await click(dialogButton("Trust this source"));
  // 来源行可先于写入回执出现。待回执重置草稿后再关闭，不能丢弃未保存的表单。
  await byText(
    "p",
    fixture.source,
    "//*[@role='dialog']//li",
  ).waitForDisplayed();
  await dialogButton("Remove source trust").waitForEnabled();
  await browser.waitUntil(
    async () => (await field("source").getValue()) === "",
    {
      timeoutMsg: "The approved source did not clear the submitted draft",
    },
  );
  await closePluginDetails();
  await installFromTrustedSource(fixture, selectFile);
  await trustAndEnablePlugin({ opensView, permission });
  await closePluginDetails();
}

export async function installFromTrustedSource(fixture, selectFile) {
  await click(button("Install plugin"));
  await click($("[role='dialog'] [role='combobox']"));
  await click(byText("*[@role='option']", fixture.source));
  await selectFile(dialogButton("Choose plugin file"), "Open", fixture.archive);
  await click(dialogButton("Install plugin"));
  await byText(
    "*",
    `Signature verified · ${fixture.source}`,
  ).waitForDisplayed();
}

export async function trustAndEnablePlugin({
  opensView = true,
  permission = "Read sent and received session data",
} = {}) {
  const trust = "Trust this plugin";
  await click(button(trust));
  const confirmation = `//*[@role='dialog' and .//*[@data-slot='dialog-title' and normalize-space()=${JSON.stringify(trust)}]]`;
  await byText("*", permission, confirmation).waitForDisplayed();
  await click(byText("button", trust, confirmation));
  await $(confirmation).waitForDisplayed({ reverse: true });
  await enablePlugin();
  if (opensView) await button("Open plugin").waitForEnabled();
}

export async function enablePlugin() {
  await click(dialogButton("Enable"));
  await dialogButton("Enable").waitForExist({ reverse: true });
  await dialogButton("More actions").waitForEnabled();
}

export async function sendHex(hex) {
  await closePluginDetails();
  await navigate("/");
  const hexMode = byText(
    "*[@role='radio']",
    "HEX",
    "//*[@data-panel-id='send']",
  );
  await hexMode.waitForDisplayed();
  if ((await hexMode.getAttribute("aria-checked")) === "false")
    await hexMode.click();
  const draft = $(".workbench-draft");
  await draft.waitForDisplayed();
  await draft.setValue(hex.match(/../g).join(" "));
  await click($("button[aria-label='Send']"));
  const marker = Buffer.from(hex, "hex").toString("utf8").trim();
  await browser.waitUntil(() =>
    browser.execute(
      (expected) =>
        document
          .querySelector(".workbench-receive-frame")
          ?.innerText.includes(expected),
      marker,
    ),
  );
}
