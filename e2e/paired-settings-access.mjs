import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";

export async function checkPairedSettings({
  page,
  entry,
  root,
  output,
  cli,
  hostTarget,
  requireSucceeded,
}) {
  const target = join(root, "shared.json");
  const params = join(root, "empty.json");
  await writeFile(
    target,
    JSON.stringify({
      hostId: hostTarget.hostId,
      kind: "settings",
      id: "shared",
    }),
  );
  await writeFile(params, "{}");
  const shared = async () =>
    (
      await cli(
        "query",
        "settings.read",
        "--target-json",
        target,
        "--params-json",
        params,
      )
    ).result.value.document;
  let writes = 0;
  let actorId;
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { body } = JSON.parse(payload);
      if (
        body.request?.method === "action.invoke" &&
        body.request.params?.actionId === "settings.save"
      )
        writes++;
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { body } = JSON.parse(payload);
      const attached = body.reply?.result;
      if (attached?.clientId === entry.clientId && attached.requestContext)
        actorId = attached.actorId;
    });
  });
  await page.goto(entry.url);
  await page.locator("#browser-pairing-code").fill(entry.pairingCode);
  await page.getByRole("button", { name: /^(连接|Connect)$/ }).click();
  await expect(page.locator("#browser-pairing-code")).toHaveCount(0);
  await page.getByRole("link", { name: /^(Settings|设置)$/ }).click();
  const local = page.locator("#settings-sidebarCollapsed").getByRole("switch");
  const reset = page.getByRole("button", {
    name: /^(Reset preferences|重置偏好)$/,
  });
  const hint = page.locator("#settings-reset-hint");
  const setAccess = async (allowed) => {
    assert.ok(actorId);
    const path = join(root, allowed ? "grant.json" : "revoke.json");
    await writeFile(
      path,
      JSON.stringify({
        ...(allowed ? { clientId: entry.clientId } : { actorId }),
        permissions: ["settings.modify"],
        targets: [hostTarget],
      }),
    );
    const result = await cli(
      allowed ? "authorize" : "revoke",
      "--params-json",
      path,
    );
    await requireSucceeded(result.result.operation);
  };
  await expect(local).toBeVisible();
  await expect(hint).toContainText(/共享设置只读|read-only/);
  await expect(reset).toBeDisabled();
  await page.screenshot({ path: join(output, "initial.png") });
  const before = await shared();
  const theme = page.locator("[data-theme-control]");
  const language = page.locator("#settings-language").getByRole("combobox");
  const font = page
    .locator("#settings-terminalTypography input[type=text]")
    .first();
  const apply = page.getByRole("button", {
    name: /^(应用终端排版|Apply terminal typography)$/,
  });
  const toggle = page
    .locator("#settings-terminalTypography")
    .getByRole("switch");
  const controls = [
    theme,
    language,
    toggle,
    page.locator("#settings-theme button").first(),
    page.locator("#settings-font").getByRole("combobox"),
    page.locator("#settings-accent button").first(),
    page.locator("#settings-radius button").first(),
    page.locator("#settings-motion button").first(),
    page.locator("#settings-fontSize button").first(),
    page.locator("#settings-skin input[type=radio]").first(),
    page.getByRole("button", { name: /^(导入配色|Import colors)$/ }),
  ];
  for (const control of controls) await expect(control).toBeDisabled();
  await expect(font).not.toBeEditable();
  const view = page.getByText(/^(视图|View)$/).first();
  await view.click();
  const choices = page.getByRole("menuitemradio");
  await expect(choices).toHaveCount(3);
  for (const choice of await choices.all()) await expect(choice).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(choices).toHaveCount(0);
  const checkCommand = async (allowed) => {
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog");
    await expect(palette.getByRole("combobox")).toBeFocused();
    const option = palette.getByText(/^(切换主题|Toggle theme)$/);
    if (allowed) await expect(option).toBeVisible();
    else await expect(option).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
  };
  await checkCommand(false);
  await theme.focus();
  await page.keyboard.press("Enter");
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: /^(导出配色|Export colors)$/ })
    .click();
  assert.equal((await download).suggestedFilename(), "workbench-colors.json");
  assert.equal(writes, 0);
  assert.deepEqual(await shared(), before);
  const initial = await local.isChecked();
  await local.click();
  await expect(local).toBeChecked({ checked: !initial });
  await expect(reset).toBeDisabled();
  await setAccess(true);
  await expect(reset).toBeEnabled();
  for (const control of controls) await expect(control).toBeEnabled();
  await checkCommand(true);
  await font.fill("Consolas, monospace");
  await expect(apply).toBeEnabled();
  await setAccess(false);
  await expect(apply).toBeDisabled();
  await expect(toggle).toBeDisabled();
  await expect(font).not.toBeEditable();
  await font.blur();
  await expect(font).toHaveValue("Consolas, monospace");
  await page.locator("#settings-terminalTypography").scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, "draft.png") });
  await page
    .getByRole("button", {
      name: /^(复原终端排版|Revert terminal typography)$/,
    })
    .click();
  await expect(apply).toBeHidden();
  assert.equal(writes, 0);
  await setAccess(true);
  await expect(reset).toBeEnabled();
  await reset.click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", {
    name: /^(Reset preferences|重置偏好)$/,
  });
  await expect(confirm).toBeEnabled();
  await confirm.focus();
  await setAccess(false);
  await expect(dialog).toContainText(/共享设置只读|read-only/);
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByText(/共享设置只读|read-only/)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: join(output, "revoked.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(hint).toBeFocused();
  await expect(local).toBeChecked({ checked: !initial });
  assert.equal(writes, 0);
  assert.deepEqual(await shared(), before);
  await setAccess(true);
  await expect(reset).toBeEnabled();
  await reset.click();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(local).toBeChecked({ checked: initial });
  const after = await shared();
  assert.equal(writes, 1);
  assert.equal(BigInt(after.revision), BigInt(before.revision) + 1n);
  await page.reload();
  await expect(local).toBeChecked({ checked: initial });
  assert.equal(writes, 1);
  await expect(language).toBeEnabled();
  await language.click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect.poll(async () => (await shared()).value.language).toBe("en");
  await setAccess(false);
  await expect(theme).toBeDisabled();
  await expect(language).toBeDisabled();
  await checkCommand(false);
  await page.setViewportSize({ width: 390, height: 740 });
  await page
    .getByText(/Shared settings are read-only/)
    .first()
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, "appearance-en.png") });
  assert.equal(writes, 2);
  return { writes, changed: before.revision !== after.revision };
}
