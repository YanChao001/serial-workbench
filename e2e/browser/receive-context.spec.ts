import { pasteLines } from "./automation-hex";
import { holdEnter, repeatEnterAfterTab } from "./keyboard";
import { expect, test, type Page } from "@playwright/test";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function receive(
  page: Page,
  readOnly = false,
  splitRecord: boolean | "message" = false,
  preview?: { language: "zh"; theme: "dark"; port: string },
) {
  const words = preview?.language === "zh" ? zhCN : en;
  await seedWorkbenchFixture(page, {
    language: preview?.language ?? "en",
    ...(preview
      ? {
          theme: preview.theme,
          device: { ...fixtureDevice, systemName: preview.port },
        }
      : {}),
    sidebarCollapsed: true,
    manualSendReceipts: true,
    watchSessionChanges: true,
    readOnly,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name:
        words["workbench.open"] +
        " " +
        (preview?.port ?? fixtureDevice.systemName),
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const input = workbenchStreamItems().filter(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (splitRecord) {
    const [item] = input;
    if (item?.kind !== "source" || item.event.kind !== "rx")
      throw new Error("Expected the source RX fixture");
    const event = item.event;
    const message = (fragmentOffset: string) =>
      splitRecord === "message"
        ? {
            message: {
              messageId: "mqtt-1",
              messageLength: "4",
              messageType: "binary",
              fragmentOffset,
            },
          }
        : {};
    input.splice(
      0,
      1,
      {
        kind: "source",
        event: {
          ...event,
          time: { ...event.time, sourceWallTime: "2026-11-10T11:22:33.450Z" },
          payload: {
            ...event.payload,
            bytesBase64: "T0s=",
            byteEnd: "2",
            ...message("0"),
          },
        },
      },
      {
        kind: "source",
        event: {
          ...event,
          eventSeq: "4",
          time: {
            ...event.time,
            sourceMonoNs: "1001000",
            receivedWallTime: "2026-11-10T11:22:33.457Z",
          },
          payload: {
            ...event.payload,
            bytesBase64: "DQo=",
            byteStart: "2",
            ...message("2"),
          },
        },
      },
    );
  }
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    input as unknown[],
  );
  const terminal = page.getByRole("region", {
    name: words["workbench.terminal"],
    exact: true,
  });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = terminal.getByRole("log");
  const hex = log.locator("[data-direction=rx] [data-hex-source]");
  await expect(hex).toHaveText("4F 4B 0D 0A");
  async function selectFirstTwo() {
    await hex.evaluate((element) => {
      const node = element.firstChild;
      if (!node) throw new Error("Missing HEX selection");
      document.getSelection()?.setBaseAndExtent(node, 0, node, 5);
    });
  }
  return {
    terminal,
    log,
    hex,
    selectFirstTwo,
    menu: page.getByRole("menu", { name: words["workbench.receiveContext"] }),
  };
}

test("a read-only session copies one complete fragmented message without selecting or sending", async ({
  page,
}) => {
  const { hex, menu } = await receive(page, true, "message");
  await hex.click({ button: "right" });
  await menu
    .getByRole("menuitem", { name: "Copy whole message as HEX" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toBe("4F 4B 0D 0A");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("row clock omits the idle gap for a framed message", async ({ page }) => {
  const { log, menu } = await receive(page, true, "message");
  await log.press("Enter");
  await page.keyboard.press("Shift+F10");
  const name = en["workbench.contextRowTime"];
  await menu.getByRole("menuitem", { name }).press("Enter");
  const detail = page.getByRole("dialog", { name });
  await expect(detail).toContainText("fixture-clock");
  await expect(detail).not.toContainText(en["workbench.receiveIdleGap"]);
  await page.keyboard.press("Escape");
  await expect(log.locator("[data-direction=rx]")).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the keyboard copies a read-only fragmented message and returns to the same receive row", async ({
  page,
}) => {
  const { log, menu } = await receive(page, true, "message");
  const row = log.locator("[data-direction=rx]");
  await log.press("Enter");
  await expect(row).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Home");
  await expect(
    menu.getByRole("menuitem", { name: "Copy whole message as HEX" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual(["4F 4B 0D 0A"]);
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("receive row navigation targets the focused message despite a stale collapsed caret", async ({
  page,
}) => {
  const { log, menu, hex } = await receive(page, true, "message");
  const rows = log.locator("[data-direction=rx]");
  await log.press("Enter");
  await expect(rows.first()).toBeFocused();
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source") throw new Error("Expected the source RX fixture");
  await page.evaluate(
    (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
    {
      ...rx.event,
      eventSeq: "5",
      time: {
        ...rx.event.time,
        sourceMonoNs: "1002000",
        receivedWallTime: "2026-11-10T11:22:33.458Z",
      },
      payload: {
        bytesBase64: "/wA=",
        byteStart: "4",
        byteEnd: "6",
        message: {
          messageId: "mqtt-2",
          messageLength: "2",
          messageType: "binary",
          fragmentOffset: "0",
        },
      },
    },
  );
  await expect(hex).toHaveText(["4F 4B 0D 0A", "FF 00"]);
  await page.keyboard.press("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await hex.first().evaluate((element) => {
    document.getSelection()?.collapse(element.firstChild, 0);
  });
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  const bottom = await rows
    .last()
    .evaluate((row) => row.getBoundingClientRect().bottom);
  expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(bottom);
  await menu
    .getByRole("menuitem", { name: "Copy whole message as HEX" })
    .press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual(["FF 00"]);
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("short dark preview keeps a long target and dismisses without writing", async ({
  page,
}, info) => {
  const port = "/dev/serial/by-id/" + "controller-".repeat(8) + "B";
  const { log, selectFirstTwo, menu } = await receive(page, false, false, {
    language: "zh",
    theme: "dark",
    port,
  });
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  await draft.fill("保留这段草稿");
  await selectFirstTwo();
  await log.press("Shift+F10");
  await menu
    .getByRole("menuitem", { name: zhCN["workbench.contextSend"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.contextSend"],
  });
  await expect(dialog).toContainText(port);
  await page.setViewportSize({ width: 360, height: 320 });
  await expect(
    dialog.getByRole("button", { name: zhCN["workbench.contextSendConfirm"] }),
  ).toBeInViewport({ ratio: 1 });
  await expect(dialog.locator("pre")).toBeInViewport({ ratio: 1 });
  await expect(dialog).toContainText("代次 1");
  await expect(dialog).toContainText("RX [0, 2)");
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("selection-zh.png") });
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  await expect(draft).toHaveValue("保留这段草稿");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (item) => item.actionId === "session.tx",
      ),
    ),
  ).toEqual([]);
});

test("Copy as backs out one level and retains the exact selected bytes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 520 });
  const { log, menu, selectFirstTwo } = await receive(page, false, false, {
    language: "zh",
    theme: "dark",
    port: "Bench",
  });
  await selectFirstTwo();
  const bottom = await page.evaluate(
    () => document.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom,
  );
  await log.press("Shift+F10");
  const copyAs = menu.getByRole("menuitem", { name: "复制为" });
  const hex = page.getByRole("menuitem", { name: "HEX", exact: true });
  await copyAs.press("ArrowRight");
  await expect(hex).toBeVisible();
  await page.screenshot({ path: info.outputPath("copy-menu-zh.png") });
  expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(bottom);
  await page.keyboard.press("ArrowLeft");
  await expect(copyAs).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(hex).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hex).toHaveCount(0);
  await expect(copyAs).toBeFocused();
  await copyAs.dispatchEvent("keydown", { key: "Escape", repeat: true });
  await expect(copyAs).toBeFocused();
  await page.screenshot({ path: info.outputPath("copy-parent-zh.png") });
  await page.keyboard.press("ArrowRight");
  await expect(hex).toBeVisible();
  await hex.focus();
  await hex.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await hex.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await expect(hex).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(log).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual(["4F 4B"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("revoking read access dismisses open copy choices without copying", async ({
  page,
}) => {
  const { log, menu, selectFirstTwo } = await receive(page);
  await selectFirstTwo();
  await log.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
  const hex = page.getByRole("menuitem", { name: "HEX", exact: true });
  await expect(hex).toBeVisible();
  await hex.focus();
  await revokeRead(page);
  await expect(hex).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await expect(log).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("copy-revoked.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("receive context copies, previews exact selected bytes, and locates the original bookmarked record", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 800 });
  const { terminal, log, hex, selectFirstTwo, menu } = await receive(page);
  const draft = page.getByRole("textbox", { name: "Send draft" });
  await draft.fill("keep this draft");

  await selectFirstTwo();
  await hex.click({ button: "right", position: { x: 4, y: 7 } });
  await expect(menu).toBeVisible();
  expect(
    await menu.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await expect(menu).toHaveCSS("padding", "4px");
  const copyAs = menu.getByRole("menuitem", { name: "Copy as" });
  await expect(copyAs).toHaveCSS("height", "24px");
  await copyAs.press("ArrowRight");
  const hexOption = page.getByRole("menuitem", { name: "HEX", exact: true });
  const submenu = page.getByRole("menu").filter({ has: hexOption });
  expect((await submenu.boundingBox())!.width).toBeLessThan(192);
  await expect(hexOption).toHaveCSS("height", "24px");
  await hexOption.hover();
  await page.mouse.down();
  try {
    await submenu.getByRole("menuitem").last().hover();
  } finally {
    await page.mouse.up();
  }
  await expect(hexOption).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual([]);
  await hexOption.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toBe("4F 4B");
  await expect(
    terminal.getByText("Copied to clipboard", { exact: true }),
  ).toBeVisible();

  await selectFirstTwo();
  await log.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Preview send selection" }).click();
  const preview = page.getByRole("dialog", { name: "Preview send selection" });
  const confirm = preview.getByRole("button", { name: "Confirm send" });
  await expect(preview).toContainText("Virtual serial · 2 B · Event 3");
  await expect(preview).toHaveAccessibleDescription(
    /Host workbench-gui-host · Session session · Epoch 1/,
  );
  await expect(preview).toContainText("RX [0, 2)");
  await expect(preview.locator("pre")).toHaveAttribute("tabindex", "0");
  await expect(preview.locator('pre > code[data-language="text"]')).toHaveText(
    "4F 4B",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.setViewportSize({ width: 420, height: 480 });
  await expect(confirm).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("receive-context-send-narrow.png"),
  });
  await preview.locator("pre").focus();
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(confirm).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "session.tx",
      ),
    ),
  ).toEqual([]);
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual(["T0s="]);
  await expect(preview.getByRole("status")).toContainText("manual-tx-1");
  await expect(
    preview.getByRole("button", { name: "Close view", exact: true }),
  ).toBeFocused();
  const write = await page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter(({ actionId }) => actionId === "session.tx")
      .map(({ target, expectedRevision }) => ({
        hostId: target.hostId,
        sessionId: target.sessionId,
        sessionEpoch: target.sessionEpoch,
        expectedRevision,
      })),
  );
  const revision = await page.evaluate(
    () => window.workbenchFixture.manualSendRevision,
  );
  expect(write).toEqual([
    {
      hostId: "workbench-gui-host",
      sessionId: "session",
      sessionEpoch: "1",
      expectedRevision: revision,
    },
  ]);
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(log).toBeFocused();
  await expect(draft).toHaveValue("keep this draft");

  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Add time bookmark" }).click();
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Split at this record" }).click();
  await expect(log.locator('[data-location-target="true"]')).toContainText(
    "OK",
  );
  await expect(
    log.locator('[data-location-target="true"] [data-hex-source]'),
  ).toHaveText("4F 4B 0D 0A");

  const location = terminal.getByRole("button", { name: "Record location" });
  await location.click();
  const locations = page.getByRole("dialog", { name: "Record location" });
  const bookmark = locations.getByRole("button", { name: /Event 3/ });
  await expect(bookmark).toContainText("2026-11-10T11:22:33.456Z");
  await bookmark.click();
  await expect(locations.getByRole("status")).toContainText("Event 3");
  await page.keyboard.press("Escape");
  await terminal.getByRole("button", { name: "Clear receive view" }).click();
  await location.click();
  await bookmark.click();
  await expect(locations.getByRole("status")).toContainText(
    "This record is unavailable in the current history.",
  );
  await locations.getByRole("button", { name: "Remove bookmark" }).click();
  await expect(bookmark).toHaveCount(0);
});

for (const outcome of ["unknown", "cancelled"] as const) {
  test(`selection send retains the ${outcome} receipt after admission`, async ({
    page,
  }, info) => {
    const { hex, selectFirstTwo, menu } = await receive(page);
    await page.evaluate((unknown) => {
      const fixture = window.workbenchFixture;
      fixture.manualSendState = "queued";
      fixture.manualSendAcceptedBytes = 1;
      fixture.manualSendUnknownBytes = unknown ? 1 : 0;
    }, outcome === "unknown");
    await selectFirstTwo();
    await hex.click({ button: "right" });
    await menu
      .getByRole("menuitem", { name: "Preview send selection" })
      .click();
    const preview = page.getByRole("dialog", {
      name: "Preview send selection",
    });
    const confirm = preview.getByRole("button", { name: "Confirm send" });
    await confirm.click();
    await expect(preview).toContainText("Queued");
    await expect(confirm).toBeDisabled();
    await page.evaluate((state) => {
      if (state === "cancelled")
        window.workbenchFixture.manualSendState = state;
      else delete window.workbenchFixture.manualSendState;
    }, outcome);
    await expect(preview).toContainText("Bytes accepted by backend: [0, 1)");
    if (outcome === "unknown") {
      await expect(preview).toContainText("Outcome unknown");
      await expect(preview).toContainText("Bytes with unknown outcome: [1, 2)");
      await expect(preview).not.toContainText("Bytes not accepted by backend");
    } else {
      await expect(preview).toContainText("Cancelled");
      await expect(preview).toContainText("Partially accepted");
      await expect(preview).toContainText(
        "Bytes not accepted by backend: [1, 2)",
      );
    }
    await page.setViewportSize({ width: 360, height: 320 });
    await preview.screenshot({
      path: info.outputPath("selection-receipt.png"),
    });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect(
      preview.getByRole("button", { name: "Close view", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(preview).toContainText("manual-tx-1");
    await expect(preview).toContainText("No device acknowledgement provided");
    await expect(preview).not.toContainText(/Queued|Completed/);
    await expect(preview.getByRole("alert")).toHaveCount(0);
    await expect(confirm).toBeDisabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual(["T0s="]);
  });
}

test("toolbar and context copies keep both timestamps of one compacted RX record", async ({
  page,
}) => {
  const { terminal, log, hex, menu } = await receive(page, false, true);
  const selectRecord = () =>
    hex.evaluate((element) => {
      const node = element.firstChild;
      if (!node) throw new Error("Missing merged HEX row");
      document.getSelection()?.setBaseAndExtent(node, 0, node, 11);
    });
  const copies = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo);
  const tail = '\tRX\t0\t"OK"\n2026-11-10T11:22:33.457Z\tRX\t2\t"\\r\\n"';
  const source = "2026-11-10T11:22:33.450Z" + tail;
  const received = "2026-11-10T11:22:33.456Z" + tail;
  const timed = { name: "Text with timestamps", exact: true };
  await selectRecord();
  await log.press("Shift+F10");
  await menu.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
  await page.getByRole("menuitem", timed).click();
  await expect.poll(copies).toEqual([source]);

  await selectRecord();
  await terminal.getByRole("button", { name: "Byte selection" }).click();
  const panel = page.getByRole("dialog", { name: "Byte selection" });
  const copy = panel.getByRole("button", { name: "Copy", exact: true });
  await panel.getByRole("combobox", { name: "Selection format" }).click();
  await page.getByRole("option", timed).click();
  await copy.click();
  await expect.poll(copies).toEqual([source, source]);
  await panel.getByRole("combobox", { name: "Timestamp" }).click();
  await page.getByRole("option", { name: "Received time" }).click();
  await copy.click();
  await expect.poll(copies).toEqual([source, source, received]);
});

test("one displayed RX record keeps the original event of a byte selection inside its second chunk", async ({
  page,
}) => {
  const { terminal, log, hex, menu } = await receive(page, false, true);
  const locationTrigger = terminal.getByRole("button", {
    name: "Record location",
  });
  const location = page.getByRole("dialog", { name: "Record location" });
  await locationTrigger.click();
  await location.getByRole("switch", { name: "Show record numbers" }).click();
  await expect(log.locator(".workbench-stream-location")).toContainText(
    "Event 3 (+1)",
  );
  await location.getByRole("combobox", { name: "Locate by" }).click();
  await page.getByRole("option", { name: "Event", exact: true }).click();
  const event = location.getByRole("textbox", { name: "Event", exact: true });
  const jump = location.getByRole("button", { name: "Jump", exact: true });
  await event.fill("3");
  await jump.click();
  await expect(location.getByRole("status")).toContainText(
    "Located line 1 · Event 3",
  );
  await event.fill("4");
  await jump.click();
  await expect(location.getByRole("status")).toContainText(
    "Located line 1 · Event 4",
  );
  await location.getByRole("button", { name: "Copy event location" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toMatch(/,"4","2"\]$/);
  await page.keyboard.press("Escape");

  async function selectSecondChunk() {
    await hex.evaluate((element) => {
      const node = element.firstChild;
      if (!node) throw new Error("Missing merged HEX row");
      document.getSelection()?.setBaseAndExtent(node, 6, node, 11);
    });
    await log.press("Shift+F10");
  }
  await selectSecondChunk();
  await menu.getByRole("menuitem", { name: "Preview send selection" }).click();
  const preview = page.getByRole("dialog", { name: "Preview send selection" });
  await expect(preview.locator("pre")).toHaveText("0D 0A");
  await expect(preview).toContainText("Event 4");
  await expect(preview).toContainText("RX [2, 4)");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();

  await selectSecondChunk();
  await menu.getByRole("menuitem", { name: "Add time bookmark" }).click();
  await selectSecondChunk();
  await menu.getByRole("menuitem", { name: "Split at this record" }).click();
  await expect(
    log.locator('[data-location-target="true"] [data-hex-source]'),
  ).toHaveText("4F 4B 0D 0A");

  await terminal.getByRole("button", { name: "Record location" }).click();
  const locations = page.getByRole("dialog", { name: "Record location" });
  const bookmark = locations.getByRole("button", { name: /Event 4/ });
  await expect(bookmark).toContainText("2026-11-10T11:22:33.457Z");
  await bookmark.click();
  await expect(locations.getByRole("status")).toContainText("Event 4");
});

test("record location protects bookmarks and reports the exact selected event", async ({
  page,
}, info) => {
  const { terminal, log, hex, menu } = await receive(page, false, true);
  for (const start of [0, 6]) {
    await hex.evaluate((element, offset) => {
      const node = element.firstChild;
      if (!node) throw new Error("Missing merged HEX row");
      document.getSelection()?.setBaseAndExtent(node, offset, node, offset + 5);
    }, start);
    await log.press("Shift+F10");
    await menu.getByRole("menuitem", { name: "Add time bookmark" }).click();
  }
  await page.setViewportSize({ width: 390, height: 590 });
  const trigger = terminal.getByRole("button", { name: "Record location" });
  await trigger.click();
  const panel = page.getByRole("dialog", { name: "Record location" });
  const list = panel.getByRole("region", { name: "Time bookmarks" });
  const first = list.getByRole("button", { name: /^Event 3/ });
  const second = list.getByRole("button", { name: /^Event 4/ });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  expect(
    await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  const input = panel.getByRole("textbox");
  const remove = list.getByRole("button", { name: /Remove bookmark/ });
  const status = panel.getByRole("status");
  const type = panel.getByRole("combobox", { name: "Locate by" });
  const copy = panel.getByRole("button", { name: "Copy event location" });
  const copies = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo);
  await panel.screenshot({ path: info.outputPath("location-list.png") });
  await expect(input).toBeFocused();
  for (const row of [first, second]) {
    await expect(row).toBeInViewport({ ratio: 1 });
    expect(
      await row.evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(1);
  }
  await type.click();
  await page.getByRole("option", { name: "Event", exact: true }).click();
  await pasteLines(input, "3\n4");
  await input.press("Enter");
  await expect(input).toHaveValue("3 4");
  await expect(status).toHaveText(en["workbench.locationInvalid"]);
  const tooLong = "3" + " ".repeat(4095) + "4";
  await input.fill(tooLong);
  await input.press("Enter");
  await expect(input).toHaveValue(tooLong);
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(status).toHaveText(en["workbench.locationInvalid"]);
  await expect(log.locator("[data-location-target]")).toHaveCount(0);
  await input.fill("3");
  await expect(input).not.toHaveAttribute("aria-invalid");
  await expect(status).toHaveCount(0);
  for (const flags of [
    { repeat: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    expect(
      await input.evaluate(
        (node, flags) =>
          node.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              bubbles: true,
              cancelable: true,
              ...flags,
            }),
          ),
        flags,
      ),
    ).toBe(false);
  }
  await expect(status).toHaveCount(0);
  await input.press("Enter");
  await expect(status).toContainText(
    "Located line 1 · Event 3 · Byte offset 0",
  );
  await expect(status).toContainText(en["workbench.locationFrozen"]);
  await second.click();
  await expect(input).toHaveValue("3");
  await expect(second).toHaveAttribute("aria-current", "location");
  await expect(list.getByRole("status")).toContainText(
    "Located line 1 · Event 4 · Byte offset 2",
  );
  await copy.focus();
  await panel.screenshot({ path: info.outputPath("location-result.png") });
  await holdEnter(page, copy);
  expect(await copies()).toHaveLength(1);
  expect((await copies())[0]).toMatch(/,"4","2"\]$/);
  await repeatEnterAfterTab(page, first, remove.first());
  await expect(remove).toHaveCount(2);
  await expect(remove.first()).toHaveAccessibleDescription(/Event 3/);
  await holdEnter(page, remove.first());
  await expect(first).toHaveCount(0);
  await expect(second).toBeFocused();
  await expect(status).toHaveCount(0);
  await remove.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("3");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("record location fits a narrow dark window with a Chinese bookmark", async ({
  page,
}, info) => {
  const { terminal, hex, menu } = await receive(page, false, false, {
    language: "zh",
    theme: "dark",
    port: "模拟串口",
  });
  await hex.click({ button: "right" });
  await menu
    .getByRole("menuitem", { name: zhCN["workbench.contextBookmark"] })
    .click();
  await page.setViewportSize({ width: 340, height: 480 });
  const name = zhCN["workbench.streamLocation"];
  await terminal.getByRole("button", { name }).click();
  const panel = page.getByRole("dialog", { name });
  const row = panel.getByRole("button", {
    name: new RegExp("^" + zhCN["workbench.locationEvent"] + " 3"),
  });
  await row.press("Enter");
  const copy = panel.getByRole("button", {
    name: zhCN["workbench.locationCopy"],
  });
  await expect(copy).toBeInViewport({ ratio: 1 });
  expect(
    await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await panel.screenshot({ path: info.outputPath("location-zh.png") });
  await panel
    .getByRole("button", { name: zhCN["workbench.contextRemoveBookmark"] })
    .press("Space");
  await expect(panel.getByRole("textbox")).toBeFocused();
  await expect(panel.getByRole("status")).toHaveCount(0);
});

test("a read-only record retains navigation without offering a write", async ({
  page,
}) => {
  const { log, hex, selectFirstTwo, menu } = await receive(page, true);
  const hint = "Select an open, writable session.";
  const preview = menu.getByRole("menuitem", {
    name: "Preview send selection",
  });
  await selectFirstTwo();
  await hex.click({ button: "right", position: { x: 4, y: 7 } });
  await expect(preview).toBeDisabled();
  await expect(preview).toHaveAccessibleDescription(hint);
  await expect(menu.getByText(hint, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  await selectFirstTwo();
  await log.press("Shift+F10");
  await expect(menu).toHaveAccessibleDescription(hint);
  await expect(preview).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Copy as" })).toBeEnabled();
  await expect(
    menu.getByRole("menuitem", { name: "Add time bookmark" }),
  ).toBeEnabled();
  await expect(
    menu.getByRole("menuitem", { name: "Split at this record" }),
  ).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function revokeRead(page: Page) {
  const ended = await page.evaluate(() => {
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
    const error = {
      code: "PERMISSION_DENIED",
      message: "Fixture read access revoked",
      retryable: false,
    };
    native.invoke = async (command, args) => {
      if (command === "host_raw_subscribe") throw error;
      return invoke(command, args);
    };
    return window.workbenchFixture.endRaw(error);
  });
  expect(ended).toBe(1);
  await expect(page.locator('[role="log"] [data-hex-source]')).toHaveCount(0);
}

async function holdAnnotationRead(page: Page) {
  await page.evaluate(() => {
    window.workbenchFixture.annotationGate = new Promise<void>((resolve) =>
      window.addEventListener("release-annotations", () => resolve(), {
        once: true,
      }),
    );
  });
  return () =>
    page.evaluate(() => {
      window.dispatchEvent(new Event("release-annotations"));
    });
}
function annotationReads(page: Page) {
  return page.evaluate(
    () =>
      window.workbenchFixture.hostQueries.filter(
        (id) => id === "session.annotations",
      ).length,
  );
}
async function openSharedDiagnoses(page: Page, zh = false) {
  const words = zh ? zhCN : en;
  await page
    .getByRole("button", { name: words["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  const name = words["workbench.tools.diagnostics"];
  await page.getByRole("menuitem", { name, exact: true }).click();
  const guide = page.getByRole("dialog", { name, exact: true });
  const load = guide.getByRole("button", {
    name: words["workbench.diagnosisLoad"],
    exact: true,
  });
  await expect(load).toBeEnabled();
  return { guide, load };
}
async function seedDiagnoses(page: Page) {
  await page.evaluate(() => {
    window.workbenchFixture.sessionAnnotations = [
      "reviewer-A",
      "reviewer-B",
      "reviewer-B",
    ].map((actorId, i) => ({
      actorId,
      eventSeq: "3",
      text:
        "SWB-DIAG/1 " +
        JSON.stringify({
          cause: "Reply " + (i + 1),
          steps: ["Check RX", "Compare TX"],
        }),
    }));
  });
}
for (const zh of [true, false]) {
  test(`shared diagnosis control keeps focus and ignores repeated activation (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    await receive(
      page,
      true,
      false,
      zh ? { language: "zh", theme: "dark", port: "TEST" } : undefined,
    );
    await seedDiagnoses(page);
    const { guide, load } = await openSharedDiagnoses(page, zh);
    await page.setViewportSize({ width: 400, height: 520 });
    const release = await holdAnnotationRead(page);
    await load.focus();
    await page.keyboard.down("Enter");
    try {
      await expect.poll(() => annotationReads(page)).toBe(1);
      await page.screenshot({ path: info.outputPath("reading.png") });
      await expect(load).toBeFocused({ timeout: 1500 });
      await expect(load).toHaveAttribute("aria-busy", "true");
      await expect(load).toBeDisabled();
      await expect(
        guide.getByText(words["common.loading"], { exact: true }),
      ).toBeVisible();
      await release();
      await expect(
        guide.locator("summary").filter({ hasText: "reviewer-B" }),
      ).toHaveCount(2);
      await expect(load).toBeFocused();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    const sameAuthor = guide
      .locator("summary")
      .filter({ hasText: "reviewer-B" });
    await expect(sameAuthor.first()).toContainText("Reply 3");
    await expect(sameAuthor.last()).toContainText("Reply 2");
    await sameAuthor.last().press("Enter");
    const entry = sameAuthor.last().locator("..");
    await expect(entry.getByText("Compare TX", { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath("authors.png") });
    expect(await annotationReads(page)).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
  test(`annotation refresh control clears stale notes and retains its draft (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    const { hex, menu } = await receive(
      page,
      false,
      false,
      zh ? { language: "zh", theme: "dark", port: "TEST" } : undefined,
    );
    await seedDiagnoses(page);
    await hex.click({ button: "right" });
    const name = words["workbench.annotations"];
    await menu.getByRole("menuitem", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name });
    const refresh = dialog.getByRole("button", {
      name: words["workbench.annotationRefresh"],
    });
    const input = dialog.getByRole("textbox", {
      name: words["workbench.annotationText"],
    });
    await expect(dialog).toContainText("Reply 1");
    await page.setViewportSize({ width: 400, height: 520 });
    await input.fill("Draft · 仅供核对");
    await refresh.focus();
    const footer = dialog.locator('[data-slot="dialog-footer"]');
    await expect(
      footer.getByRole("button", { name: words["common.close"], exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(
      footer.getByRole("button", { name: words["workbench.annotationShare"] }),
    ).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("listitem").first()).toContainText("Reply 3");
    await expect(dialog.getByRole("status")).toContainText(
      words["workbench.annotationFinishDraft"],
    );
    const before = await refresh.boundingBox();
    await page.screenshot({ path: info.outputPath("annotation-list.png") });
    await page.evaluate(() => {
      window.workbenchFixture.sessionAnnotations = [];
    });
    const release = await holdAnnotationRead(page);
    await refresh.press("Enter");
    await expect.poll(() => annotationReads(page)).toBe(2);
    await page.screenshot({ path: info.outputPath("refresh.png") });
    await expect(refresh).toBeFocused({ timeout: 1500 });
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    expect(await refresh.boundingBox()).toEqual(before);
    await expect(dialog).not.toContainText("Reply 1");
    await expect(input).toHaveValue("Draft · 仅供核对");
    await release();
    await expect(dialog).toContainText(words["workbench.annotationEmpty"]);
    await expect(refresh).toBeFocused();
    await expect(input).toHaveValue("Draft · 仅供核对");
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (i) => i.actionId === "session.annotate",
        ),
      ),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}
test("diagnosis sample button stays reachable when showing and hiding evidence", async ({
  page,
}, info) => {
  await receive(page);
  await seedDiagnoses(page);
  const { load, guide } = await openSharedDiagnoses(page);
  await load.click();
  const summary = guide.locator("summary").filter({ hasText: "reviewer-A" });
  await summary.click();
  const entry = summary.locator("..");
  const show = entry.getByRole("button", { name: "Inspect sample" });
  await show.press("Enter");
  await expect(entry.locator("code")).toContainText("4F 4B 0D 0A");
  await page.screenshot({ path: info.outputPath("sample.png") });
  const hide = entry.getByRole("button", { name: "Hide sample" });
  await expect(hide).toBeFocused({ timeout: 1500 });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await hide.press("Enter");
  await expect(entry.locator("code")).toHaveCount(0);
  await expect(show).toBeFocused();
  expect(await annotationReads(page)).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("shared log diagnoses disappear when a read-only viewer loses access", async ({
  page,
}) => {
  await receive(page, true);
  await page.evaluate(() =>
    window.workbenchFixture.sessionAnnotations.push({
      actorId: "assistant",
      eventSeq: "3",
      text: 'SWB-DIAG/1 {"cause":"Private sample","steps":["Inspect RX"]}',
    }),
  );
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Troubleshooting", exact: true })
    .click();
  const guide = page.getByRole("dialog", { name: "Troubleshooting" });
  await guide
    .getByRole("button", { name: "Read shared log diagnoses" })
    .click();
  await guide.locator("summary").filter({ hasText: "assistant" }).click();
  await expect(guide.getByText("Private sample")).toBeVisible();
  await revokeRead(page);
  await expect(page.getByText("Private sample")).toHaveCount(0);
});

test("shared log diagnosis inspects only its retained sample without sending", async ({
  page,
}) => {
  const { hex, menu } = await receive(page);
  await page.evaluate(() => {
    window.workbenchFixture.sessionAnnotations.push(
      ...["3", "99"].map((eventSeq) => ({
        actorId: "external-agent",
        eventSeq,
        text: 'SWB-DIAG/1 {"cause":"Possible echo","steps":["Compare RX with TX"]}',
      })),
      {
        actorId: "guest",
        eventSeq: "3",
        text: 'SWB-DIAG/1 {"cause":"Malformed","steps":[]}',
      },
    );
  });
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Troubleshooting", exact: true })
    .click();
  const guide = page.getByRole("dialog", { name: "Troubleshooting" });
  await guide
    .getByRole("button", { name: "Read shared log diagnoses" })
    .click();
  await expect(
    guide.locator("summary").filter({ hasText: "external-agent" }),
  ).toHaveCount(2);
  await expect(guide.getByText(/Malformed/)).toHaveCount(0);
  for (const seq of ["3", "99"]) {
    const entry = guide
      .locator("details")
      .filter({ hasText: "Event " + seq + " ·" });
    await entry.locator("summary").click();
    await expect(entry.getByText("Compare RX with TX")).toBeVisible();
    await entry.getByRole("button", { name: "Inspect sample" }).click();
    if (seq === "3")
      await expect(entry.locator("code")).toContainText("4F 4B 0D 0A");
    else await expect(entry.locator("code")).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  await expect(dialog.getByText(/Malformed/)).toBeVisible();
  await dialog
    .getByRole("button")
    .filter({ hasText: "Event 3 · external-agent" })
    .click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session annotations share and locate the source RX event without sending bytes", async ({
  page,
}) => {
  const { hex, menu, log } = await receive(page);
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  const input = dialog.getByRole("textbox", { name: "Annotation" });
  const share = dialog.getByRole("button", { name: "Share annotation" });
  await expect(share).toBeDisabled();
  await input.fill("Check the second reply");
  await share.click();
  const note = dialog
    .getByRole("button")
    .filter({ hasText: "Check the second reply" });
  await expect(note).toContainText("Event 3");
  await expect(note).toContainText("workbench-gui-actor");
  await expect(input).toHaveValue("");
  const requests = await page.evaluate(() => {
    const { invocations, queryInputs, sentBytes } = window.workbenchFixture;
    return {
      writes: invocations
        .filter(({ actionId }) => actionId === "session.annotate")
        .map(({ target, params }) => ({ target, params })),
      read: queryInputs.find(
        ({ actionId }) => actionId === "session.annotations",
      )?.target,
      sentBytes,
    };
  });
  const target = {
    hostId: "workbench-gui-host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  };
  expect(requests).toEqual({
    writes: [
      { target, params: { eventSeq: "3", text: "Check the second reply" } },
    ],
    read: target,
    sentBytes: [],
  });
  await note.click();
  await expect(dialog).toBeHidden();
  await expect(
    log.locator('[data-location-target="true"] [data-hex-source]'),
  ).toHaveText("4F 4B 0D 0A");
});

test("session annotations return to editing and require a fresh press to share", async ({
  page,
}) => {
  const { hex, menu, log } = await receive(page);
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  const input = dialog.getByRole("textbox", { name: "Annotation" });
  const share = dialog.getByRole("button", { name: "Share annotation" });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const writes = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) => actionId === "session.annotate",
        ).length,
    );
  await expect(input).toBeFocused();
  await input.fill("Inspect frame 3");
  await expect(share).toBeEnabled();
  await dialog.screenshot({
    path: test.info().outputPath("annotation-wide.png"),
  });
  await page.setViewportSize({ width: 385, height: 460 });
  await page.keyboard.press("Escape");
  await expect(cancel).toBeVisible();
  await dialog.screenshot({
    path: test.info().outputPath("annotation-discard.png"),
  });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport();
  await expect(dialog).toContainText(
    "Host workbench-gui-host · Session session · Epoch 1",
  );
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await page.keyboard.down("Escape");
  await expect(cancel).toBeFocused();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Inspect frame 3");
  await input.focus();
  await page.keyboard.down("Enter");
  await share.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(input).toHaveValue("Inspect frame 3\n");
  expect(await writes()).toBe(0);
  await expect(share).toBeEnabled();
  await share.press("Enter");
  await expect(dialog).toContainText("Annotation shared");
  await expect(input).toBeFocused();
  expect(await writes()).toBe(1);
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session annotations keep a draft within its original epoch", async ({
  page,
}) => {
  const { hex, menu } = await receive(page);
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  const input = dialog.getByRole("textbox", { name: "Annotation" });
  await input.fill("Only for event 3 of epoch 1");
  const share = dialog.getByRole("button", { name: "Share annotation" });
  await expect(share).toBeEnabled();
  await input.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await expect(input).toBeFocused();
  expect(
    await share.evaluate((button) =>
      button.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    ),
  ).toBe(false);
  await publishSessionChange(page, 2, { sessionEpoch: "2" });
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "session.annotate",
      ),
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session annotations allow keyboard review of 64 notes while a draft blocks navigation", async ({
  page,
}, info) => {
  const { hex, menu } = await receive(page);
  await page.evaluate(() => {
    window.workbenchFixture.sessionAnnotations = Array.from(
      { length: 64 },
      (_, i) => ({
        actorId: "reviewer",
        eventSeq: "3",
        text: i === 63 ? "终".repeat(170) : "Note " + (i + 1),
      }),
    );
  });
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  await page.setViewportSize({ width: 400, height: 520 });
  const input = dialog.getByRole("textbox");
  await input.fill("Keep me");
  const list = dialog.getByRole("list");
  await expect(list.getByRole("listitem")).toHaveCount(64);
  await expect(dialog.getByRole("status")).toContainText("Notes 64");
  await expect(list.getByRole("button").first()).toBeDisabled();
  await input.press("Shift+Tab");
  await expect(list).toBeFocused();
  await page.keyboard.press("End");
  await expect(list.getByText("Note 1", { exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath("notes-end.png") });
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Keep me");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session annotations distinguish a confirmed share from a failed reload", async ({
  page,
}) => {
  const { hex, menu } = await receive(page);
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  const input = dialog.getByRole("textbox");
  const share = dialog.getByRole("button", { name: "Share annotation" });
  await input.fill("Confirmed once");
  await expect(share).toBeEnabled();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("session.annotations", {
      error: { code: "HOST_BUSY", message: "Temporary error", retryable: true },
    }),
  );
  await share.click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText("Could not load annotations");
  await expect(status).toContainText("Annotation shared");
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  await expect(share).toBeDisabled();
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          (i) => i.actionId === "session.annotate",
        ).length,
    ),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session annotations retain an unsent draft on refresh failure and enforce the UTF-8 limit", async ({
  page,
}) => {
  const { hex, menu } = await receive(page);
  await page.evaluate(() =>
    window.workbenchFixture.sessionAnnotations.push({
      actorId: "peer",
      eventSeq: "3",
      text: "Outdated note",
    }),
  );
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  await expect(dialog).toContainText("Outdated note");
  const input = dialog.getByRole("textbox", { name: "Annotation" });
  const share = dialog.getByRole("button", { name: "Share annotation" });
  const draft = "测".repeat(170) + "OK";
  await input.fill(draft + "!");
  await expect(share).toBeDisabled();
  await input.fill(draft);
  await expect(share).toBeEnabled();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("session.annotations", {
      error: { code: "HOST_BUSY", message: "Temporary error", retryable: true },
    }),
  );
  await dialog.getByRole("button", { name: "Refresh annotations" }).click();
  await expect(dialog).toContainText("Could not load annotations");
  await expect(dialog).not.toContainText("Outdated note");
  await expect(input).toHaveValue(draft);
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Discard draft" }).click();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.some(
        ({ actionId }) => actionId === "session.annotate",
      ),
    ),
  ).toBe(false);
});

test("read-only session annotations refresh after expiry and disappear on revocation", async ({
  page,
}) => {
  const { hex, menu } = await receive(page, true);
  async function setPeerNote(text: string) {
    await page.evaluate((value) => {
      window.workbenchFixture.sessionAnnotations = [
        { actorId: "remote-reader", eventSeq: "3", text: value },
      ];
    }, text);
  }
  await setPeerNote("Earlier note");
  await hex.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Session annotations" }).click();
  const dialog = page.getByRole("dialog", { name: "Session annotations" });
  await expect(dialog).toContainText("Earlier note");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Share annotation" }),
  ).toHaveCount(0);
  await setPeerNote("Replacement note");
  await dialog.getByRole("button", { name: "Refresh annotations" }).click();
  await expect(dialog).toContainText("Replacement note");
  await expect(dialog).not.toContainText("Earlier note");
  await revokeRead(page);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Replacement note")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "session.annotate",
      ),
    ),
  ).toEqual([]);
});

test("revoking access closes the read-only row clock in a narrow Chinese window", async ({
  page,
}, info) => {
  const { hex, menu } = await receive(page, true, false, {
    language: "zh",
    theme: "dark",
    port: "模拟串口",
  });
  await page.setViewportSize({ width: 340, height: 480 });
  await hex.click({ button: "right" });
  const name = zhCN["workbench.contextRowTime"];
  await menu.getByRole("menuitem", { name }).click();
  const detail = page.getByRole("dialog", { name });
  await expect(detail.locator("time")).toHaveAttribute(
    "datetime",
    "2026-11-10T11:22:33.456Z",
  );
  await expect(detail).toContainText("2026-11-10T11:22:33.456Z");
  await expect(detail).toContainText(zhCN["timeline.unsynced"]);
  await expect(detail).toContainText(
    zhCN["workbench.receiveIdleGap"] + " 100 ms",
  );
  await expect(detail).toContainText("1000 ns");
  await expect(detail).toContainText(
    zhCN["workbench.captureProvenance.hostRead"],
  );
  expect(
    await detail.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await detail.screenshot({ path: info.outputPath("time-source-zh.png") });
  await revokeRead(page);
  await expect(detail).toHaveCount(0);
  await expect(page.getByText("fixture-clock", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("revoking access after selecting bytes disables confirmation", async ({
  page,
}) => {
  const { terminal, hex, selectFirstTwo, menu } = await receive(page);
  await terminal.getByRole("button", { name: "Freeze", exact: true }).click();
  await selectFirstTwo();
  await hex.click({ button: "right", position: { x: 4, y: 7 } });
  await menu.getByRole("menuitem", { name: "Preview send selection" }).click();
  const preview = page.getByRole("dialog", { name: "Preview send selection" });
  const confirm = preview.getByRole("button", { name: "Confirm send" });
  await expect(confirm).toBeEnabled();
  await expect(preview.locator("pre")).toHaveText("4F 4B");
  await revokeRead(page);
  await expect(preview.getByRole("alert")).toContainText("permissions changed");
  await expect(preview.locator("pre")).toHaveCount(0);
  await expect(confirm).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const name of ["Byte selection", "Inspect number"]) {
  test(`revoking access closes the ${name} popover`, async ({ page }) => {
    const { terminal, selectFirstTwo } = await receive(page);
    await selectFirstTwo();
    await terminal.getByRole("button", { name, exact: true }).click();
    const panel = page.getByRole("dialog", { name, exact: true });
    if (name === "Byte selection") {
      await panel.getByRole("combobox", { name: "Selection format" }).click();
      await page.getByRole("option", { name: "HTML", exact: true }).click();
      await expect(
        panel.getByRole("button", { name: "Save selection" }),
      ).toBeEnabled();
    }
    await expect(panel).toContainText("4F 4B");
    await revokeRead(page);
    await expect(panel).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const { copiedLanInfo, savedTextExports } = window.workbenchFixture;
        return [copiedLanInfo.length, savedTextExports.length];
      }),
    ).toEqual([0, 0]);
  });
}
