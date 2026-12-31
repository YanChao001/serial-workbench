import { session } from "../../src/features/workbench/test-fixtures";
import { expect, test, type Page } from "@playwright/test";
import { tailVisible } from "./visible-label";
import { expectReceiveFollowing } from "./receive-view";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import {
  fixtureDevice,
  publishSessionChange,
  holdSessionClose,
  seedWorkbenchFixture,
} from "./workbench.fixture";

const target = {
  hostId: "workbench-gui-host",
  instanceEpoch: "1",
  sessionId: "session",
  sessionEpoch: "1",
};

async function assertNoTransmissionOrClose(page: Page) {
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      return {
        sent: fixture.sentBytes,
        mutations: fixture.invocations.filter(({ actionId }) =>
          ["session.tx", "session.close", "session.disconnect"].includes(
            actionId,
          ),
        ),
      };
    }),
  ).toEqual({ sent: [], mutations: [] });
}

test("a resized tab strip keeps the live target visible without taking draft focus", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1400, height: 640 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    theme: "dark",
  });
  await page.goto("./#/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Open Virtual serial").click();
  await expect(button("Close session")).toBeEnabled();
  const list = page.getByRole("tablist", { name: "Sessions" });
  const tabs = list.getByRole("tab");
  for (let index = 2; index <= 4; index++) {
    await button("New view").click();
    await expect(tabs).toHaveCount(index);
  }
  const current = tabs.last();
  await expect(current).toHaveAttribute("aria-selected", "true");
  await expect(current).toBeInViewport({ ratio: 1 });
  const draft = page.getByRole("textbox", { name: "Send draft" });
  await draft.fill("AT+VIEW=4");
  await draft.press("Shift+ArrowLeft");
  for (const width of [720, 560, 520, 420, 960, 600]) {
    await page.setViewportSize({ width, height: 550 });
    await expect(current).toBeInViewport({ ratio: 1 });
    await expect(current).toHaveAttribute("aria-selected", "true");
    await expect(current).toHaveAccessibleName("Virtual serial (4)");
    await expect(current.getByText("(4)", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(draft).toBeFocused();
    await expect(draft).toHaveJSProperty("selectionStart", 8);
    await expect(draft).toHaveJSProperty("selectionEnd", 9);
    expect(
      await page
        .locator(".workbench-connection")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (width <= 720)
      await page.screenshot({
        path: info.outputPath(`active-tab-${width}.png`),
      });
  }
  await page.setViewportSize({ width: 900, height: 550 });
  await button("Expand sidebar").click();
  await expect(button("Collapse sidebar")).toBeVisible();
  await expect(page.locator(".app-sidebar")).toHaveCSS("width", "144px");
  await expect(current).toBeInViewport({ ratio: 1 });
  await expect(draft).toHaveValue("AT+VIEW=4");
  await page.screenshot({ path: info.outputPath("active-tab-sidebar.png") });
  await current.press("Home");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("End");
  await expect(current).toBeFocused();
  await expect(current).toBeInViewport({ ratio: 1 });
  await expect(draft).toHaveValue("AT+VIEW=4");
  await assertNoTransmissionOrClose(page);
});

test("local port and duplicate view keep their station and view numbers when resized", async ({
  page,
}, info) => {
  const systemName = "/dev/serial/by-id/usb-Controller-Bench-A017";
  await page.setViewportSize({ width: 1100, height: 640 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    theme: "light",
    device: {
      ...fixtureDevice,
      systemName,
      fingerprint: {
        transport: "serial",
        evidence: "serialNumber",
        serialNumber: "A017",
      },
    },
  });
  await page.goto("./#/");
  const bar = page.locator(".workbench-connection");
  const picker = bar.getByRole("combobox");
  const button = (name: string) =>
    bar.getByRole("button", { name, exact: true });
  await button("Open " + systemName).click();
  const close = button("Close session");
  await expect(close).toBeEnabled();
  await button("New view").click();
  const selected = bar.getByRole("tab", { selected: true });
  await expect(selected).toHaveAccessibleName(systemName + " (2)");
  const parameters = button("Connection parameters");
  for (const width of [960, 660, 600, 540, 420, 320, 820]) {
    await page.setViewportSize({ width, height: 540 });
    await expect(selected).toBeInViewport({ ratio: 1 });
    await bar.screenshot({ path: info.outputPath(`local-port-${width}.png`) });
    await expect(picker).toHaveAttribute("title", systemName);
    expect
      .soft(await tailVisible(picker, "A017"), "Port at " + width)
      .toBe(true);
    expect
      .soft(await tailVisible(selected, "A017"), "Station at " + width)
      .toBe(true);
    await expect(selected.getByText("(2)", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(parameters).toHaveAccessibleDescription(/^115200 /);
    await expect(parameters).toBeInViewport({ ratio: 1 });
    await expect(close).toBeEnabled();
    await expect(close).toBeInViewport({ ratio: 1 });
    expect
      .soft(await bar.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
  }
  await assertNoTransmissionOrClose(page);
});

async function receiveOffers(page: Page) {
  const confirmations: unknown[] = [];
  await page.exposeBinding(
    "sessionWindowCommand",
    (_source, command: string, args: Record<string, unknown>) => {
      confirmations.push({ command, args });
    },
  );
  const expected: unknown[] = [];
  return async (requestId: string, accepted?: boolean) => {
    expect(
      await page.evaluate(
        (payload) => window.workbenchFixture.offerSessionWindow(payload),
        { requestId, target },
      ),
    ).toBe(1);
    if (accepted !== undefined)
      expected.push({
        command: "confirm_session_window",
        args: { requestId, accepted },
      });
    await expect.poll(() => confirmations).toEqual(expected);
  };
}

for (const switchPort of [false, true]) {
  test(`window handoff moves focus off Close session on ${switchPort ? "another" : "the same"} port`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      secondDevice: {
        deviceId: "peer-device",
        hostId: "workbench-gui-host",
        systemName: "Peer serial",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    });
    const offer = await receiveOffers(page);
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    if (switchPort) {
      await page
        .getByRole("combobox", { name: "Choose device", exact: true })
        .click();
      await page.getByRole("option", { name: "Peer serial" }).click();
      await page
        .getByRole("button", { name: "Open Peer serial", exact: true })
        .click();
      await expect(
        page.getByRole("tab", { name: "Peer serial", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
    }
    const close = page.getByRole("button", {
      name: "Close session",
      exact: true,
    });
    await close.focus();
    await expect(close).toBeFocused();
    await offer("51", true);
    const tab = page.getByRole("tab", { name: "Virtual serial", exact: true });
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await assertNoTransmissionOrClose(page);
    await expect(tab).toBeFocused();
    if (switchPort) {
      await tab.hover();
      await page.mouse.down();
      await page.mouse.move(580, 180, { steps: 3 });
      await page.keyboard.press("ArrowRight");
      await expect(tab).toHaveAttribute("aria-selected", "true", {
        timeout: 1500,
      });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await expect(tab).toBeFocused();
      // 焦点刚移到会话标签时，输入法的残留按键不能切换或关闭视图。
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        for (const key of ["ArrowRight", "Delete"]) {
          await tab.dispatchEvent("keydown", { key, ...ime });
          await expect(tab).toHaveAttribute("aria-selected", "true");
          await expect(tab).toBeFocused();
        }
      }
      await tab.dispatchEvent("keydown", { key: "ArrowRight", repeat: true });
      await expect(tab).toHaveAttribute("aria-selected", "false");
      await page.keyboard.press("ArrowLeft");
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(tab).toBeFocused();
      await assertNoTransmissionOrClose(page);
    }
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("keep this");
    await offer("51");
    await offer("52", false);
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("keep this");
    await assertNoTransmissionOrClose(page);
  });
}

test("a pending close prevents offering or accepting the same session", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { watchSessionChanges: true });
  const offer = await receiveOffers(page);
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeVisible();
  await offer("61", true);
  const finishClose = await holdSessionClose(page);
  await offer("62", false);
  const tab = page.getByRole("tab", { name: "Virtual serial", exact: true });
  await tab.press("Shift+F10");
  await expect(
    page.getByRole("menuitem", { name: "Open in another window" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await finishClose();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("window handoff preserves a workspace menu or device list", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {});
  const offer = await receiveOffers(page);
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  const menu = page.getByRole("menu");
  const background = page.locator(".app-shell");
  await expect(menu).toBeVisible();
  await expect(background).toHaveJSProperty("inert", true);
  await offer("53", false);
  await expect(menu.locator(":focus")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(background).toHaveJSProperty("inert", false);
  await expect(
    page.getByRole("button", { name: "Workspace menu", exact: true }),
  ).toBeFocused();
  const selector = page.getByRole("combobox", {
    name: "Choose device",
    exact: true,
  });
  await selector.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(background).toHaveJSProperty("inert", true);
  await offer("54", false);
  await expect(list.locator(":focus")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(background).toHaveJSProperty("inert", false);
  await expect(selector).toBeFocused();
  await offer("55", true);
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeFocused();
  await assertNoTransmissionOrClose(page);
});

async function checkIndependentReading(reader: Page, follower: Page) {
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const event = source.event;
  let offset = 0;
  async function broadcast(sequence: number, text: string) {
    const bytes = Buffer.from(text);
    const item = {
      kind: "source",
      event: {
        ...event,
        eventSeq: String(sequence),
        time: { ...event.time, sourceMonoNs: String(sequence * 200_000_000) },
        payload: {
          bytesBase64: bytes.toString("base64"),
          byteStart: String(offset),
          byteEnd: String(offset + bytes.length),
        },
      },
    };
    offset += bytes.length;
    for (const view of [reader, follower]) {
      expect(
        await view.evaluate(
          (frame) => window.workbenchFixture.emitRaw([frame]),
          item,
        ),
      ).toBe(1);
    }
  }
  const log = reader.getByRole("log");
  const tail = follower.getByRole("log");
  const otherDraft = follower.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  await otherDraft.fill("other unsent draft");
  for (const view of [reader, follower]) {
    await expect
      .poll(() =>
        view.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
  }
  await broadcast(3, "reading line\n".repeat(160) + "initial-end\n");
  for (const view of [reader, follower]) {
    await expect(view.getByRole("log")).toContainText("initial-end");
    await expectReceiveFollowing(view);
  }
  const end = await log.evaluate((element) => element.scrollTop);
  await log.hover();
  await reader.mouse.wheel(0, -240);
  await expect(log).toHaveAttribute("data-following", "false");
  await expect
    .poll(() => log.evaluate((element) => element.scrollTop))
    .toBeLessThan(end);
  // 固定在非零的历史位置，避免把回到顶部误判为恢复成功。
  const top = await log.evaluate((element) => {
    element.scrollTop = element.clientHeight;
    return element.scrollTop;
  });
  expect(top).toBeGreaterThan(0);
  async function expectReadingPosition() {
    await expect(log).toHaveAttribute("data-following", "false");
    await expect
      .poll(() => log.evaluate((element) => element.scrollTop))
      .toBe(top);
    await expectReceiveFollowing(follower);
    await expect(otherDraft).toHaveValue("other unsent draft");
    await expect(otherDraft).toBeFocused();
  }
  await reader.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(reader.locator("#settings-language")).toBeVisible();
  await broadcast(4, "while-away\n".repeat(24));
  await expect(tail).toContainText("while-away");
  await expectReceiveFollowing(follower);
  await reader.evaluate(() => {
    location.hash = "#/";
  });
  await expect(log).toContainText("while-away");
  await expectReadingPosition();

  await reader.getByRole("button", { name: "New view", exact: true }).click();
  await expect(reader.getByRole("tab")).toHaveCount(2);
  await expect(log).toHaveAttribute("data-following", "true");
  await reader
    .getByRole("tab", { name: "Virtual serial (1)", exact: true })
    .click();
  await expect(log).toContainText("while-away");
  await expectReadingPosition();

  await broadcast(5, "after-return\n".repeat(24));
  await expect(log).toContainText("after-return");
  await expect(tail).toContainText("after-return");
  await expectReadingPosition();
  await reader.getByRole("button", { name: "Return to latest" }).click();
  await expectReceiveFollowing(reader);
  for (const name of ["Virtual serial (2)", "Virtual serial (1)"]) {
    await reader.getByRole("tab", { name, exact: true }).click();
    await expectReceiveFollowing(reader);
  }
}

test("a settings window refreshes a missing local session on repeated delivery without reconnecting", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    watchSessionChanges: true,
  });
  const confirmations: unknown[] = [];
  await page.exposeBinding(
    "sessionWindowCommand",
    (_source, command: string, args: Record<string, unknown>) => {
      confirmations.push({ command, args });
    },
  );
  await page.goto("./#/settings");
  await expect(page.locator("#settings-language")).toBeVisible();
  const deliver = (requestId: string, sessionEpoch = "1") =>
    page.evaluate(
      (payload) => window.workbenchFixture.offerSessionWindow(payload),
      { requestId, target: { ...target, sessionEpoch } },
    );
  const expected: unknown[] = [];
  async function expectReply(
    requestId: string,
    accepted: boolean,
    epoch?: string,
  ) {
    expected.push({
      command: "confirm_session_window",
      args: { requestId, accepted },
    });
    await expect
      .poll(
        async () => {
          expect(await deliver(requestId, epoch)).toBe(1);
          return confirmations;
        },
        { intervals: [300] },
      )
      .toEqual(expected);
  }
  const queries = await page.evaluate(
    () => window.workbenchFixture.hostQueries.length,
  );
  await expectReply("46", false);
  await expect(page.locator("#settings-language")).toBeVisible();
  const epoch = await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    if (fixture.watchingSession) throw new Error("Session already loaded");
    return fixture.exposeSessionScope();
  });
  await deliver("46", epoch);
  await deliver("45", epoch);
  await expectReply("47", true, epoch);
  const actions = await page.evaluate(
    (offset) => window.workbenchFixture.hostQueries.slice(offset),
    queries,
  );
  expect(actions.filter((id) => id === "state.scopes")).toHaveLength(2);
  expect(actions).not.toContain("device.list");
  expect(actions).not.toContain("device.refresh");
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeFocused();
  await deliver("47", epoch);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await assertNoTransmissionOrClose(page);
  expect(confirmations).toEqual(expected);
});

test("window handoff preserves a settings edit until a fresh request after revert", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    existingSessionEpoch: "1",
  });
  const offer = await receiveOffers(page);
  await page.goto("./#/settings?focus=terminalTypography");
  const group = page.locator("#settings-terminalTypography");
  const family = group.getByRole("textbox", {
    name: "Terminal font family",
    exact: true,
  });
  await expect(family).toHaveValue("ui-monospace");
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.settingsWrites);
  await expect(page).toHaveURL(/#\/settings\?focus=terminalTypography$/);
  await expect(group).toBeFocused();
  const settingsUrl = page.url();
  const before = await writes();
  await family.fill("monospace");
  await family.press("Shift+ArrowLeft");
  const selection = () =>
    family.evaluate((input: HTMLInputElement) => [
      input.selectionStart,
      input.selectionEnd,
    ]);
  expect(await selection()).toEqual([8, 9]);
  await offer("0", false);
  await offer("63", false);
  await expect(page).toHaveURL(settingsUrl);
  await expect(family).toBeFocused();
  await expect(family).toHaveValue("monospace");
  expect(await selection()).toEqual([8, 9]);
  await group.screenshot({
    path: info.outputPath("handoff-settings-edit.png"),
  });
  await group
    .getByRole("button", { name: "Revert terminal typography" })
    .click();
  await expect(family).toHaveValue("ui-monospace");
  await offer("63");
  await offer("0");
  await offer("64", true);
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeFocused();
  expect(await writes()).toEqual(before);
  await assertNoTransmissionOrClose(page);
});

test("session offers respect an open command palette and succeed after dismissal", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    existingSessionEpoch: "1",
  });
  const offer = await receiveOffers(page);
  await page.goto("./#/settings");
  await expect(page.locator("#settings-language")).toBeVisible();
  await page.keyboard.press("Control+k");
  const input = page.getByRole("dialog").getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("settings");
  await offer("41", false);
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(input).toHaveValue("settings");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await offer("42", true);
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeFocused();
  await assertNoTransmissionOrClose(page);
});

test("a device change during a tab drag cancels the offer even after switching back", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    secondDevice: {
      ...fixtureDevice,
      deviceId: "peer",
      systemName: "Other board",
    },
  });
  const offers: unknown[] = [];
  await page.exposeBinding(
    "sessionWindowCommand",
    (_source, command: string, args: Record<string, unknown>) => {
      offers.push({ command, args });
    },
  );
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("unsent sample");
  const tab = page.getByRole("tab", { selected: true });
  const box = await tab.boundingBox();
  if (!box) throw new Error("Missing tab");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  try {
    await page.mouse.move(-20, y, { steps: 4 });
    await publishSessionChange(page, 2, { deviceId: "peer" });
    await expect(tab).toHaveAccessibleName("Other board");
    await publishSessionChange(page, 3);
    await expect(tab).toHaveAccessibleName("Virtual serial");
  } finally {
    await page.mouse.up();
  }
  await page.screenshot({ path: info.outputPath("tab-drag-device.png") });
  await expect(draft).toHaveValue("unsent sample");
  await assertNoTransmissionOrClose(page);
  expect(offers).toEqual([]);
  await tab.press("Shift+F10");
  const offer = page.getByRole("menuitem", { name: "Open in another window" });
  await expect(offer).toBeVisible();
  await offer.dispatchEvent("keydown", { key: "Escape", repeat: true });
  await expect(offer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tab).toBeFocused();
  await expect(draft).toHaveValue("unsent sample");
  expect(offers).toEqual([]);
  await tab.press("Shift+F10");
  await offer.press("Enter");
  await expect
    .poll(() => offers)
    .toEqual([{ command: "open_session_window", args: { target } }]);
});

for (const mode of ["menu", "stale", "left", "right"] as const) {
  const stale = mode === "stale";
  test(
    stale
      ? "a replaced session rejects the offer and leaves the original draft intact"
      : mode === "menu"
        ? "the other window reveals the session from settings and keeps reading positions and drafts independent"
        : `dragging outside the ${mode} edge offers the exact session once after cancelled drags`,
    async ({ page, context }) => {
      const other = await context.newPage();
      await seedWorkbenchFixture(page, {});
      const destinationName =
        mode === "menu"
          ? "Laboratory Serial Adapter - Measurement Station A017"
          : "Virtual serial";
      await seedWorkbenchFixture(other, {
        device: { ...fixtureDevice, systemName: destinationName },
        currentPage: "settings",
        existingSessionEpoch: stale ? "2" : "1",
      });
      const requestId = "42";
      const requests: unknown[] = [];
      const confirmations: unknown[] = [];
      let settle: ((accepted: boolean) => void) | undefined;
      await page.exposeBinding(
        "sessionWindowCommand",
        async (_source, command: string, args: Record<string, unknown>) => {
          requests.push({ command, args });
          const accepted = new Promise<boolean>((resolve) => {
            settle = resolve;
          });
          const listeners = await other.evaluate(
            (offer) => window.workbenchFixture.offerSessionWindow(offer),
            { requestId, target: args.target },
          );
          if (listeners !== 1) throw new Error("Missing or duplicate receiver");
          if (!(await accepted)) throw new Error("Session unavailable");
        },
      );
      await other.exposeBinding(
        "sessionWindowCommand",
        (_source, command: string, args: Record<string, unknown>) => {
          confirmations.push({ command, args });
          if (args.requestId === requestId) settle?.(args.accepted === true);
        },
      );
      await other.goto("./#/settings");
      await expect(other.locator("#settings-language")).toBeVisible();
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      const draft = page.getByRole("textbox", {
        name: "Send draft",
        exact: true,
      });
      await draft.fill("unsent sample");
      const tab = page.getByRole("tab", {
        name: "Virtual serial",
        exact: true,
      });
      if (mode === "left" || mode === "right") {
        const box = await tab.boundingBox();
        if (!box) throw new Error("Missing source tab");
        const width = await page.evaluate(() => window.innerWidth);
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const outside = mode === "left" ? -20 : width + 20;
        for (const end of ["escape", "blur", "palette", "resize", "release"]) {
          const cancel = end !== "release";
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(outside, y, { steps: 5 });
          if (end === "palette") {
            await page.keyboard.press("Control+k");
            await expect(
              page
                .getByRole("dialog", { name: "Quick actions" })
                .getByRole("combobox"),
            ).toBeFocused();
          } else if (end === "resize") {
            const height = await page.evaluate(() => window.innerHeight);
            await page.setViewportSize({ width: width - 12, height });
            await page.evaluate(
              () =>
                new Promise<void>((resolve) =>
                  requestAnimationFrame(() => resolve()),
                ),
            );
          } else if (end === "blur") {
            await page.evaluate(() => window.dispatchEvent(new Event("blur")));
          } else if (cancel) {
            await expect(tab).toBeFocused();
            if (mode === "left") {
              await page.keyboard.press("Delete");
              await expect(tab).toHaveAttribute("aria-selected", "true", {
                timeout: 1500,
              });
              await expect(page.getByRole("dialog")).toHaveCount(0);
              await assertNoTransmissionOrClose(page);
            } else {
              await page.keyboard.press("Shift+F10");
              await expect(page.getByRole("menu")).toHaveCount(0, {
                timeout: 1500,
              });
            }
            // 鼠标捕获不保证键盘焦点也在标签上。
            if (mode === "right") {
              await draft.focus();
              await expect(draft).toBeFocused();
            }
            await page.keyboard.press("Escape");
          }
          await page.mouse.up();
          if (end === "palette") {
            await page.screenshot({
              path: test.info().outputPath("tab-drag-quick.png"),
            });
            await page.keyboard.press("Escape");
            await expect(tab).toBeFocused();
          }
          if (cancel) {
            await expect(tab).toHaveAttribute("aria-selected", "true");
            await expect(draft).toHaveValue("unsent sample");
            await expect(other.locator("#settings-language")).toBeVisible();
            expect(requests).toEqual([]);
          }
        }
      } else {
        await tab.click({ button: "right" });
        await page.getByText("Open in another window", { exact: true }).click();
      }

      await expect
        .poll(() => requests)
        .toEqual([{ command: "open_session_window", args: { target } }]);
      await expect
        .poll(() => confirmations)
        .toEqual([
          {
            command: "confirm_session_window",
            args: { requestId, accepted: !stale },
          },
        ]);
      const destination = other.getByRole("tab", {
        name: destinationName,
        exact: true,
      });
      const failure = page.getByText(
        "Could not open this session in the other window. The original tab is unchanged.",
      );
      if (stale) {
        await expect(failure).toBeVisible();
        await expect(destination).toHaveCount(0);
      } else {
        await expect(destination).toHaveAttribute("aria-selected", "true");
        if (mode === "menu")
          expect(await tailVisible(destination, "A017")).toBe(true);
        await expect(
          destination.locator('[data-session-state="connected"]'),
        ).toBeVisible();
        await expect(
          other.getByRole("textbox", { name: "Send draft", exact: true }),
        ).toHaveValue("");
        await expect(failure).toHaveCount(0);
        await checkIndependentReading(page, other);
      }
      await expect(
        stale
          ? tab
          : page.getByRole("tab", { name: "Virtual serial (1)", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(draft).toHaveValue("unsent sample");
      expect(
        await other.evaluate(() => window.workbenchFixture.connectRequests),
      ).toEqual([]);
      await assertNoTransmissionOrClose(page);
      await assertNoTransmissionOrClose(other);
      expect(requests).toHaveLength(1);
      expect(confirmations).toHaveLength(1);
    },
  );
}
