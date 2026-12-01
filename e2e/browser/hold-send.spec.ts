import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("one send button handles short presses and repeating in the active workbench", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    manualSendReceipts: true,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const send = page.getByRole("region", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft" });
  const button = send.getByRole("button", { name: "Send", exact: true });
  await draft.fill("at");
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await menu.press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Character remapping", exact: true })
    .click();
  const mapping = page.getByRole("dialog", {
    name: "Character remapping",
    exact: true,
  });
  await mapping
    .getByRole("radio", { name: "Send preview", exact: true })
    .click();
  await mapping
    .getByRole("combobox", { name: "Letter case", exact: true })
    .click();
  await page.getByRole("option", { name: "Uppercase", exact: true }).click();
  await mapping
    .getByRole("button", { name: "Apply to send", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(mapping).toBeHidden();
  const written = () =>
    page.evaluate(() => window.workbenchFixture.sentBytes.length);

  for (const width of [420, 1240]) {
    await page.setViewportSize({ width, height: 610 });
    await expect(send.locator(".workbench-compose-body button")).toHaveCount(1);
    const [editor, action] = await Promise.all([
      send.locator(".workbench-draft-frame").boundingBox(),
      button.boundingBox(),
    ]);
    if (!editor || !action) throw new Error("Missing composer bounds");
    expect(action.y).toBe(editor.y);
    expect(action.height).toBe(editor.height);
    expect(editor.x + editor.width).toBeLessThan(action.x);
    expect(action.x + action.width).toBeLessThanOrEqual(width);
  }
  await send.screenshot({ path: info.outputPath("send-wide.png") });

  await page.setViewportSize({ width: 420, height: 610 });
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await expect(button).toHaveAccessibleDescription(/Hold to repeat/);
  await button.click();
  await expect.poll(written).toBe(1);
  await button.press("Enter");
  await expect.poll(written).toBe(2);
  await button.press("Space");
  await expect.poll(written).toBe(3);
  await button.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(349);
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await page.clock.runFor(400);
  expect(await written()).toBe(3);
  const bounds = await button.boundingBox();
  if (!bounds) throw new Error("Missing narrow send button");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x - 90, y);
  await page.mouse.up();
  await page.clock.runFor(400);
  expect(await written()).toBe(3);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.clock.runFor(350);
  await expect.poll(written).toBe(4);
  await page.clock.runFor(180);
  await expect.poll(written).toBe(5);
  await expect(button).toHaveAttribute("aria-busy", "true");
  await send.screenshot({ path: info.outputPath("hold-send-narrow.png") });
  await page.mouse.up();
  await page.clock.runFor(500);
  expect(await written()).toBe(5);

  await page.mouse.down();
  await page.clock.runFor(350);
  await expect.poll(written).toBe(6);
  await page.mouse.move(bounds.x - 90, bounds.y - 15);
  await page.mouse.up();
  await page.clock.runFor(500);
  expect(await written()).toBe(6);

  await button.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(350);
  await expect.poll(written).toBe(7);
  await draft.focus();
  await page.clock.runFor(500);
  expect(await written()).toBe(7);
  await page.keyboard.up("Space");

  await page.evaluate(() => {
    window.workbenchFixture.manualSendAcceptedBytes = 1;
  });
  await button.focus();
  await page.keyboard.down("Enter");
  await page.clock.runFor(350);
  await expect.poll(written).toBe(8);
  await expect(button).not.toHaveAttribute("aria-busy");
  await page.clock.runFor(500);
  await page.keyboard.up("Enter");
  expect(await written()).toBe(8);
  await expect(draft).toHaveValue("at");
  const inputs = await page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter(({ actionId }) => actionId === "session.tx")
      .map(({ params }) => params.sourceText),
  );
  expect(inputs).toHaveLength(8);
  for (const input of inputs)
    expect(input).toMatchObject({
      utf8Base64: "YXQ=",
      mapping: { letterCase: "upper" },
    });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    Array(8).fill("QVQ="),
  );

  await page.evaluate(() => {
    delete window.workbenchFixture.manualSendAcceptedBytes;
  });
  await button.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(350);
  await expect.poll(written).toBe(9);
  expect(
    await page.evaluate(() => window.workbenchFixture.failHost()),
  ).toBeGreaterThan(0);
  await expect(button).toBeDisabled();
  await page.clock.runFor(500);
  expect(await written()).toBe(9);
  await page.keyboard.up("Space");
});
