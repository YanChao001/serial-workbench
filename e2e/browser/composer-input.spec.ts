/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { withComposition } from "./keyboard";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

test("switching live views restores the scrolled draft and its original line", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 560, height: 510 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button(`${zhCN["workbench.open"]} Virtual serial`).click();
  await expect(button(zhCN["workbench.closeSession"])).toBeEnabled();
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  const text = Array.from({ length: 60 }, (_, i) => `AT+READ=${i + 1}`).join(
    "\n",
  );
  await draft.fill(text);
  await draft.press("PageUp");
  await draft.press("Home");
  await draft.press("Shift+End");
  const position = () =>
    draft.evaluate((input: HTMLTextAreaElement) => ({
      top: input.scrollTop,
      start: input.selectionStart,
      end: input.selectionEnd,
      direction: input.selectionDirection,
    }));
  const saved = await position();
  expect(saved.top).toBeGreaterThan(0);
  expect(text.slice(saved.start, saved.end)).toMatch(/^AT\+READ=\d+$/);
  await button(zhCN["workbench.duplicateView"]).click();
  const tabs = page
    .getByRole("tablist", { name: zhCN["workbench.sessions"] })
    .getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await draft.fill("AT+OTHER");
  await tabs.first().click();
  await expect(draft).toHaveValue(text);
  await expect.poll(position).toEqual(saved);
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await expect.poll(position).toEqual(saved);
  await page.screenshot({ path: info.outputPath("view-draft-long.png") });
  await page.keyboard.type("AT+NEXT");
  await expect(draft).toHaveValue(
    text.slice(0, saved.start) + "AT+NEXT" + text.slice(saved.end),
  );
  await tabs.last().click();
  await expect(draft).toHaveValue("AT+OTHER");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("recover a closed view draft without replacing the active draft or sending", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { theme: "dark", sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: en["workbench.closeSession"],
      exact: true,
    }),
  ).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  await draft.fill("ACTIVE");
  await page
    .getByRole("button", { name: en["workbench.duplicateView"], exact: true })
    .click();
  const tabs = page
    .getByRole("tablist", { name: en["workbench.sessions"] })
    .getByRole("tab");
  await expect(tabs).toHaveCount(2);
  const text = "HIDDEN-" + "x".repeat(65530);
  await draft.fill(text);
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  await expect(tabs).toHaveCount(1);
  await expect(draft).toHaveValue("ACTIVE");
  await expect(save).toBeDisabled();
  await expect(draft).toHaveAccessibleDescription(/other views/);
  await page.screenshot({ path: info.outputPath("draft-hidden.png") });
  const review = page.getByRole("button", {
    name: "Review drafts",
    exact: true,
  });
  await expect(review).toBeVisible({ timeout: 1800 });
  await review.click();
  const dialog = page.getByRole("dialog", { name: "Review drafts" });
  const editor = dialog.getByRole("textbox", { name: "Draft text" });
  expect((await editor.inputValue()) === text).toBe(true);
  await editor.press("Control+Enter");
  await page.screenshot({ path: info.outputPath("draft-review.png") });
  await editor.fill("REPAIRED");
  await editor.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("ACTIVE");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  expect(
    await page.evaluate(() =>
      Object.values(
        window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
      ).sort(),
    ),
  ).toEqual(["ACTIVE", "REPAIRED"]);
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes.length),
  ).toBe(0);
});

test("draft count recovery requires confirmation before removing one entry", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 600, height: 520 });
  const drafts = Object.fromEntries(
    Array.from({ length: 128 }, (_, i) => [
      "old" + i,
      i === 0 ? "REMOVE ONLY THIS" : "KEEP" + i,
    ]),
  );
  await seedWorkbenchFixture(page, {
    drafts,
    language: "zh",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  const save = page.getByRole("button", {
    name: zhCN["workbench.saveDrafts"],
    exact: true,
  });
  await draft.fill("ACTIVE");
  await expect(draft).toHaveAccessibleDescription(/128/);
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "检查草稿", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "检查草稿" });
  const editor = dialog.getByRole("textbox", { name: "草稿正文" });
  await expect(editor).toHaveValue("REMOVE ONLY THIS");
  const selected = dialog.getByRole("button", { pressed: true });
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText("REMOVE ONLY THIS");
  await selected.focus();
  await page.keyboard.press("End");
  await expect(selected).toBeFocused();
  await expect(editor).toHaveValue("KEEP9");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(editor).toHaveValue("KEEP100");
  await page.keyboard.press("ArrowUp");
  await expect(editor).toHaveValue("REMOVE ONLY THIS");
  await page.screenshot({ path: info.outputPath("draft-count.png") });
  const remove = dialog.getByRole("button", { name: "移除草稿" });
  await remove.click();
  const confirmation = page.getByRole("dialog", { name: "移除草稿" });
  const cancel = confirmation.getByRole("button", {
    name: zhCN["common.cancel"],
  });
  await expect(cancel).toBeFocused();
  await page.screenshot({ path: info.outputPath("draft-remove.png") });
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(editor).toHaveValue("REMOVE ONLY THIS");
  await remove.click();
  await confirmation
    .getByRole("button", { name: zhCN["common.delete"] })
    .click();
  await expect(confirmation).toBeHidden();
  await expect(dialog).toContainText("128 / 128");
  await expect(dialog.getByText("REMOVE ONLY THIS")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("ACTIVE");
  await expect(save).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.clientStateWrites.some(
        (s) => !Object.hasOwn(s.drafts, "old0"),
      ),
    ),
  ).toBe(false);
  await save.click();
  await expect(save).toBeDisabled();
  const saved = await page.evaluate(
    () => window.workbenchFixture.clientStateWrites.at(-1)?.drafts,
  );
  delete drafts.old0;
  expect(saved).toEqual({ ...drafts, unconnected: "ACTIVE" });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("draft capacity rejection keeps the stored baseline and allows a smaller retry", async ({
  page,
}, info) => {
  const drafts = Object.fromEntries(
    Array.from({ length: 7 }, (_, i) => ["old" + i, String(i).repeat(65536)]),
  );
  await seedWorkbenchFixture(page, { drafts });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  await draft.fill("X".repeat(65536));
  await page.evaluate(() => {
    window.workbenchFixture.clientStateMaxBytes = 512 * 1024;
  });
  await save.click();
  await expect(page.getByText(/last save exceeded/i)).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.clientStateWrites.some(
        (s) => s.drafts.unconnected !== undefined,
      ),
    ),
  ).toBe(false);
  await page
    .getByRole("button", { name: "Review drafts", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Review drafts" });
  const editor = dialog.getByRole("textbox", { name: "Draft text" });
  await dialog.getByRole("button", { name: /Current view/ }).click();
  expect((await editor.inputValue()).length).toBe(65536);
  await editor.fill("SHORTER");
  await expect(
    page.getByText(en["errors.INPUT_TOO_LONG"], { exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("draft-capacity.png") });
  await editor.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("SHORTER");
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByText(/last save exceeded/i)).toBeHidden();
  await page.reload();
  await expect(draft).toHaveValue("SHORTER");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("draft byte limit protects quit and reload without truncation", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { drafts: { unconnected: "KEEP" } });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  const dialog = page.getByRole("dialog", { name: en["lifecycle.title"] });
  await expect(draft).toHaveValue("KEEP");
  const exact = "中".repeat(21845) + "A";
  await draft.fill(exact + "B");
  expect((await draft.inputValue()) === exact + "B").toBe(true);
  await page.screenshot({ path: info.outputPath("draft-limit.png") });
  await expect(save).toBeDisabled({ timeout: 2000 });
  await expect(draft).toHaveAccessibleDescription(/65,?536/);
  await page.evaluate(() =>
    window.workbenchFixture.requestLifecycle(7, "quit"),
  );
  await expect(dialog).toContainText(/65,?536/);
  await expect(
    dialog.getByRole("button", { name: en["lifecycle.save"] }),
  ).toHaveCount(0);
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await draft.inputValue()) === exact + "B").toBe(true);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.clientStateWrites.some(
        (s) => s.drafts.unconnected !== "KEEP",
      ),
    ),
  ).toBe(false);
  await draft.fill(exact);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await expect
    .poll(async () => (await draft.inputValue()) === exact)
    .toBe(true);
  await expect(save).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("save limit keeps explicit virtual TX independent in a narrow window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${zhCN["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: zhCN["workbench.closeSession"],
      exact: true,
    }),
  ).toBeEnabled();
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  const save = page.getByRole("button", {
    name: zhCN["workbench.saveDrafts"],
    exact: true,
  });
  const send = page.getByRole("button", {
    name: zhCN["workbench.send"],
    exact: true,
  });
  const text = "A".repeat(65536) + "B";
  await draft.fill(text);
  await expect(draft).toHaveAccessibleDescription(/65536/);
  await expect(save).toBeDisabled();
  await expect(send).toBeEnabled();
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("draft-limit-zh.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes.length),
  ).toBe(0);
  await send.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.length))
    .toBe(1);
  expect(
    await page.evaluate(
      (expected) => window.workbenchFixture.sentBytes[0] === expected,
      Buffer.from(text).toString("base64"),
    ),
  ).toBe(true);
  expect((await draft.inputValue()) === text).toBe(true);
  await draft.fill("READY");
  await expect(save).toBeEnabled();
  await expect(draft).not.toHaveAccessibleDescription(/65536/);
});

for (const [language, theme, t] of [
  ["en", "light", en],
  ["zh", "dark", zhCN],
] as const) {
  test(`held Enter cannot arm line input or convert the send draft (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 760, height: 640 });
    await seedWorkbenchFixture(page, {
      language,
      theme,
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: /Virtual serial$/ }).click();
    const send = page.getByRole("region", {
      name: t["workbench.send"],
      exact: true,
    });
    const draft = send.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    const mode = (name: string) =>
      send.getByRole("radio", { name, exact: true });
    const text = mode(t["workbench.text"]);
    const line = mode(t["workbench.lineInput"]);
    const hex = mode("HEX");
    const expand = send.getByRole("button", {
      name: t["workbench.expandSendEscapes"],
    });
    const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
    const original = "AT\\r";
    await draft.fill(original);
    await text.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.press("ArrowRight");
    await expect(line).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.screenshot({
      path: info.outputPath("line-held.png"),
      animations: "disabled",
    });
    await expect(text).toBeChecked();
    await expect(draft).toHaveValue(original);
    await page.keyboard.press("Enter");
    await expect(line).toBeChecked();
    const hint = send.getByTitle(t["workbench.lineHint"], { exact: true });
    await expect(hint).toBeVisible();
    await expect(draft).toHaveAccessibleDescription(t["workbench.lineHint"]);
    await page.setViewportSize({ width: 320, height: 680 });
    await expect(hint).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("line-ready.png"),
      animations: "disabled",
    });
    await draft.focus();
    await draft.dispatchEvent("compositionstart");
    await expect(hint).toBeHidden();
    await page.keyboard.press("Enter");
    await draft.dispatchEvent("compositionend");
    await expect(draft).toHaveValue(original);
    await expect(hint).toBeVisible();
    expect(await writes()).toEqual([]);
    await page.setViewportSize({ width: 760, height: 640 });
    await text.click();
    await expect(hint).toBeHidden();
    await text.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(expand).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.screenshot({
      path: info.outputPath("expand-held.png"),
      animations: "disabled",
    });
    await expect(draft).toHaveValue(original);
    await expect(text).toBeChecked();
    await expect(expand).toBeFocused();
    expect(await writes()).toEqual([]);
    await expand.press("Enter");
    await expect(hex).toBeChecked();
    await expect(draft).toHaveValue("41 54 0D");
    await expect(draft).toBeFocused();
    await expect(hint).toBeHidden();
    expect(await writes()).toEqual([]);
  });
}

for (const action of ["send", "saveDrafts", "clearDraft"] as const) {
  test(`pointer down during draft composition cannot trigger ${action} on blur`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1120, height: 740 });
    const language = action === "send" ? "zh" : "en";
    const words = language === "zh" ? zhCN : en;
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: /Virtual serial$/ }).click();
    const panel = page.getByRole("region", {
      name: words["workbench.send"],
      exact: true,
    });
    const draft = panel.getByRole("textbox", {
      name: words["workbench.draft"],
      exact: true,
    });
    const button = panel.getByRole("button", {
      name: words[`workbench.${action}`],
      exact: true,
    });
    await draft.fill("AT+");
    await draft.press("End");
    await expect(button).toBeEnabled();
    const snapshot = () =>
      page.evaluate(() => ({
        sent: window.workbenchFixture.sentBytes,
        saved: window.workbenchFixture.clientStateWrites.map(
          (write) => write.drafts,
        ),
      }));
    const initial = await snapshot();
    await withComposition(page, async (compose, commit) => {
      await compose("ceshi");
      await expect(draft).toHaveValue("AT+ceshi");
      await expect(button).toBeDisabled();
      await panel.screenshot({
        path: info.outputPath("composing-" + action + ".png"),
      });
      const box = await button.boundingBox();
      if (!box) throw new Error("Missing draft action");
      // 复现按下、失焦到点击的实际顺序，不等选词结束后再点击。
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      expect(await snapshot()).toEqual(initial);
      await expect(draft).toHaveValue("AT+ceshi");
      await expect(draft).toBeFocused();
      // 释放前确认选词，原按压也不应被重新启用的按钮接管。
      await page.mouse.down();
      try {
        await commit("测试");
        await expect(button).toBeEnabled();
      } finally {
        await page.mouse.up();
      }
    });
    await expect(draft).toHaveValue("AT+测试");
    expect(await snapshot()).toEqual(initial);
    await expect(button).toBeEnabled();
    await button.click();
    if (action === "send") {
      await expect
        .poll(async () => (await snapshot()).sent)
        .toEqual([Buffer.from("AT+测试").toString("base64")]);
    } else {
      if (action === "clearDraft") await expect(draft).toHaveValue("");
      else
        await expect
          .poll(async () =>
            Object.values((await snapshot()).saved.at(-1) ?? {}),
          )
          .toContain("AT+测试");
      expect((await snapshot()).sent).toEqual([]);
    }
  });
}

test("held Enter after Chromium composition stays inert across save and clear", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page.getByRole("button", { name: /Virtual serial$/ }).click();
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  const save = page.getByRole("button", {
    name: zhCN["workbench.saveDrafts"],
    exact: true,
  });
  const clear = page.getByRole("button", {
    name: zhCN["workbench.clearDraft"],
    exact: true,
  });
  await draft.fill("AT+");
  await draft.press("End");
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.clientStateWrites.length);
  const baseline = await writes();
  await withComposition(page, async (compose, commit) => {
    await compose("ni");
    await page.keyboard.down("Enter");
    try {
      await commit("你");
      await expect(draft).toHaveValue("AT+你");
      await page.keyboard.press("Shift+Tab");
      await expect(clear).toBeFocused();
      await page.keyboard.down("Enter");
      await save.focus();
      await page.keyboard.down("Enter");
      await expect(save).toBeFocused();
      await expect(draft).toHaveValue("AT+你");
    } finally {
      await page.keyboard.up("Enter");
    }
    expect(await writes()).toBe(baseline);
    await draft.focus();
    await compose("hao");
    await expect(draft).toHaveValue("AT+你hao");
    await compose("");
    await expect(draft).toHaveValue("AT+你");
    await expect(save).toBeEnabled();
    await expect(clear).toBeEnabled();
  });
  await page.screenshot({ path: info.outputPath("ime-enter-release.png") });
  await save.press("Enter");
  await expect(save).toBeDisabled();
  await expect(draft).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(await writes()).toBe(baseline + 1);
});

test("holding Enter across save and clear never erases or persists a draft by repeat", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { drafts: { unconnected: "SAVED" } });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  const clear = page.getByRole("button", {
    name: "Clear send draft",
    exact: true,
  });
  await expect(draft).toHaveValue("SAVED");
  await draft.fill("KEEP");
  await save.focus();
  await page.keyboard.down("Enter");
  await expect(save).toBeDisabled();
  await expect(draft).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(clear).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(draft).toHaveValue("KEEP");
  await expect(clear).toBeFocused();
  await page.screenshot({ path: info.outputPath("held-enter-clear.png") });
  await page.keyboard.down("Enter");
  await expect(draft).toHaveValue("");
  await expect(draft).toBeFocused();
  await expect(save).toBeEnabled();
  await save.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(save).toBeFocused();
  await expect(save).toBeEnabled();
  await expect(draft).toHaveValue("");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() =>
      Object.values(
        window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
      ),
    ),
  ).toEqual(["KEEP"]);
});

test("a second draft save survives a delayed first write and a window reload without sending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { drafts: { unconnected: "SAVED" } });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  await expect(draft).toHaveValue("SAVED");
  await draft.fill("FIRST");
  const offset = await page.evaluate(() => {
    window.workbenchFixture.holdNextClientSave = true;
    return window.workbenchFixture.clientStateWrites.length;
  });
  await save.click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseClientSave),
    )
    .toBe(true);
  await draft.fill("LATEST");
  await save.click();
  await expect(draft).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.releaseClientSave?.());
  await expect
    .poll(() =>
      page.evaluate(
        (offset) =>
          window.workbenchFixture.clientStateWrites
            .slice(offset)
            .map((s) => Object.values(s.drafts)),
        offset,
      ),
    )
    .toEqual([["FIRST"], ["LATEST"]]);
  await expect(save).toBeDisabled();
  await expect(draft).toHaveValue("LATEST");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.reload();
  await expect(draft).toHaveValue("LATEST");
  await expect(save).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("cancelling quit keeps a late draft save as the baseline for the next edit", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { drafts: { unconnected: "A" } });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  const dialog = page.getByRole("dialog", { name: en["lifecycle.title"] });
  const proceed = dialog.getByRole("button", { name: en["lifecycle.save"] });
  const replies = () =>
    page.evaluate(() => window.workbenchFixture.lifecycleReplies);
  const work = () =>
    page.evaluate(() => window.workbenchFixture.windowWorkNames);
  const saved = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.clientStateWrites.at(-1)?.drafts.unconnected,
    );
  await expect(draft).toHaveValue("A");
  await draft.fill("B");
  await expect.poll(work).toEqual(["unsaved"]);
  await page.evaluate(() => {
    window.workbenchFixture.holdNextClientSave = true;
    window.workbenchFixture.requestLifecycle(1, "quit");
  });
  await proceed.click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseClientSave),
    )
    .toBe(true);
  await dialog
    .getByRole("button", { name: en["common.cancel"], exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect.poll(replies).toEqual([{ id: 1, approved: false }]);
  await page.evaluate(() => window.workbenchFixture.releaseClientSave?.());
  await expect.poll(saved).toBe("B");
  await expect(draft).toHaveValue("B");
  await expect(save).toBeDisabled();
  await expect.poll(work).toEqual([]);

  await draft.fill("A");
  await expect(save).toBeEnabled();
  await expect.poll(work).toEqual(["unsaved"]);
  await page.evaluate(() =>
    window.workbenchFixture.requestLifecycle(2, "quit"),
  );
  await expect(dialog).toBeVisible();
  await proceed.click();
  await expect.poll(replies).toEqual([
    { id: 1, approved: false },
    { id: 2, approved: true },
  ]);
  await expect.poll(saved).toBe("A");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.reload();
  await expect(draft).toHaveValue("A");
  await expect(save).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("cancelling restart with Escape while saving keeps the draft editable", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { drafts: { unconnected: "A" } });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const save = page.getByRole("button", { name: "Save drafts", exact: true });
  const dialog = page.getByRole("dialog", { name: en["lifecycle.title"] });
  const cancel = dialog.getByRole("button", {
    name: en["common.cancel"],
    exact: true,
  });
  const replies = () =>
    page.evaluate(() => window.workbenchFixture.lifecycleReplies);
  await expect(draft).toHaveValue("A");
  await draft.fill("B");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.windowWorkNames))
    .toEqual(["unsaved"]);
  const original = await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.holdNextClientSave = true;
    fixture.requestLifecycle(3, "restart", ["main", "secondary"]);
    return performance.timeOrigin;
  });
  await expect(dialog).toHaveAccessibleDescription(
    en["lifecycle.description"]
      .replace("{action}", en["lifecycle.restartWork"])
      .replace("{count}", "2"),
  );
  const cancelBefore = await cancel.boundingBox();
  await dialog
    .getByRole("button", { name: en["lifecycle.save"] })
    .press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseClientSave),
    )
    .toBe(true);
  await expect(cancel).toBeFocused();
  expect((await cancel.boundingBox())?.y).toBe(cancelBefore?.y);
  for (const flags of [{ repeat: true }, { isComposing: true }]) {
    await cancel.dispatchEvent("keydown", { key: "Escape", ...flags });
    await expect(dialog).toHaveAttribute("data-lifecycle-phase", "saving");
    await expect(cancel).toBeFocused();
    expect(await replies()).toEqual([]);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toBeFocused();
  await expect.poll(replies).toEqual([{ id: 3, approved: false }]);
  await page.evaluate(() => window.workbenchFixture.releaseClientSave?.());
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.clientStateWrites.at(-1)?.drafts.unconnected,
      ),
    )
    .toBe("B");
  await expect(save).toBeDisabled();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("B");
  await draft.fill("C");
  await expect(save).toBeEnabled();
  await expect(draft).toHaveValue("C");
  expect(await replies()).toEqual([{ id: 3, approved: false }]);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(original);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const)
  test(`clearing a send draft preserves the other view and immediately saves and sends its latest text (${language})`, async ({
    page,
  }, info) => {
    const words = language === "zh" ? zhCN : en;
    await seedWorkbenchFixture(page, {
      language,
      sidebarCollapsed: true,
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${words["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: words["workbench.closeSession"],
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      page.getByRole("tab", { name: "Virtual serial", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    const draft = page.getByRole("textbox", {
      name: words["workbench.draft"],
      exact: true,
    });
    await draft.fill("FIRST DRAFT");
    await page
      .getByRole("button", {
        name: words["workbench.duplicateView"],
        exact: true,
      })
      .click();
    const tabs = page
      .getByRole("tablist", { name: words["workbench.sessions"] })
      .getByRole("tab");
    await expect(tabs).toHaveCount(2);
    await draft.fill("SECOND DRAFT");
    await tabs.nth(0).click();
    await expect(draft).toHaveValue("FIRST DRAFT");
    const clear = page.getByRole("button", {
      name: words["workbench.clearDraft"],
      exact: true,
    });
    await clear.click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("");
    await expect(clear).toBeDisabled();
    await expect(
      page.getByRole("note", { name: words["workbench.draftByteCount"] }),
    ).toHaveText("0 B");
    await page.screenshot({ path: info.outputPath("send-draft-erased.png") });
    await tabs.nth(1).click();
    await expect(draft).toHaveValue("SECOND DRAFT");
    await draft.press("End");
    await draft.press("0");
    await draft.press("Shift+ArrowLeft");
    const save = page.getByRole("button", {
      name: words["workbench.saveDrafts"],
      exact: true,
    });
    await save.focus();
    await page.keyboard.down("Enter");
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.values(
            window.workbenchFixture.clientStateWrites.at(-1)?.drafts ?? {},
          ),
        ),
      )
      .toEqual(expect.arrayContaining(["", "SECOND DRAFT0"]));
    await expect(save).toBeDisabled();
    await expect(draft).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(draft).toHaveValue("SECOND DRAFT0");
    expect(
      await draft.evaluate((input: HTMLTextAreaElement) => [
        input.selectionStart,
        input.selectionEnd,
      ]),
    ).toEqual([12, 13]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await page.screenshot({ path: info.outputPath("send-draft-saved.png") });
    await page
      .getByRole("button", { name: words["workbench.send"], exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.at(-1)))
      .toBe(Buffer.from("SECOND DRAFT0").toString("base64"));
  });

for (const [platform, modifier] of [
  ["Windows NT 10.0", "Control"],
  ["Macintosh; Intel Mac OS X 10_15_7", "Meta"],
] as const) {
  test.describe(`send draft with ${modifier}`, () => {
    // Desktop Chrome 的默认标识与执行测试的系统可能不同。
    test.use({ userAgent: `Mozilla/5.0 (${platform})` });
    test("the Quick actions shortcut works in drafts and on the send button without sending", async ({
      page,
    }) => {
      await seedWorkbenchFixture(page, { language: "en" });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const send = page.getByRole("region", { name: "Send", exact: true });
      const draft = send.getByRole("textbox", { name: "Send draft" });
      await draft.fill("AT+KEEP");
      const binding = modifier + "+Shift+Enter";
      await page.keyboard.press("F1");
      const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
      const name = "Change shortcut for Quick actions";
      await help.getByRole("button", { name }).click();
      await help.getByRole("textbox", { name }).press(binding);
      await help.getByRole("button", { name: "Save", exact: true }).click();
      await page.keyboard.press("Escape");
      await expect(help).toBeHidden();

      const palette = page.getByRole("dialog", { name: "Quick actions" });
      for (const mode of ["Text", "Line"]) {
        await send.getByRole("radio", { name: mode, exact: true }).click();
        await draft.press(binding);
        await expect(palette).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(palette).toBeHidden();
        await expect(draft).toHaveValue("AT+KEEP");
      }
      const button = send.getByRole("button", { name: "Send", exact: true });
      await button.focus();
      await page.keyboard.down(modifier);
      await page.keyboard.down("Shift");
      await page.keyboard.down("Enter");
      await expect(palette).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Shift");
      await page.keyboard.up(modifier);
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(palette).toBeHidden();
      await button.press("Alt+Enter");
      await draft.focus();
      await draft.dispatchEvent("compositionstart");
      await draft.press(binding);
      await draft.dispatchEvent("compositionend");
      await expect(palette).toBeHidden();
      await draft.press("Shift+Enter");
      await draft.press("Alt+Enter");
      await expect(draft).toHaveValue("AT+KEEP");
      const writes = () =>
        page.evaluate(() => window.workbenchFixture.sentBytes);
      expect(await writes()).toEqual([]);
      await draft.press(modifier + "+Enter");
      await expect
        .poll(writes)
        .toEqual([Buffer.from("AT+KEEP").toString("base64")]);
    });

    test("held window shortcut cannot replace selected draft text when modifiers are released", async ({
      page,
    }, info) => {
      await seedWorkbenchFixture(page, {
        language: "en",
        shortcutOverrides: {
          "open-window": {
            key: "Enter",
            primary: true,
            alt: false,
            shift: true,
          },
        },
      });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const send = page.getByRole("region", { name: "Send", exact: true });
      const draft = send.getByRole("textbox", {
        name: "Send draft",
        exact: true,
      });
      await draft.fill("AT+KEEP");
      await draft.selectText();
      await page.keyboard.down(modifier);
      await page.keyboard.down("Shift");
      await page.keyboard.down("Enter");
      const calls = () =>
        page.evaluate(() => window.workbenchFixture.otherWindowRequests.length);
      await expect.poll(calls).toBe(1);
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue("AT+KEEP");
      await page.keyboard.up(modifier);
      await page.keyboard.down("Enter");
      await page.keyboard.up("Shift");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await page.screenshot({
        path: info.outputPath("window-shortcut-selection.png"),
      });
      expect(await calls()).toBe(1);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
      await expect(draft).toHaveValue("AT+KEEP");
      expect(
        await draft.evaluate((input: HTMLTextAreaElement) => [
          input.selectionStart,
          input.selectionEnd,
        ]),
      ).toEqual([0, 7]);
      await page.keyboard.down("Shift");
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await page.keyboard.up("Shift");
      await expect(draft).toHaveValue("\n\n");
    });

    test("held send shortcut keeps the selected draft when the modifier is released first", async ({
      page,
    }) => {
      await seedWorkbenchFixture(page, { language: "en", readOnly: true });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const send = page.getByRole("region", { name: "Send", exact: true });
      const draft = send.getByRole("textbox", {
        name: "Send draft",
        exact: true,
      });
      await expect(
        send.getByRole("button", { name: "Send", exact: true }),
      ).toHaveAccessibleDescription("Read only");
      await draft.fill("AT+KEEP");
      await expect(draft).toHaveValue("AT+KEEP");
      await draft.selectText();
      expect(
        (await draft.getAttribute("aria-keyshortcuts"))?.split(" "),
      ).toContain(`${modifier}+Enter`);
      await page.keyboard.down(modifier);
      await page.keyboard.down("Enter");
      await page.keyboard.up(modifier);
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(draft).toHaveValue("AT+KEEP");
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(draft).toHaveValue("\n\n");
      // 组字事件由测试注入，重复回车使用浏览器按键，核对默认换行不会覆盖选区。
      await draft.fill("AT+保留");
      await page.keyboard.down("Enter");
      await expect(draft).toHaveValue("AT+保留\n");
      await draft.selectText();
      await draft.dispatchEvent("compositionstart");
      await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      await draft.dispatchEvent("compositionend");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(draft).toHaveValue("AT+保留\n");
      await page.keyboard.press("Enter");
      await expect(draft).toHaveValue("\n");
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    });
  });
}
