import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import {
  matchesPrimary,
  themePalette,
  observeTheme,
} from "../observe-theme.mjs";
import { configureBrowser, openPairing } from "./desktop-pairing.mjs";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { navigate, ready } from "../helpers.mjs";
import { targetOperations, restartPluginHost } from "./plugin-operations.mjs";
import { hostQuery, nativeValue, readSettings } from "../settings.mjs";
import { selectNativeFile } from "./native-file-picker.mjs";
import {
  button,
  byText,
  click,
  closePluginDetails,
  dialogButton,
  enablePlugin,
  installFromTrustedSource,
  installPlugin,
  trustAndEnablePlugin,
  showPluginDetails,
} from "./reference-plugin.mjs";

const name = "Bench Teal";
const picker = () => $('[role="combobox"][aria-label="Plugin theme"]');
const appearance = () =>
  browser.execute(() => {
    const root = document.documentElement;
    return {
      accent: root.dataset.accent,
      primary: getComputedStyle(root).getPropertyValue("--primary").trim(),
    };
  });

async function more(action) {
  await showPluginDetails(name);
  const trigger = button("More actions");
  await click(trigger);
  if ((await trigger.getAttribute("aria-expanded")) !== "true")
    await browser.keys(Key.ArrowDown);
  await click(byText("*[@role='menuitem']", action));
}

async function removeTheme() {
  const {
    attachment: { hostId },
  } = await nativeValue("host_attachment");
  const operations = () =>
    targetOperations("node.packages.uninstall", {
      hostId,
      kind: "host",
      id: hostId,
    });
  await more("Uninstall");
  const existing = new Set(
    (await operations()).map((item) => item.operationId),
  );
  await click(dialogButton("Uninstall"));
  let added;
  await browser.waitUntil(
    async () => {
      added = (await operations()).filter(
        (item) => !existing.has(item.operationId),
      );
      return added.some((item) => item.settledAt);
    },
    { timeoutMsg: "Missing settled theme uninstall operation" },
  );
  assert.equal(added.length, 1);
  const { operationId } = added[0];
  const {
    value: { operation },
  } = await hostQuery("operation.get", "host", undefined, { operationId });
  assert.equal(operation.operationId, operationId);
  console.log(
    "Theme uninstall",
    operationId,
    operation.state,
    operation.error?.code ?? "ok",
  );
  return operation;
}

export async function verifyNativeTheme(directory) {
  const fixture = JSON.parse(
    readFileSync(join(directory, "theme-inputs.json"), "utf8"),
  );
  await ready();
  const themeOptions = {
    opensView: false,
    permission: "View host information",
  };
  await installPlugin(fixture, selectNativeFile, themeOptions);
  await navigate("/settings");
  await picker().waitForDisplayed();
  const base = await appearance();
  const original = await readSettings();
  assert.equal(base.accent, original.settings.accent);
  assert.ok(base.primary);
  assert.ok(await browser.execute(matchesPrimary, themePalette(false)));
  const web = await chromium.launch({ headless: true });
  try {
    async function pair() {
      const { url, code } = await openPairing();
      return observeTheme(web, {
        url,
        pairingCode: code,
        archiveSha256: fixture.archiveSha256,
      });
    }
    let observe = await pair();
    await observe("base");
    await click(picker());
    await click(byText("*[@role='option']", name));
    await browser.waitUntil(
      async () =>
        (await readSettings()).settings.nodeTheme?.archiveSha256 ===
        fixture.archiveSha256,
      { timeoutMsg: "The selected theme was not saved" },
    );
    const saved = await readSettings();
    assert.deepEqual(saved.settings.nodeTheme, {
      packageId: "swb.reference.theme",
      themeId: "swb.reference.theme.bench-teal",
      archiveSha256: fixture.archiveSha256,
    });
    assert.equal(saved.settings.accent, original.settings.accent);
    await browser.waitUntil(
      async () => {
        const color = await appearance();
        return (
          color.accent === "custom" &&
          Boolean(color.primary) &&
          color.primary !== base.primary
        );
      },
      { timeoutMsg: "The selected theme did not change the primary color" },
    );
    const applied = await appearance();
    assert.ok(await browser.execute(matchesPrimary, themePalette(true)));
    const pairedArchiveSha256 = await observe("selected");
    async function check(phase) {
      const active = phase === "reenabled" || phase === "restored";
      await closePluginDetails();
      await navigate("/settings");
      const expected = active ? applied : base;
      await browser.waitUntil(
        async () => {
          const color = await appearance();
          return (
            color.accent === expected.accent &&
            color.primary === expected.primary &&
            (await picker().getText()) ===
              (active ? name : "Theme unavailable. Using base accent.")
          );
        },
        {
          timeoutMsg: active
            ? "The plugin theme did not return"
            : "The base accent did not return",
        },
      );
      assert.ok(await browser.execute(matchesPrimary, themePalette(active)));
      await observe(phase);
      assert.deepEqual(
        (await readSettings()).shared.document,
        saved.shared.document,
      );
    }
    await more("Disable");
    await button("Enable").waitForEnabled();
    await check("disabled");
    await showPluginDetails(name);
    await enablePlugin();
    await check("reenabled");
    let removed = await removeTheme();
    const firstUninstall = removed.operationId;
    const busy =
      removed.state === "failed" && removed.error?.code === "HOST_BUSY";
    if (busy) {
      assert.equal(removed.error.retryable, true);
      assert.deepEqual(removed.error.details, {
        component: "nodePackage",
        reason: "installationCodeStillLoaded",
      });
      assert.equal(removed.result, undefined);
      const plugins = await hostQuery("node.packages.list", "host", undefined, {
        pageSize: "100",
      });
      assert.ok(
        plugins.value.packages.some(
          (item) =>
            item.id === saved.settings.nodeTheme.packageId &&
            item.archiveSha256 === fixture.archiveSha256 &&
            item.enabled,
        ),
      );
      await check("reenabled");
      await more("Disable");
      await button("Enable").waitForEnabled();
      await check("disabled");
      for (const context of web.contexts()) await context.close();
      // The local service retry control belongs to the workbench toolbar.
      await navigate("/");
      await restartPluginHost();
      await navigate("/settings");
      await picker().waitForDisplayed();
      await configureBrowser().waitForEnabled();
      observe = await pair();
      await check("disabled");
      removed = await removeTheme();
      assert.notEqual(removed.operationId, firstUninstall);
    }
    assert.equal(removed.state, "succeeded", removed.error?.code);
    assert.equal(removed.result.kind, "node_package_uninstalled");
    assert.equal(removed.result.value.id, saved.settings.nodeTheme.packageId);
    assert.equal(removed.result.value.archiveSha256, fixture.archiveSha256);
    await $("[role='dialog']").waitForDisplayed({ reverse: true });
    await check("uninstalled");
    await navigate("/plugins");
    await installFromTrustedSource(fixture, selectNativeFile);
    await dialogButton("Trust this plugin").waitForEnabled();
    await check("reinstalled");
    await showPluginDetails(name);
    await trustAndEnablePlugin(themeOptions);
    await check("restored");
    await more("Remove plugin trust");
    await click(dialogButton("Remove plugin trust"));
    await button("Trust this plugin").waitForDisplayed();
    await check("revoked");
    await click(configureBrowser());
    await click(dialogButton("Turn off browser access"));
    writeFileSync(
      join(directory, "native-theme.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          archiveSha256: fixture.archiveSha256,
          pairedArchiveSha256,
          base,
          applied,
          revision: saved.revision,
          disabled: true,
          reenabled: true,
          firstUninstall,
          busy,
          uninstallOperation: removed.operationId,
          uninstalled: true,
          reinstalledWithoutTrust: true,
          restored: true,
          revoked: true,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
  } finally {
    await web.close();
  }
}
