import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { observeLargeTx } from "../large-tx-observation";

test("large send observation catches a close lock even between two frames", async ({
  page,
}) => {
  await page.setContent('<button aria-label="Close session">Close</button>');
  await page.evaluate(observeLargeTx);
  const samples = await page.evaluate(async () => {
    const close = document.querySelector("button")!;
    const observation = window.__workbenchLargeTx!;
    close.disabled = true;
    close.disabled = false;
    await new Promise(requestAnimationFrame);
    observation.stop();
    return observation.samples;
  });
  expect(samples).toContainEqual(
    expect.objectContaining({ source: "frame", closeDisabled: false }),
  );
  expect(samples).toContainEqual(
    expect.objectContaining({ source: "mutation", closeDisabled: true }),
  );
  expect(await page.evaluate(() => window.__workbenchLargeTx)).toBeUndefined();
});

test("send descriptions follow the draft without laying out hidden text or taking focus", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const send = page.getByRole("region", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft" });
  const button = send.getByRole("button", { name: "Send", exact: true });
  const empty = "Enter text or HEX bytes to send";
  await expect(button).toHaveAccessibleDescription(empty);
  await draft.fill("s");
  await expect(button).toHaveAccessibleDescription(/Hold to repeat/);
  await expect(draft).toBeFocused();
  expect(
    await button.evaluate((node) => {
      const id = node.getAttribute("aria-describedby");
      return id && document.getElementById(id)?.getClientRects().length;
    }),
  ).toBe(0);

  await draft.fill("");
  await expect(button).toHaveAccessibleDescription(empty);
  await expect(draft).toBeFocused();
  await draft.fill("at");
  await expect(button).toBeEnabled();
  await button.hover();
  const tooltip = page.locator(".workbench-icon-tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("Hold to repeat");
  await expect(draft).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes.length),
  ).toBe(0);
});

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
  await button.focus();
  await button.press("Shift+Enter");
  await button.press("Shift+Space");
  await page.keyboard.down("Shift");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.clock.runFor(550);
  await page.keyboard.up("Enter");
  await page.keyboard.up("Shift");
  expect(await written()).toBe(0);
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

test("a released hold keeps its pending receipt and distinguishes unknown bytes from rejection", async ({
  page,
}, info) => {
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
  const busy = send.getByRole("button", { name: "Sending", exact: true });
  const details = send.getByRole("button", { name: "Receipt", exact: true });
  const receipt = page.getByRole("status", { name: "Receipt", exact: true });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId === "session.tx")
        .map(({ params }) => params.bytesBase64),
    );

  await draft.fill("NO");
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(() => {
    window.workbenchFixture.manualSendAcceptedBytes = 0;
  });
  await button.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(350);
  await expect.poll(calls).toHaveLength(1);
  await expect(button).not.toHaveAttribute("aria-busy");
  await page.clock.runFor(500);
  await page.keyboard.up("Space");
  await details.click();
  await expect(receipt).toContainText("Rejected");
  await expect(receipt).toContainText("Bytes not accepted by backend: [0, 2)");
  await expect(receipt).not.toContainText("Bytes with unknown outcome");
  await page.keyboard.press("Escape");

  await draft.fill("DATA");
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.manualSendAcceptedBytes = 1;
    fixture.manualSendUnknownBytes = 2;
    fixture.manualSendState = "queued";
  });
  await button.focus();
  await page.keyboard.down("Space");
  await page.clock.runFor(350);
  await expect.poll(calls).toHaveLength(2);
  await expect(button).toBeFocused();
  await page.keyboard.up("Space");
  await expect(busy).toBeDisabled();
  await page.clock.runFor(200);
  await expect(busy).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  expect(await calls()).toHaveLength(2);
  await details.click();
  await expect(receipt).toContainText("manual-tx-2");
  await expect(receipt).toContainText("Queued");
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = "running";
  });
  await page.clock.runFor(500);
  await expect(receipt).toContainText("Running");
  await page.keyboard.press("Escape");
  await draft.fill("NEXT");
  await draft.press("Control+Enter");
  await page.clock.runFor(500);
  await expect(busy).toBeDisabled();
  expect(await calls()).toHaveLength(2);

  await page.evaluate(() => {
    delete window.workbenchFixture.manualSendState;
  });
  await page.clock.runFor(500);
  await expect(button).toBeEnabled();
  await expect(button).not.toHaveAttribute("aria-busy");
  await expect(draft).toHaveValue("NEXT");
  await details.click();
  await expect(receipt).toContainText("manual-tx-2");
  await expect(receipt).toContainText("Outcome unknown");
  await expect(receipt).toContainText(
    "before resending to avoid duplicate writes",
  );
  await expect(receipt).not.toContainText(/Rejected|Completed/);
  await expect(receipt).toContainText("Requested bytes: [2, 6)");
  await expect(receipt).toContainText("Bytes accepted by backend: [2, 3)");
  await expect(receipt).toContainText("Bytes with unknown outcome: [3, 5)");
  await expect(receipt).toContainText("Bytes not accepted by backend: [5, 6)");
  await expect(receipt).toContainText("No device acknowledgement provided");
  await page.setViewportSize({ width: 360, height: 660 });
  await page.clock.runFor(250);
  await expect(receipt.getByText(/before resending/)).toBeInViewport({
    ratio: 1,
  });
  await expect(receipt.getByText(/No device acknowledgement/)).toBeInViewport({
    ratio: 1,
  });
  await page.screenshot({
    path: info.outputPath("receipt-unknown.png"),
    animations: "disabled",
  });
  await expect(receipt).toContainText("Virtual serial");
  await page.keyboard.press("Escape");
  // 退场动画由浏览器计时，卸载后才会排入恢复焦点的任务。
  await expect(page.locator(".workbench-send-receipt")).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(details).toBeFocused();
  expect(await calls()).toEqual([
    Buffer.from("NO").toString("base64"),
    Buffer.from("DATA").toString("base64"),
  ]);
});
