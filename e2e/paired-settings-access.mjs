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
  await expect(hint).toContainText(/只能读取|read-only/);
  await expect(reset).toBeDisabled();
  await page.screenshot({ path: join(output, "initial.png") });
  const before = await shared();
  const initial = await local.isChecked();
  await local.click();
  await expect(local).toBeChecked({ checked: !initial });
  await expect(reset).toBeDisabled();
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
  await expect(dialog).toContainText(/只能读取|read-only/);
  await expect(confirm).toBeDisabled();
  await expect(dialog.getByText(/只能读取|read-only/)).toBeFocused();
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
  return { writes, changed: before.revision !== after.revision };
}
