import { expect, test, type Page } from "@playwright/test";
import {
  hidePairingCodes,
  pairingCode,
  pairingMode,
  takeoverNotice,
} from "../browser-takeover-locators";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import {
  delayClipboardWrite,
  fixtureDevice,
  seedWorkbenchFixture,
} from "./workbench.fixture";

async function startPairing(page: Page, language: "en" | "zh") {
  const zh = language === "zh";
  const t = zh ? zhCN : en;
  await page.setViewportSize({
    width: zh ? 340 : 910,
    height: zh ? 420 : 630,
  });
  await seedWorkbenchFixture(page, {
    language,
    theme: zh ? "light" : "dark",
    motion: "reduced",
    sharedSettings: { fontSize: "lg" },
  });
  await page.goto("./#/settings?focus=browserAccess");
  await page.getByRole("button", { name: t["browserAccess.manage"] }).click();
  const dialog = page.getByRole("dialog", { name: t["browserAccess.title"] });
  const pair = dialog.getByRole("button", { name: t["browserAccess.pair"] });
  await pair.press("Enter");
  const code = dialog.getByRole("textbox", {
    name: t["browserPairing.code"],
  });
  const copy = dialog.getByRole("button", {
    name: t["browserAccess.copy"],
    exact: true,
  });
  const revoke = dialog.getByRole("button", {
    name: t["browserAccess.revoke"],
  });
  await expect(code).toBeFocused();
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo.length);
  return { zh, t, dialog, code, copy, revoke, pair, writes };
}

for (const language of ["en", "zh"] as const) {
  test(`pairing expiry retires code without revoking access (${language})`, async ({
    page,
  }, info) => {
    await page.clock.install();
    const { zh, t, dialog, code, copy, revoke, pair, writes } =
      await startPairing(page, language);
    const again = dialog.getByRole("button", {
      name: t["browserAccess.pairAgain"],
    });
    const mode = dialog.getByRole("combobox");
    await page.clock.fastForward(270000);
    await copy.focus();
    await expect(code).toBeVisible();
    await dialog.screenshot({
      path: info.outputPath("valid-" + language + ".png"),
      style:
        '[role="dialog"] input[readonly] { -webkit-text-security: disc !important; }',
    });
    await page.clock.fastForward(31000);
    await expect(code).toHaveCount(0);
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expect(mode).toBeFocused();
    await expect(dialog.getByText(t["browserAccess.expired"])).toBeInViewport();
    await expect(dialog.getByText(t["browserAccess.replace"])).toBeVisible();
    await expect(revoke).toBeEnabled();
    expect(await writes()).toBe(0);
    await dialog.screenshot({
      path: info.outputPath("expiry-" + language + ".png"),
    });
    await again.press("Enter");
    await expect(code).toBeFocused();
    await expect(dialog.getByText(t["browserAccess.expired"])).toHaveCount(0);
    const finish = await delayClipboardWrite(page);
    await copy.press("Enter");
    await expect.poll(writes).toBe(1);
    await revoke.focus();
    await page.clock.fastForward(301000);
    await expect(revoke).toBeFocused();
    await again.press("Enter");
    await expect(code).toBeFocused();
    await finish(zh);
    await page.clock.fastForward(1000);
    await expect(copy).toHaveText(t["browserAccess.copy"]);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.evaluate(() =>
      window.workbenchFixture.changeBrowserAccess(null),
    );
    await page.clock.fastForward(301000);
    await expect(pair).toBeEnabled();
    await expect(dialog.getByText(t["browserAccess.disabled"])).toBeVisible();
    await expect(dialog.getByText(t["browserAccess.expired"])).toHaveCount(0);
    await expect(revoke).toHaveCount(0);
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.openedExternalLinks,
      ]),
    ).toEqual([[], []]);
  });

  test(`pairing expiry blocks actions before the timer resumes (${language})`, async ({
    page,
  }) => {
    const { zh, dialog, copy, code, writes } = await startPairing(
      page,
      language,
    );
    const action = zh ? copy : dialog.getByRole("link");
    await action.focus();
    // 模拟休眠恢复时计时器还未触发。
    await page.evaluate(() => {
      const resumed = Date.now() + 301000;
      Date.now = () => resumed;
    });
    await action.press("Enter");
    await expect(code).toHaveCount(0);
    await expect(dialog.getByRole("combobox")).toBeFocused();
    expect(await writes()).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.openedExternalLinks),
    ).toEqual([]);
  });

  test(`pairing clipboard accepts one request and leaves revoke available (${language})`, async ({
    page,
  }, info) => {
    const { zh, t, dialog, code, copy, revoke, pair, writes } =
      await startPairing(page, language);
    const initial = await code.boundingBox();
    const finish = await delayClipboardWrite(page);
    await page.keyboard.press("Tab");
    await expect(copy).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(writes).toBe(1);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    expect(await writes()).toBe(1);
    await expect(copy).toBeFocused();
    await expect(copy).toHaveAttribute("aria-busy", "true");
    await expect(copy).toBeDisabled();
    await expect(copy).toHaveText(t["workbench.copyWorking"]);
    await expect(copy).toBeInViewport({ ratio: 1 });
    expect((await code.boundingBox())?.width).toEqual(initial?.width);
    await page.evaluate(hidePairingCodes);
    await page.screenshot({
      path: info.outputPath("copying-" + language + ".png"),
    });
    await expect(revoke).toBeEnabled();
    await finish(zh);
    await expect(copy).toBeEnabled();
    if (zh) {
      await expect(dialog.getByRole("alert")).toHaveText(
        t["nativeError.clipboardWriteFailed"],
      );
      await expect(copy).toBeFocused();
      await copy.press("Enter");
    }
    await expect(copy).toHaveText(t["browserAccess.copied"]);
    await expect(copy).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    const late = await delayClipboardWrite(page);
    await copy.press("Enter");
    await expect.poll(writes).toBe(zh ? 3 : 2);
    await revoke.press("Enter");
    await expect(dialog.locator("input[readonly]")).toHaveCount(0);
    await expect(pair).toBeEnabled();
    await late(true);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByText(t["browserAccess.disabled"])).toBeVisible();
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.openedExternalLinks,
      ]),
    ).toEqual([[], []]);
  });

  test(`compact pairing keeps permissions and actions reachable in ${language}`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 320, height: 360 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "dark" : "light",
      motion: "reduced",
      sharedSettings: { fontSize: "lg" },
    });
    await page.goto("./#/settings?focus=browserAccess");
    const configure = page
      .locator("#settings-browser-access")
      .getByRole("button");
    await configure.click();
    const dialog = page.getByRole("dialog");
    const mode = dialog.getByRole("combobox");
    const generate = dialog.getByRole("button", {
      name: t["browserAccess.pair"],
    });
    await expect(mode).toBeVisible();
    await page.screenshot({
      path: info.outputPath("configure-" + language + ".png"),
    });
    await expect(mode).toBeInViewport({ ratio: 1 });
    await expect(generate).toBeInViewport({ ratio: 1 });
    await generate.press("Enter");
    const code = dialog.getByRole("textbox");
    await expect(code).toBeFocused();
    const revoke = dialog.getByRole("button", {
      name: t["browserAccess.revoke"],
    });
    await page.screenshot({
      path: info.outputPath("paired-" + language + ".png"),
    });
    for (const control of [code, revoke, dialog.getByRole("link")])
      await expect(control).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Tab");
    const copy = dialog.getByRole("button", {
      name: t["browserAccess.copy"],
      exact: true,
    });
    await expect(copy).toBeFocused();
    await expect(copy).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => {
      window.workbenchFixture.changeBrowserAccess("operate");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(code).toHaveCount(0);
    await expect(mode).toBeFocused();
    await expect(mode).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText(t["browserAccess.replace"])).toBeInViewport({
      ratio: 1,
    });
    await expect(
      dialog.getByRole("button", { name: t["browserAccess.pairAgain"] }),
    ).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
    await expect(revoke).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("changed-" + language + ".png"),
    });
    await revoke.focus();
    await page.evaluate(() => {
      window.workbenchFixture.changeBrowserAccess("readOnly");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(mode).toHaveText(t["browserAccess.readOnly"]);
    await expect(revoke).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(configure).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("desktop settings lets a person pair and revoke browser access", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 800 });
  await seedWorkbenchFixture(page, { language: "en", theme: "dark" });
  await page.goto("./#/settings?focus=browserAccess");
  const configure = page.getByRole("button", {
    name: "Configure browser access",
  });
  await configure.click();
  const dialog = page.getByRole("dialog", { name: "Browser access" });
  const mode = page.locator("xpath=" + pairingMode);
  await expect(mode).toHaveText("View only");
  await mode.click();
  await page.getByRole("option", { name: "View and operate" }).click();
  const pair = dialog.getByRole("button", { name: "Generate pairing code" });
  const code = page.locator("xpath=" + pairingCode);
  const copy = dialog.getByRole("button", { name: "Copy", exact: true });
  const revoke = dialog.getByRole("button", {
    name: "Turn off browser access",
  });
  await expect(dialog.getByText("Browser access is off.")).toBeVisible();
  await pair.press("Enter");
  await expect(code).toHaveValue("a".repeat(43));
  await expect(code).toBeFocused();
  await expect(
    dialog.getByText("Current access: View and operate"),
  ).toBeVisible();
  const wideCode = await code.boundingBox();
  const wideCopy = await copy.boundingBox();
  if (!wideCode || !wideCopy) throw new Error("Missing wide pairing controls");
  expect(wideCopy.x).toBeGreaterThan(wideCode.x + wideCode.width);
  expect(Math.abs(wideCopy.y - wideCode.y)).toBeLessThan(2);
  expect(Math.abs(wideCopy.height - wideCode.height)).toBeLessThan(2);
  const link = dialog.getByRole("link", { name: "Open in browser" });
  const url = "http://127.0.0.1:9240";
  await expect(link).toHaveAttribute("href", url);
  await link.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.openedExternalLinks),
    )
    .toEqual([new URL(url).href]);
  await expect(dialog.getByText("browser-hidden-fixture")).toHaveCount(0);
  await page.setViewportSize({ width: 420, height: 360 });
  const narrowCode = await code.boundingBox();
  const narrowCopy = await copy.boundingBox();
  if (!narrowCode || !narrowCopy)
    throw new Error("Missing narrow pairing controls");
  expect(narrowCopy.y).toBeGreaterThan(narrowCode.y + narrowCode.height);
  await expect(revoke).toBeInViewport();
  await copy.click();
  await expect(copy).toHaveText("Copied");
  await expect(
    dialog.getByText("Pairing code", { exact: true }),
  ).toBeInViewport({
    ratio: 1,
  });
  await expect(
    dialog.getByText("Current access: View and operate"),
  ).toBeInViewport();
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual(["a".repeat(43)]);
  await expect(revoke).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("desktop-browser-pairing.png"),
  });

  await page.evaluate(hidePairingCodes);
  await expect(code).toBeHidden();
  await expect(code).toHaveValue("a".repeat(43));
  await expect(copy).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(configure).toBeFocused();
  await configure.click();
  await expect(mode).toHaveText("View and operate");
  await expect(
    dialog.getByRole("textbox", { name: "Pairing code" }),
  ).toHaveCount(0);
  await mode.click();
  await page.getByRole("option", { name: "View only" }).click();
  await expect(mode).toHaveText("View only");
  await expect(
    dialog.getByText("Current access: View and operate"),
  ).toBeVisible();
  await revoke.press("Enter");
  await expect(dialog.getByText("Browser access is off.")).toBeVisible();
  await expect(mode).toBeFocused();
  await expect(pair).toBeEnabled();
});

for (const action of ["pair", "revoke"] as const) {
  test(`a stale browser access window cannot ${action} over a newer listener`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, { language: "en" });
    await page.goto("./#/settings?focus=browserAccess");
    const configure = page.getByRole("button", {
      name: "Configure browser access",
    });
    await configure.click();
    const dialog = page.getByRole("dialog", { name: "Browser access" });
    const mode = dialog.getByRole("combobox");
    await mode.click();
    await page.getByRole("option", { name: "View and operate" }).click();
    await dialog.getByRole("button", { name: "Generate pairing code" }).click();
    const code = dialog.getByRole("textbox");
    await expect(code).toBeVisible();
    if (action === "pair") {
      await page.keyboard.press("Escape");
      await configure.click();
      await expect(mode).toHaveText("View and operate");
    }
    const previous = dialog.getByRole("button", {
      name: action === "pair" ? "Pair again" : "Turn off browser access",
    });
    await previous.focus();
    // 在窗口已经取得焦点后更改权限，提交不能只依赖切回时的查询。
    await page.evaluate(() =>
      window.workbenchFixture.changeBrowserAccess("readOnly"),
    );
    await previous.press("Enter");
    await expect(dialog.getByText("Current access: View only")).toBeVisible();
    await expect(
      page.getByText(
        "Browser access changed. Review the current access level before trying again.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(mode).toHaveText("View only");
    await expect(code).toHaveCount(0);
    await expect(dialog.getByRole("link")).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.browserAccessRevision(),
      ),
    ).toBe("2");
    await previous.press("Enter");
    if (action === "pair") {
      await expect(code).toBeVisible();
      await expect(dialog.getByText("Current access: View only")).toBeVisible();
    } else
      await expect(dialog.getByText("Browser access is off.")).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.browserAccessRevision(),
      ),
    ).toBe("3");
  });
}

test("a replacement with the same URL and mode retires the old pairing code", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/settings?focus=browserAccess");
  await page.getByRole("button", { name: "Configure browser access" }).click();
  const dialog = page.getByRole("dialog", { name: "Browser access" });
  await dialog.getByRole("button", { name: "Generate pairing code" }).click();
  const code = dialog.getByRole("textbox");
  await expect(code).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await dialog.getByRole("button", { name: "Copy", exact: true }).focus();
  await page.evaluate(() =>
    window.workbenchFixture.changeBrowserAccess("readOnly"),
  );
  await dialog
    .getByRole("button", { name: "Copy", exact: true })
    .press("Enter");
  await expect(code).toHaveCount(0);
  await expect(dialog.getByRole("link")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual([]);
  await dialog.getByRole("button", { name: "Pair again" }).click();
  await expect(code).toBeVisible();
  const link = dialog.getByRole("link", { name: "Open in browser" });
  await link.focus();
  await page.evaluate(() =>
    window.workbenchFixture.changeBrowserAccess("readOnly"),
  );
  await link.press("Enter");
  await expect(code).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.openedExternalLinks),
  ).toEqual([]);
  await dialog.getByRole("button", { name: "Pair again" }).click();
  await expect(code).toBeVisible();
  await page.evaluate(() => {
    window.workbenchFixture.changeBrowserAccess(null);
    window.dispatchEvent(new Event("focus"));
  });
  await expect(dialog.getByText("Browser access is off.")).toBeVisible();
  await expect(code).toHaveCount(0);
  await expect(dialog.getByRole("link")).toHaveCount(0);
});

async function loseAccessReply(
  page: Page,
  failure: "pair" | "revoke",
  loseStatus: boolean,
) {
  await page.evaluate(
    ({ failure, loseStatus }) => {
      const native = (
        window as typeof window & {
          __TAURI_INTERNALS__?: {
            invoke(
              command: string,
              args?: Record<string, unknown>,
            ): Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__;
      if (!native) throw new Error("Missing desktop fixture");
      const invoke = native.invoke.bind(native);
      let dropAction = true;
      let dropStatus = false;
      native.invoke = async (command, args) => {
        const result = await invoke(command, args);
        const intent = args?.intent as { kind?: string } | undefined;
        if (command !== "host_browser_access") return result;
        if (dropAction && intent?.kind === failure) {
          dropAction = false;
          dropStatus = loseStatus;
          throw { code: "HOST_BUSY" };
        }
        if (dropStatus && intent?.kind === "status") {
          dropStatus = false;
          throw { code: "HOST_BUSY" };
        }
        return result;
      };
    },
    { failure, loseStatus },
  );
}

test("retrying a failed stop preserves browser access replaced in another window", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "zh" });
  await page.goto("./#/settings?focus=browserAccess");
  await page.getByRole("button", { name: "配置浏览器访问" }).click();
  const dialog = page.getByRole("dialog", { name: "浏览器访问", exact: true });
  await dialog.getByRole("button", { name: "生成配对码" }).click();
  await expect(dialog.getByRole("textbox")).toBeVisible();
  await loseAccessReply(page, "revoke", false);
  const stop = dialog.getByRole("button", { name: "停用浏览器访问" });
  await stop.click();
  await expect(dialog.getByText("浏览器访问已关闭。")).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.changeBrowserAccess("operate"),
  );
  await stop.press("Enter");
  await expect(dialog.getByText("当前访问权限：查看与操作")).toBeVisible();
  await expect(
    page.getByText("浏览器访问已变更，请核对当前权限后再操作。", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByRole("combobox")).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.browserAccessRevision()),
  ).toBe("3");
});

test("retry stays available after the browser listener stops with a revoke error", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/settings?focus=browserAccess");
  const configure = page.getByRole("button", {
    name: "Configure browser access",
  });
  await expect(configure).toBeEnabled();
  await loseAccessReply(page, "revoke", false);
  await configure.click();
  const dialog = page.getByRole("dialog", { name: "Browser access" });
  await dialog.getByRole("button", { name: "Generate pairing code" }).click();
  const revoke = dialog.getByRole("button", {
    name: "Turn off browser access",
  });
  await revoke.click();
  await expect(dialog.getByText("Browser access is off.")).toBeVisible();
  const error = dialog
    .getByRole("alert")
    .filter({ hasText: "The local service is busy. Try again shortly." });
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await expect(error).toBeVisible();
  await expect(revoke).toBeEnabled();
  await revoke.click();
  await expect(revoke).toHaveCount(0);
  await expect(error).toHaveCount(0);
});

for (const [failure, recovery] of [
  ["pair", "refresh"],
  ["pair", "stop"],
  ["revoke", "stop"],
] as const) {
  test(`browser access recovers by ${recovery} when both ${failure} and status replies are lost`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 420, height: 420 });
    await seedWorkbenchFixture(page, { language: "zh" });
    await page.goto("./#/settings?focus=browserAccess");
    const configure = page.getByRole("button", { name: "配置浏览器访问" });
    await expect(configure).toBeEnabled();
    await loseAccessReply(page, failure, true);
    await configure.click();
    const dialog = page.getByRole("dialog", {
      name: "浏览器访问",
      exact: true,
    });
    const mode = dialog.getByRole("combobox");
    await mode.click();
    await page.getByRole("option", { name: "查看与操作" }).click();
    const pair = dialog.getByRole("button", { name: "生成配对码" });
    const stop = dialog.getByRole("button", { name: "停用浏览器访问" });
    // 选择完成后先等浮层归还焦点，防止回车再次打开权限菜单。
    await expect(mode).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(pair).toBeFocused();
    await page.keyboard.down("Enter");
    if (failure === "revoke") {
      await page.keyboard.up("Enter");
      await expect(dialog.getByRole("textbox")).toHaveValue("a".repeat(43));
      await stop.focus();
      await page.keyboard.down("Enter");
    }
    await expect(dialog.getByRole("alert")).toBeVisible();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expect(pair).toHaveCount(0);
    await expect(
      dialog.getByText("浏览器访问状态未确认，原有授权可能仍然有效。"),
    ).toBeVisible();
    const refresh = dialog.getByRole("button", { name: "重新查询状态" });
    await expect(refresh).toBeInViewport();
    await expect(stop).toBeInViewport();
    if (failure === "pair") {
      await expect(refresh).toBeFocused();
    } else {
      await expect(stop).toBeFocused();
    }
    if (recovery === "refresh") {
      await refresh.press("Enter");
      await expect(dialog.getByText("当前访问权限：查看与操作")).toBeVisible();
      await expect(mode).toBeFocused();
      await expect(dialog.getByRole("textbox")).toHaveCount(0);
    }
    await stop.press("Enter");
    await expect(dialog.getByText("浏览器访问已关闭。")).toBeVisible();
    await expect(mode).toHaveText("仅查看");
    await expect(mode).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
}

test("cached settings never reopen a previous pairing code after leaving during copy", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    currentPage: "settings",
    motion: "reduced",
  });
  await page.goto("./#/settings?focus=browserAccess");
  const configure = page.getByRole("button", {
    name: en["browserAccess.manage"],
  });
  const dialog = page.getByRole("dialog", { name: en["browserAccess.title"] });
  const copy = dialog.getByRole("button", {
    name: en["browserAccess.copy"],
    exact: true,
  });
  await configure.click();
  await dialog.getByRole("button", { name: en["browserAccess.pair"] }).click();
  const finish = await delayClipboardWrite(page);
  await copy.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
    )
    .toBe(1);
  await page.evaluate(() => {
    location.hash = "#/";
  });
  const draft = page.getByRole("textbox", {
    name: en["workbench.draft"],
    exact: true,
  });
  await draft.fill("Retain draft");
  await finish();
  await page.evaluate(() => {
    location.hash = "#/settings?focus=browserAccess";
  });
  await expect(page.locator("#settings-browser-access")).toBeVisible();
  await expect(dialog).toBeHidden({ timeout: 1800 });
  await configure.click();
  await expect(
    dialog.getByRole("button", { name: en["browserAccess.pairAgain"] }),
  ).toBeEnabled();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(copy).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(draft).toHaveValue("Retain draft");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("late pairing and clipboard receipts cannot populate a new visit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 540 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "light" });
  await page.goto("./#/settings?focus=browserAccess");
  const configure = page.getByRole("button", { name: "配置浏览器访问" });
  await expect(configure).toBeEnabled();
  await page.evaluate(() => {
    const native = (
      window as typeof window & {
        __TAURI_INTERNALS__?: {
          invoke(
            command: string,
            args?: Record<string, unknown>,
          ): Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    if (!native) throw new Error("Missing desktop fixture");
    const invoke = native.invoke.bind(native);
    let firstPair = true;
    let firstCopy = true;
    native.invoke = async (command, args) => {
      const intent = args?.intent as { kind?: string } | undefined;
      let signal;
      if (
        command === "host_browser_access" &&
        intent?.kind === "pair" &&
        firstPair
      ) {
        firstPair = false;
        signal = "release-browser-pair";
      } else if (
        command === "plugin:clipboard-manager|write_text" &&
        firstCopy
      ) {
        firstCopy = false;
        signal = "release-browser-copy";
      }
      const gate = signal
        ? new Promise<void>((resolve) => {
            addEventListener(signal, () => resolve(), { once: true });
          })
        : undefined;
      const result = await invoke(command, args);
      await gate;
      return result;
    };
  });
  const dialog = page.getByRole("dialog", { name: "浏览器访问", exact: true });
  const code = dialog.getByRole("textbox", { name: "配对码", exact: true });
  await configure.click();
  await dialog.getByRole("button", { name: "生成配对码" }).click();
  await expect(
    dialog.getByRole("button", { name: "正在生成…" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(configure).toBeFocused();
  await configure.click();
  await page.evaluate(() => dispatchEvent(new Event("release-browser-pair")));
  await expect(dialog.getByText("当前访问权限：仅查看")).toBeVisible();
  await expect(code).toHaveCount(0);
  const pairAgain = dialog.getByRole("button", {
    name: "重新配对",
    exact: true,
  });
  await pairAgain.click();
  await expect(code).toHaveValue("a".repeat(43));
  await dialog.getByRole("button", { name: "复制", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
    )
    .toBe(1);
  await page.keyboard.press("Escape");
  await expect(configure).toBeFocused();
  await configure.click();
  await pairAgain.click();
  await expect(code).toHaveValue("a".repeat(43));
  await page.evaluate(async () => {
    dispatchEvent(new Event("release-browser-copy"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  const copy = dialog.getByRole("button", { name: "复制", exact: true });
  await expect(copy).toHaveText("复制");
  await copy.click();
  await expect(copy).toHaveText("已复制");
});

test("desktop shows the exact port and MCP client before approving a browser takeover", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 500 });
  const clientId = "bench-assistant-with-a-long-identifier-" + "x".repeat(64);
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    pendingTakeover: {
      takeoverId: "fixture-browser-takeover",
      clientId,
      deviceId: "device",
      target: {
        hostId: "workbench-gui-host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
    },
  });
  await page.goto("./#/settings");
  const notice = page.locator(
    "xpath=" + takeoverNotice("Virtual serial", clientId),
  );
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAccessibleName("Browser requests write access");
  await expect(
    page
      .locator("[data-sonner-toast]")
      .getByRole("button", { name: "Confirm takeover" }),
  ).toHaveCount(0);
  await expect(
    notice.getByText("Virtual serial", { exact: true }),
  ).toBeVisible();
  await expect(notice.getByText(clientId, { exact: true })).toBeVisible();
  await expect(
    notice.getByText(
      "Confirming stops the listed client from writing to this port.",
    ),
  ).toBeVisible();
  expect(
    await notice.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await expect(notice.getByRole("button", { name: "Decline" })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("desktop-takeover-approval.png"),
  });
  await page.evaluate(() => {
    const native = (
      window as typeof window & {
        __TAURI_INTERNALS__?: {
          invoke(
            command: string,
            args?: Record<string, unknown>,
          ): Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    if (!native) throw new Error("Missing desktop fixture");
    const invoke = native.invoke.bind(native);
    // 等待提示可能先于首次原生调用。提前接收释放信号，避免丢失这次失败回执。
    const gate = new Promise<void>((resolve) => {
      addEventListener("finish-takeover-attempt", () => resolve(), {
        once: true,
      });
    });
    let first = true;
    native.invoke = async (command, args) => {
      if (first && command === "host_decide_browser_takeover") {
        first = false;
        await gate;
        throw { code: "OPERATION_FAILED" };
      }
      return invoke(command, args);
    };
  });
  const approve = notice.getByRole("button", { name: "Confirm takeover" });
  const decline = notice.getByRole("button", { name: "Decline" });
  await approve.focus();
  await page.keyboard.down("Enter");
  await expect(notice.getByRole("status")).toHaveText(
    "Waiting for the desktop decision to finish…",
  );
  await expect(approve).toBeDisabled();
  await expect(decline).toBeDisabled();
  await page.evaluate(() =>
    dispatchEvent(new Event("finish-takeover-attempt")),
  );
  await expect(notice.getByRole("alert")).toBeVisible();
  await expect(approve).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.browserTakeoverDecisions),
  ).toEqual([]);
  await approve.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.browserTakeoverDecisions),
    )
    .toEqual([{ takeoverId: "fixture-browser-takeover", approve: true }]);
});

for (const remote of [false, true]) {
  test(`takeover distinguishes the requested port from a namesake on the ${remote ? "other" : "same"} host`, async ({
    page,
  }, info) => {
    const target = {
      ...fixtureDevice,
      deviceId: "target-board",
      systemName: "COM8",
    };
    const peer = {
      ...target,
      deviceId: "peer-board",
      hostId: remote ? "other-host" : target.hostId,
    };
    const takeoverId = "fixture-port-choice";
    await page.setViewportSize({ width: 360, height: 425 });
    await seedWorkbenchFixture(page, {
      language: "zh",
      theme: remote ? "light" : "dark",
      currentPage: "settings",
      device: peer,
      secondDevice: target,
      pendingTakeover: {
        takeoverId,
        clientId: "test-client",
        deviceId: target.deviceId,
        target: {
          hostId: target.hostId,
          kind: "session",
          id: "second-session",
          sessionId: "second-session",
          sessionEpoch: "1",
        },
      },
    });
    await page.goto("./#/settings");
    const dialog = page.getByRole("dialog", {
      name: zhCN["browserTakeover.title"],
    });
    const approve = dialog.getByRole("button", {
      name: zhCN["browserTakeover.approve"],
    });
    const decline = dialog.getByRole("button", {
      name: zhCN["browserTakeover.decline"],
    });
    await expect(approve).toBeEnabled();
    await expect(approve).not.toBeFocused();
    await page.screenshot({
      path: info.outputPath(remote ? "port-host.png" : "port-device.png"),
    });
    await expect(dialog.locator("dd")).toHaveText([
      "COM8 · " + (remote ? target.hostId : target.deviceId),
      "test-client",
    ]);
    await expect(approve).toBeInViewport({ ratio: 1 });
    await expect(decline).toBeInViewport({ ratio: 1 });
    const decisions = () =>
      page.evaluate(() => window.workbenchFixture.browserTakeoverDecisions);
    expect(await decisions()).toEqual([]);
    await decline.press("Enter");
    await expect.poll(decisions).toEqual([{ takeoverId, approve: false }]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("a takeover with an unavailable port only offers decline", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    pendingTakeover: {
      takeoverId: "fixture-missing-device",
      clientId: "bench-assistant",
      deviceId: "disconnected-device",
      target: {
        hostId: "workbench-gui-host",
        kind: "session",
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
    },
  });
  await page.goto("./#/settings");
  const notice = page.getByRole("dialog", {
    name: "Browser requests write access",
  });
  await expect(
    notice.getByText("The requested port is unavailable."),
  ).toBeVisible();
  await expect(
    notice.getByRole("button", { name: "Confirm takeover" }),
  ).toBeDisabled();
  const decline = notice.getByRole("button", { name: "Decline" });
  await notice.focus();
  await page.keyboard.down("Enter");
  await decline.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.browserTakeoverDecisions),
  ).toEqual([]);
  await decline.press("Space");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.browserTakeoverDecisions),
    )
    .toEqual([{ takeoverId: "fixture-missing-device", approve: false }]);
});
