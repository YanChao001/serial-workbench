import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function verifyHistory({
  page,
  transmit,
  reloadSession,
  writes,
  sessionId,
  epoch,
  lines,
}) {
  const history = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  const rows = history.locator("ul > li");
  const search = history.getByRole("searchbox");
  async function open(count) {
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: "Send history", exact: true })
      .click();
    await expect(search).toBeFocused();
    await expect(rows).toHaveCount(count);
  }
  async function source(row) {
    await expect(row).toContainText("COM42");
    await expect(row).toContainText(sessionId + " [" + epoch + "]");
    const time = await row.locator("time").getAttribute("datetime");
    assert.ok(Number.isFinite(Date.parse(time)));
    await expect(row.locator("time")).toHaveText(time);
    const id = (await row.locator("label").innerText())
      .split(" · ")
      .at(-1)
      .trim();
    assert.ok(id);
    return { id, time };
  }

  await transmit("FIRST");
  await open(1);
  const first = await source(rows.first());
  await history.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(
    history.getByRole("button", { name: "Unpin", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await reloadSession();
  assert.equal(writes.length, 1);
  await transmit("SECOND");
  await open(2);
  await expect(
    rows.first().getByRole("button", { name: "Unpin", exact: true }),
  ).toBeEnabled();
  assert.deepEqual(await source(rows.first()), first);
  const second = await source(rows.last());
  assert.notEqual(first.id, second.id);
  await search.fill("not-a-retained-send");
  await expect(rows).toHaveCount(0);
  await search.fill(first.time);
  await expect(rows.filter({ hasText: first.id })).toHaveCount(1);
  await search.fill(sessionId);
  await expect(rows).toHaveCount(2);
  await search.fill("COM42");
  await expect(rows).toHaveCount(2);
  // 固定项排在首行，反向勾选确认按预览顺序发送。
  for (const entry of [second, first]) {
    await search.fill(entry.id);
    await expect(rows).toHaveCount(1);
    await rows.getByRole("checkbox").check();
  }
  await search.clear();
  await history.getByRole("button", { name: "Preview selected bytes" }).click();
  await expect(
    history.getByText("Resend to COM42 · " + sessionId + " [" + epoch + "]"),
  ).toBeVisible();
  const preview = history.locator("ol > li");
  await expect(preview).toHaveCount(2);
  await expect(preview.locator("code")).toHaveText([
    "53 45 43 4F 4E 44",
    "46 49 52 53 54",
  ]);
  await expect(preview.first()).toContainText(second.id);
  await expect(preview.last()).toContainText(first.id);
  const previewWrites = writes.length;
  assert.equal(previewWrites, 2);
  process.stdout.write("history-preview\n");
  assert.equal((await lines.next()).value, "continue");
  await history
    .getByRole("button", { name: "Resend in preview order" })
    .click();
  const status = history.getByRole("status");
  await expect(status).toContainText("All 2 writes confirmed.");
  await expect(status).toContainText("Last admitted operation ");
  const lastAccepted = (await status.innerText())
    .split("Last admitted operation ")
    .at(-1)
    .trim();
  assert.deepEqual(
    writes,
    Array.from({ length: 4 }, () => [sessionId, epoch]),
  );
  return {
    history: { sourceIds: [first.id, second.id], lastAccepted, previewWrites },
  };
}
