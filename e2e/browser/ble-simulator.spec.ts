import { expect, test, type Page } from "@playwright/test";
import type { OpenParams } from "@serial-workbench/contracts";
import { auditAccessibility } from "./accessibility";
import { rxSource } from "./workbench-stream.fixture";
import { simulatedStream } from "../../packages/plugin-sdk/examples/reference-ble-simulator/stream";
import {
  resolveBinding,
  simulatedCatalog,
} from "../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import {
  builtinTcp,
  device,
  networkCapabilities,
  changeSession,
  writes,
} from "./transport.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

const discover = "swb.market.ble-simulator.discover";
const catalog = simulatedCatalog();

async function sendSample(page: Page, sessionId = "session", text = "A") {
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await draft.fill(text);
  await expect(send).toBeEnabled();
  expect(await writes(page)).toEqual([]);
  await send.press("Enter");
  const encoded = Buffer.from(text).toString("base64");
  const first = [sessionId, "1", encoded];
  await expect.poll(() => writes(page)).toEqual([first]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([encoded]);
  return { draft, send, first };
}

async function openSimulator(page: Page, language: "en" | "zh") {
  const t = language === "en" ? en : zhCN;
  await seedWorkbenchFixture(page, {
    language,
    secondDevice: mappedPort("mapped"),
    openedCapabilities: networkCapabilities,
    manualSendReceipts: true,
    watchSessionChanges: true,
    device: {
      ...device,
      driver: "swb.market.ble-simulator",
      systemName: "swb.market.ble-simulator.transport",
      capabilities: networkCapabilities,
    },
    extensionQueryResults: {
      [discover]: { kind: "extension", value: catalog },
    },
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  if (language === "en") {
    await openWirelessMenu(page);
    await page
      .getByRole("menuitem", { name: t["bleSim.title"], exact: true })
      .press("Enter");
    await expect(page.locator(".workbench-device-select")).toBeFocused();
  }
  await page
    .getByRole("button", {
      name: `${t["workbench.open"]} ${t["bleSim.title"]}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: t["bleSim.title"],
    exact: true,
  });
  const field = (name: string) =>
    dialog.getByRole("combobox", { name, exact: true });
  const service = field(t["bleSim.service"]);
  await expect(service).toHaveText(catalog.services[0]!.name);
  return {
    dialog,
    service,
    notify: field(t["bleSim.notify"]),
    write: field(t["bleSim.write"]),
    mode: field(t["bleSim.mode"]),
    connect: dialog.getByRole("button", {
      name: t["workbench.open"],
      exact: true,
    }),
    refresh: dialog.getByRole("button", {
      name: t["bleSim.refresh"],
      exact: true,
    }),
    option: (name: string) => page.getByRole("option", { name, exact: true }),
    requests: () =>
      page.evaluate(() => window.workbenchFixture.connectRequests),
  };
}

async function openWirelessMenu(page: Page, language: "en" | "zh" = "en") {
  const t = language === "zh" ? zhCN : en;
  await page
    .getByRole("button", { name: t["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: t["workbench.wireless.title"], exact: true })
    .press("ArrowRight");
  await expect(page.getByText(t["workbench.wireless.spp"])).toBeVisible();
}

function mappedPort(deviceId: string) {
  return {
    ...device,
    deviceId,
    systemName: "COM11",
    fingerprint: { transport: "serial", evidence: "unreliable" },
  } as const;
}

// Delay a batch on the original reader, then release it after the new reader is live.
async function checkReconnectedRx(page: Page, before: string, after: string) {
  const log = page.getByRole("log");
  const reader = () =>
    page.evaluate(() => {
      const ids = window.workbenchFixture.rawSubscriptions;
      return ids.length === 1 ? ids[0] : undefined;
    });
  await expect.poll(reader).toBeTruthy();
  const original = await reader();
  async function deliver(
    text: string,
    epoch: string,
    offset = 0,
    hold = false,
  ) {
    const bytes = Buffer.from(text);
    const event = {
      ...rxSource(),
      sessionEpoch: epoch,
      eventSeq: offset ? "2" : "1",
      payload: {
        bytesBase64: bytes.toString("base64"),
        byteStart: String(offset),
        byteEnd: String(offset + bytes.length),
      },
    };
    expect(
      await page.evaluate(
        ({ item, hold }) =>
          window.workbenchFixture.emitRaw([item], "session", undefined, hold),
        {
          item: { kind: "source", event } as unknown,
          hold,
        },
      ),
    ).toBe(1);
  }
  await deliver(before, "1");
  await expect(log).toContainText(before);
  await deliver("LATE-RX", "1", Buffer.byteLength(before), true);
  return async () => {
    await expect
      .poll(async () => {
        const id = await reader();
        return !!id && id !== original;
      })
      .toBe(true);
    const subscription = await page.evaluate(() =>
      window.workbenchFixture.queryInputs
        .filter((query) => query.actionId === "stream.subscribe")
        .at(-1),
    );
    expect(subscription).toMatchObject({
      target: { sessionId: "session", sessionEpoch: "2" },
      params: { after: { scopeId: "raw:session:2", position: "0" } },
    });
    await page.evaluate(() => window.workbenchFixture.releaseRawBatch!());
    await deliver(after, "2");
    await expect(log).toContainText(after);
    await expect(log).not.toContainText(before);
    await expect(log).not.toContainText("LATE-RX");
    await expect(
      page.getByRole("button", { name: "History before disconnect" }),
    ).toHaveCount(0);
  };
}

test("wireless TCP retries only on confirmation and never replays a draft", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    device: builtinTcp,
    openedCapabilities: builtinTcp.capabilities,
    manualSendReceipts: true,
    watchSessionChanges: true,
    watchDeviceDirectory: true,
    secondDevice: mappedPort("mapped"),
  });
  await page.goto("./#/");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const choose = async (name: string) => {
    await openWirelessMenu(page);
    await page.getByRole("menuitem", { name, exact: true }).press("Enter");
    await expect(page.locator(".workbench-device-select")).toBeFocused();
    expect(await requests()).toEqual([]);
  };
  await choose("COM11");
  await expect(
    page.getByRole("button", { name: "Open COM11", exact: true }),
  ).toBeVisible();
  await choose("TCP passthrough");
  const open = page.getByRole("button", {
    name: "Open TCP connection",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: en["tcpConnection.title"],
    exact: true,
  });
  await open.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual([]);

  const remote = dialog.getByRole("textbox", {
    name: en["tcpConnection.remoteAddress"],
  });
  const port = dialog.getByRole("textbox", { name: en["tcpConnection.port"] });
  const connect = dialog.getByRole("button", {
    name: en["tcpConnection.connect"],
    exact: true,
  });
  const request = (host: string, targetPort: number) => ({
    deviceId: builtinTcp.deviceId,
    params: expect.objectContaining({
      transportParams: { role: "client", host, port: targetPort },
    }),
  });
  const selector = page.locator(".workbench-device-select");
  const connectedTo = async (endpoint: string) => {
    await expect(selector).toContainText(endpoint);
    await expect(selector).toHaveAttribute("title", "TCP · " + endpoint);
    await expect(selector).toHaveAccessibleDescription("TCP · " + endpoint);
  };
  const original = request("radio.example", 43210);
  await open.press("Enter");
  await remote.fill("radio.example");
  await port.fill("43210");
  expect(await requests()).toEqual([]);
  await connect.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual([original]);
  const { draft, send, first } = await sendSample(page);
  await connectedTo("radio.example:43210");
  await page.screenshot({ path: test.info().outputPath("tcp-connected.png") });
  const checkBackup = await checkReconnectedRx(
    page,
    "radio-reply",
    "backup-reply",
  );
  const disconnect = async (sessionEpoch: string, revision: string) => {
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
      .toBe(true);
    await changeSession(page, {
      ...session(),
      deviceId: builtinTcp.deviceId,
      capabilities: builtinTcp.capabilities,
      revision,
      sessionEpoch,
      state: "disconnected",
      txGate: "disconnected",
      reconnect: { state: "idle", attempts: "0" },
    });
  };
  const review = async (sessionEpoch: string, revision: string) => {
    await disconnect(sessionEpoch, revision);
    await expect(selector).toHaveText(en["tcpConnection.title"]);
    await expect(send).toBeDisabled();
    await open.press("Enter");
  };
  await draft.fill("B");
  await review("1", "2");
  const role = dialog.getByRole("combobox", { name: en["tcpConnection.role"] });
  const selectRole = async (label: string) => {
    await role.press("Enter");
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(role).toHaveText(label);
  };
  const local = dialog.getByRole("textbox", {
    name: en["tcpConnection.bindAddress"],
  });
  await selectRole(en["tcpConnection.server"]);
  await expect(local).toHaveValue("127.0.0.1");
  await expect(port).toHaveValue("");
  await port.press("Enter");
  await expect(port).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["tcpConnection.invalidPort"],
  );
  await selectRole(en["tcpConnection.client"]);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const hint = dialog.getByText(en["tcpConnection.reopen"]);
  await expect(hint).toBeVisible();
  await expect(remote).toHaveAccessibleDescription(en["tcpConnection.reopen"]);
  await expect(port).toHaveAccessibleDescription(en["tcpConnection.reopen"]);
  await expect(remote).toHaveValue("radio.example");
  await expect(port).toHaveValue("43210");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual([original]);
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.reopenGate = new Promise<void>((resolve) => {
      fixture.releaseReopen = resolve;
    });
    fixture.reopenResponses = [
      { code: "DEVICE_BUSY", message: "Peer busy", retryable: true },
      "open",
    ];
  });
  await open.press("Enter");
  await expect(remote).toHaveValue("radio.example");
  await expect(port).toHaveValue("43210");
  await connect.press("Enter");
  const pending = dialog.getByRole("button", {
    name: en["tcpConnection.connecting"],
    exact: true,
  });
  await expect(pending).toBeDisabled();
  await expect(pending).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.down("Enter");
  await expect.poll(requests).toEqual([original, original]);
  await page.evaluate(() => window.workbenchFixture.releaseReopen?.());
  await expect(dialog.getByRole("alert")).toBeVisible();
  // 失败后仍按住 Enter，不应隐式确认下一次尝试。
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await requests()).toEqual([original, original]);
  await expect(connect).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(port).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(remote).toBeFocused();
  await expect(remote).toHaveValue("radio.example");
  await expect(port).toHaveValue("43210");
  await remote.fill("backup.example");
  await port.fill("43211");
  await selectRole(en["tcpConnection.server"]);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(hint).toBeHidden();
  await expect(local).toHaveValue("127.0.0.1");
  await expect(port).toHaveValue("");
  await local.fill("::1");
  await port.fill("43212");
  await selectRole(en["tcpConnection.client"]);
  await expect(remote).toHaveValue("backup.example");
  await expect(port).toHaveValue("43211");
  await selectRole(en["tcpConnection.server"]);
  await expect(local).toHaveValue("::1");
  await expect(port).toHaveValue("43212");
  await selectRole(en["tcpConnection.client"]);
  await expect(hint).toBeHidden();
  await expect(connect).toHaveAccessibleDescription("backup.example:43211");
  expect(await requests()).toEqual([original, original]);
  await port.press("Enter");
  await expect(dialog).toBeHidden();
  const expected = [original, original, request("backup.example", 43211)];
  expect(await requests()).toEqual(expected);
  await connectedTo("backup.example:43211");
  await expect(send).toBeEnabled();
  await expect(draft).toHaveValue("B");
  expect(await writes(page)).toEqual([first]);
  await send.press("Enter");
  await expect
    .poll(() => writes(page))
    .toEqual([first, ["session", "2", "Qg=="]]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual(["QQ==", "Qg=="]);

  await checkBackup();
  await page.setViewportSize({ width: 400, height: 580 });
  await connectedTo("backup.example:43211");
  await expect(selector).toBeInViewport();
  await page.screenshot({
    path: test.info().outputPath("tcp-reconnected-narrow.png"),
  });
  await review("2", "4");
  await expect(hint).toBeVisible();
  await expect(connect).toBeInViewport();
  await auditAccessibility(page, test.info(), "tcp-reopen");
  await expect(connect).toHaveAccessibleDescription(
    "backup.example:43211 " + en["tcpConnection.reopen"],
  );
  await page.screenshot({ path: test.info().outputPath("tcp-reopen.png") });
  await expect(remote).toHaveValue("backup.example");
  await expect(port).toHaveValue("43211");
  await disconnect("3", "5");
  await expect(dialog).toBeHidden();
  await open.press("Enter");
  await expect(hint).toBeHidden();
  await remote.fill("manual.example");
  await port.fill("43213");
  await disconnect("3", "6");
  await expect(remote).toHaveValue("manual.example");
  await disconnect("4", "7");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual(expected);
  await open.press("Enter");
  await expect(remote).not.toHaveValue("manual.example");
  await expect(port).not.toHaveValue("43213");
  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [{ ...builtinTcp, driver: "another.package" }, mappedPort("mapped")],
    ),
  ).toBe(1);
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual(expected);
});

test("mapped wireless serial never replays a draft across a disconnect", async ({
  page,
}) => {
  const port = mappedPort("mapped");
  await seedWorkbenchFixture(page, {
    device: port,
    watchSessionChanges: true,
    manualSendReceipts: true,
  });
  await page.goto("./#/");
  await openWirelessMenu(page);
  await page
    .getByRole("menuitem", { name: port.systemName, exact: true })
    .press("Enter");
  await page
    .getByRole("button", { name: "Open COM11", exact: true })
    .press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
    .toBe(true);
  const { draft, send, first } = await sendSample(page);
  await draft.fill("B");
  const checkReopened = await checkReconnectedRx(
    page,
    "mapped-first",
    "mapped-reopened",
  );
  const current = { ...session(), deviceId: port.deviceId };
  await changeSession(page, {
    ...current,
    revision: "2",
    state: "disconnected",
    txGate: "disconnected",
    reconnect: { state: "idle", attempts: "0" },
  });
  await expect(send).toBeDisabled();
  await draft.press("ControlOrMeta+Enter");
  expect(await writes(page)).toEqual([first]);
  await page.evaluate(() => {
    window.workbenchFixture.reopenResponses = ["open"];
  });
  await page
    .getByRole("button", { name: "Open COM11", exact: true })
    .press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectCalls))
    .toEqual([port.deviceId, port.deviceId]);
  await expect(send).toBeEnabled();
  await expect(draft).toHaveValue("B");
  expect(await writes(page)).toEqual([first]);
  await send.press("Enter");
  await expect
    .poll(() => writes(page))
    .toEqual([first, ["session", "2", "Qg=="]]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual(["QQ==", "Qg=="]);
  await checkReopened();
});

for (const wireless of [true, false]) {
  test(`${wireless ? "wireless menu" : "device selector"} does not transfer keyboard selection to a replacement`, async ({
    page,
  }) => {
    const port = mappedPort("mapped");
    await seedWorkbenchFixture(page, {
      device: builtinTcp,
      openedCapabilities: builtinTcp.capabilities,
      secondDevice: port,
      watchDeviceDirectory: true,
    });
    await page.goto("./#/");
    const trigger = page.locator(".workbench-device-select");
    const openList = async () => {
      if (wireless) await openWirelessMenu(page);
      else await trigger.press("Enter");
    };
    const role = wireless ? "menuitem" : "option";
    const item = page.getByRole(role, { name: "COM11", exact: true });
    await openList();
    await item.focus();
    await expect(item).toBeFocused();
    const replacement = {
      ...port,
      fingerprint: {
        transport: "serial",
        evidence: "serialNumber",
        serialNumber: "B",
      } as const,
    };
    expect(
      await page.evaluate(
        (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
        [
          builtinTcp,
          replacement,
          { ...mappedPort("extra"), systemName: "COM12" },
        ],
      ),
    ).toBe(1);
    const extra = page.getByRole(role, { name: "COM12", exact: true });
    await expect(extra).toBeEnabled();
    await expect(item).toBeDisabled();
    await expect(item).not.toHaveAttribute("aria-current", "true");
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText(en["workbench.deviceChanged"], { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    if (wireless) await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Open TCP connection", exact: true }),
    ).toBeVisible();
    await openList();
    await item.focus();
    expect(
      await page.evaluate(
        (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
        [builtinTcp, replacement],
      ),
    ).toBe(1);
    await expect(extra).toHaveCount(0);
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Open COM11", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}

test("wireless choices and the TCP form cannot follow a replacement under the same ID", async ({
  page,
}) => {
  const port = mappedPort("mapped");
  await seedWorkbenchFixture(page, {
    device: port,
    secondDevice: builtinTcp,
    watchDeviceDirectory: true,
  });
  await page.goto("./#/");
  await openWirelessMenu(page);
  await page
    .getByRole("menuitem", { name: "COM11", exact: true })
    .press("Enter");
  const open = page.getByRole("button", { name: "Open COM11", exact: true });
  await expect(page.locator(".workbench-device-select")).toBeFocused();
  await open.focus();
  await expect(open).toBeFocused();
  const replacement = {
    ...port,
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "B",
    } as const,
  };
  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [replacement, builtinTcp],
    ),
  ).toBe(1);
  const picker = page.locator(".workbench-device-select");
  await expect(picker).toContainText(en["workbench.bindingUnmatched"]);
  await expect(picker).toBeFocused();
  await page.keyboard.press("Enter");
  const list = page.getByRole("listbox");
  await expect(
    list.getByRole("option", { name: "COM11", exact: true }),
  ).toBeFocused();
  await expect(
    list.getByRole("option", { disabled: true, name: /COM11/ }),
  ).toContainText(en["workbench.bindingUnmatched"]);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(picker).toContainText(en["workbench.bindingUnmatched"]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await openWirelessMenu(page);
  await page
    .getByRole("menuitem", { name: "TCP passthrough", exact: true })
    .press("Enter");
  await page
    .getByRole("button", { name: "Open TCP connection", exact: true })
    .press("Enter");
  const dialog = page.getByRole("dialog", {
    name: en["tcpConnection.title"],
    exact: true,
  });
  await expect(dialog).toBeVisible();
  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [replacement, { ...builtinTcp, driver: "another.package" }],
    ),
  ).toBe(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".workbench-device-select")).toContainText(
    en["workbench.bindingUnmatched"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
});

test("wireless menu distinguishes mapped ports with the same system name", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    device: mappedPort("mapped-a"),
    secondDevice: mappedPort("mapped-b"),
  });
  await page.goto("./#/");
  const selector = page.locator(".workbench-device-select");
  const first = "COM11 · mapped-a";
  const second = "COM11 · mapped-b";
  await expect(selector).toHaveText(first);
  await expect(
    page.getByRole("button", { name: `Open ${first}`, exact: true }),
  ).toBeVisible();
  await openWirelessMenu(page);
  const item = (name: string) =>
    page.getByRole("menuitem", { name, exact: true });
  await expect(item(first)).toBeInViewport();
  await expect(item(second)).toBeInViewport();
  await expect(item(first)).toHaveAttribute("aria-current", "true");
  await expect(item(second)).not.toHaveAttribute("aria-current", "true");
  await page.screenshot({
    path: info.outputPath("wireless-duplicate-mapped-ports.png"),
  });
  await item(second).press("Enter");
  await expect(selector).toBeFocused();
  await expect(selector).toHaveText(second);
  await expect(selector).toHaveAccessibleDescription(second);
  await expect(selector).toHaveAttribute("title", second);
  const fits = () =>
    selector
      .locator('[data-slot="select-value"]')
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
  await expect.poll(fits).toBe(true);
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(selector).toBeInViewport();
  await expect.poll(fits).toBe(true);
  await expect(
    page.getByRole("button", { name: "Workspace menu", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("wireless-selected-narrow.png"),
  });
  const open = page.getByRole("button", {
    name: `Open ${second}`,
    exact: true,
  });
  await expect(open).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await open.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toEqual([expect.objectContaining({ deviceId: "mapped-b" })]);
  await sendSample(page, "second-session");
});

for (const wireless of [true, false]) {
  const surface = wireless ? "wireless menu" : "device selector";
  for (const key of ["Enter", "Space"]) {
    test(`${surface} requires a fresh ${key} press to change ports`, async ({
      page,
    }) => {
      await seedWorkbenchFixture(page, {
        device: mappedPort("mapped-a"),
        secondDevice: mappedPort("mapped-b"),
      });
      await page.goto("./#/");
      const selector = page.locator(".workbench-device-select");
      if (wireless) {
        await page
          .getByRole("button", {
            name: en["workbench.tools.more"],
            exact: true,
          })
          .press("ArrowDown");
        await page
          .getByRole("menuitem", {
            name: en["workbench.wireless.title"],
            exact: true,
          })
          .focus();
      } else await selector.focus();
      const option = (id: string) =>
        page.getByRole(wireless ? "menuitem" : "option", {
          name: "COM11 · mapped-" + id,
          exact: true,
        });
      await page.keyboard.down(key);
      try {
        await expect(option("a")).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(option("b")).toBeFocused();
        await page.keyboard.down(key);
      } finally {
        await page.keyboard.up(key);
      }
      await expect(option("b")).toBeFocused();
      await expect(selector).toHaveText("COM11 · mapped-a");
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        await option("b").dispatchEvent("keydown", {
          key: key === "Enter" ? "Enter" : " ",
          code: key,
          ...ime,
        });
        await expect(option("b")).toBeFocused();
        await expect(selector).toHaveText("COM11 · mapped-a");
      }
      await page.keyboard.down(key);
      try {
        await expect(selector).toBeFocused();
        await expect(selector).toHaveText("COM11 · mapped-b");
        await page.keyboard.down(key);
      } finally {
        await page.keyboard.up(key);
      }
      await expect(selector).toHaveAttribute("aria-expanded", "false");
      await expect(selector).toBeFocused();
      await expect(
        page.getByRole("button", {
          name: "Open COM11 · mapped-b",
          exact: true,
        }),
      ).toBeEnabled();
      expect(
        await page.evaluate(() => window.workbenchFixture.connectCalls),
      ).toEqual([]);
      expect(await writes(page)).toEqual([]);
    });
  }
}

test.describe("compact port picker", () => {
  test.use({
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });

  for (const [wireless, language, width, height, docked] of [
    [false, "zh", 440, 425, true],
    [false, "en", 420, 360],
    [true, "en", 360, 520],
    [true, "zh", 320, 480],
  ] as const) {
    test(`${wireless ? "wireless menu" : "device selector"} shows both long port IDs before keyboard open (${language})`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const prefix = "mapped-" + "a".repeat(36);
      const first = prefix + "-A";
      const second = prefix + "-B";
      await seedWorkbenchFixture(page, {
        sidebarCollapsed: !docked,
        language,
        theme: language === "zh" ? "dark" : "light",
        device: mappedPort(first),
        secondDevice: mappedPort(second),
      });
      await page.goto("./#/");
      const selector = page.locator(".workbench-device-select");
      if (docked) {
        const nav = page.locator("#app-sidebar");
        await nav
          .getByRole("button", { name: zhCN["workbench.dockRight"] })
          .press("Space");
        await expect(nav).toHaveAttribute("data-dock", "right");
        await selector.press("Enter");
        await page.keyboard.press("ArrowDown");
        await expect(
          page.getByRole("option", { name: "COM11 · " + second, exact: true }),
        ).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(selector).toBeFocused();
        await expect(selector).toHaveAccessibleDescription("COM11 · " + first);
      }
      if (wireless) {
        await openWirelessMenu(page, language);
        await page.screenshot({ path: info.outputPath("wireless-long.png") });
      } else await selector.press("Enter");
      for (const id of [first, second]) {
        if (id === second) await page.keyboard.press("ArrowDown");
        const option = page.getByRole(wireless ? "menuitem" : "option", {
          name: `COM11 · ${id}`,
          exact: true,
        });
        await expect(option).toBeFocused();
        await expect(option).toBeInViewport({ ratio: 1 });
        // 无障碍名称即使被裁切也完整，另核对实际文字能否显示到末尾。
        await expect
          .poll(() =>
            option.evaluate((row) => {
              const box = row.getBoundingClientRect();
              const nodes = document.createTreeWalker(
                row,
                NodeFilter.SHOW_TEXT,
              );
              const range = document.createRange();
              while (nodes.nextNode()) {
                range.selectNodeContents(nodes.currentNode);
                const text = range.getBoundingClientRect();
                if (
                  text.left < box.left - 1 ||
                  text.right > box.right + 1 ||
                  text.top < box.top - 1 ||
                  text.bottom > box.bottom + 1
                )
                  return false;
              }
              return true;
            }),
          )
          .toBe(true);
      }
      if (docked) {
        const bounds = (await page.getByRole("listbox").boundingBox())!;
        const sidebar = (await page.locator("#app-sidebar").boundingBox())!;
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(sidebar.x);
      }
      await page.screenshot({ path: info.outputPath("ports-expanded.png") });
      await auditAccessibility(page, info, "port-picker");
      await page.keyboard.press("Enter");
      await expect(selector).toBeFocused();
      await expect(selector).toHaveAccessibleDescription(`COM11 · ${second}`);
      await page.screenshot({ path: info.outputPath("ports-selected.png") });
      if (wireless) {
        await openWirelessMenu(page, language);
        const target = page.getByRole("menuitem", {
          name: `COM11 · ${second}`,
          exact: true,
        });
        await expect(target).toHaveAttribute("aria-current", "true");
        await target.click();
        await expect(selector).toBeFocused();
      }
      const calls = () =>
        page.evaluate(() => window.workbenchFixture.connectCalls);
      expect(await calls()).toEqual([]);
      await page
        .getByRole("button", {
          name: `${language === "zh" ? "打开" : "Open"} COM11 · ${second}`,
          exact: true,
        })
        .press("Enter");
      await expect.poll(calls).toEqual([second]);
    });
  }
});

test("Chinese wireless menu identifies the simulator before any connection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    device: builtinTcp,
    secondDevice: {
      ...device,
      deviceId: "simulator",
      driver: "swb.market.ble-simulator",
      systemName: "swb.market.ble-simulator.transport",
      capabilities: networkCapabilities,
    },
    extensionQueryResults: {
      [discover]: { kind: "extension", value: catalog },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"], exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: zhCN["workbench.wireless.title"] })
    .press("ArrowRight");
  const item = page.getByRole("menuitem", { name: zhCN["bleSim.title"] });
  await expect(item).toBeInViewport();
  await expect(page.getByText(zhCN["workbench.wireless.spp"])).toHaveCount(0);
  await item.click();
  await page
    .getByRole("button", {
      name: zhCN["workbench.open"] + " " + zhCN["bleSim.title"],
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["bleSim.title"],
    exact: true,
  });
  const service = dialog.getByRole("combobox", {
    name: zhCN["bleSim.service"],
    exact: true,
  });
  await expect(service).toHaveText(catalog.services[0]!.name);
  await service.press("Enter");
  await page
    .getByRole("option", { name: catalog.services[1]!.name, exact: true })
    .press("Enter");
  await expect(service).toHaveText(catalog.services[1]!.name);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(0);
});

async function failDiscovery(page: Page) {
  await page.evaluate((action) => {
    window.workbenchFixture.setExtensionQueryReply(action, {
      error: {
        code: "DEVICE_BUSY",
        message: "Discovery unavailable",
        retryable: true,
      },
    });
  }, discover);
}

test("BLE simulator binds UART B, renders split UTF-8 and rediscovers B before reconnecting", async ({
  page,
}) => {
  const {
    dialog,
    service,
    notify,
    write,
    mode,
    connect,
    refresh,
    option,
    requests,
  } = await openSimulator(page, "en");
  const uartA = catalog.services[0]!;
  const second = catalog.services[1]!;
  const commandOnly = uartA.characteristics.find(
    (c) => c.command && !c.request,
  )!;
  await expect(mode).toHaveText(en["bleSim.request"]);
  await write.click();
  await option(commandOnly.uuid).click();
  await expect(mode).toHaveText(en["bleSim.command"]);
  await connect.hover();
  await page.mouse.down();
  try {
    await service.press("Enter");
    await option(second.name).press("Enter");
    await expect(service).toHaveText(second.name);
    await connect.hover();
  } finally {
    await page.mouse.up();
  }
  expect(await requests()).toEqual([]);
  await expect(service).toBeFocused();
  const rx = second.characteristics.find((c) => c.notify)!.uuid;
  const tx = second.characteristics.find((c) => c.command)!.uuid;
  const expectBinding = async () => {
    await expect(connect).toBeEnabled();
    await expect(service).toHaveText(second.name);
    await expect(notify).toHaveText(rx);
    await expect(write).toHaveText(tx);
    await expect(mode).toHaveText(en["bleSim.command"]);
  };
  await expectBinding();
  expect(await requests()).toEqual([]);
  await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
  await connect.click();
  await expect(dialog).toBeHidden();
  const request = {
    deviceId: device.deviceId,
    params: expect.objectContaining({
      transportParams: {
        revision: catalog.revision,
        service: second.uuid,
        notify: rx,
        write: tx,
        mode: "command",
      },
    }),
  };
  expect(await requests()).toEqual([request]);
  const params = ((await requests())[0]?.params as OpenParams).transportParams;
  const binding = params && resolveBinding(catalog, params);
  if (!binding) throw new Error("Missing UART B binding");
  const stream = simulatedStream(binding.payloadBytes, binding.mode, () => {});
  try {
    // Split a UTF-8 code point between the simulator's two notifications.
    const message = "A".repeat(63) + "串口";
    const { draft, send, first } = await sendSample(page, "session", message);
    const encoded = await page.evaluate(
      () => window.workbenchFixture.sentBytes[0],
    );
    if (!encoded) throw new Error("Missing BLE write");
    const bytes = Buffer.from(encoded, "base64");
    const io = { signal: AbortSignal.timeout(5000), waitMs: 0 };
    expect(await stream.write({ ...io, bytes })).toBe(69);
    const sample = { kind: "source", event: rxSource() } as const;
    let offset = 0;
    for (const [index, length] of [64, 5].entries()) {
      const chunk = await stream.read({ ...io, maxBytes: 128 });
      if (!chunk) throw new Error("Missing BLE notification");
      expect(chunk.length).toBe(length);
      expect([...chunk]).toEqual([...bytes.subarray(offset, offset + length)]);
      sample.event.eventSeq = String(index + 1);
      sample.event.payload = {
        bytesBase64: Buffer.from(chunk).toString("base64"),
        byteStart: String(offset),
        byteEnd: String(offset + length),
      };
      expect(
        await page.evaluate(
          (item: unknown) => window.workbenchFixture.emitRaw([item]),
          sample as unknown,
        ),
      ).toBe(1);
      offset += length;
    }
    await expect(page.getByRole("log")).toContainText(message);

    await draft.fill("B");
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
      .toBe(true);
    const disconnected = {
      ...session(),
      deviceId: device.deviceId,
      capabilities: networkCapabilities,
      revision: "2",
      state: "disconnected",
      txGate: "disconnected",
      reconnect: { state: "idle", attempts: "0" },
    } as const;
    await changeSession(page, disconnected);
    await expect(send).toBeDisabled();
    const reopen = page.getByRole("button", {
      name: `Open ${en["bleSim.title"]}`,
      exact: true,
    });
    await page.setViewportSize({ width: 400, height: 580 });
    await reopen.press("Enter");
    await expectBinding();
    await expect(connect).toHaveAccessibleDescription(
      [second.name + " · " + en["bleSim.command"], en["bleSim.reopen"]].join(
        " ",
      ),
    );
    await expect(connect).toBeInViewport();
    await auditAccessibility(page, test.info(), "ble-reopen");
    await page.screenshot({ path: test.info().outputPath("ble-reopen.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await requests()).toHaveLength(1);

    await failDiscovery(page);
    await reopen.press("Enter");
    await expect(dialog.getByRole("alert")).toHaveText(en["bleSim.failed"]);
    await expect(connect).toBeDisabled();
    await page.evaluate(
      ({ action, value }) => {
        window.workbenchFixture.reopenResponses = ["open"];
        window.workbenchFixture.setExtensionQueryReply(action, {
          kind: "extension",
          value,
        });
      },
      { action: discover, value: catalog },
    );
    await refresh.press("Enter");
    await expectBinding();
    expect(await requests()).toHaveLength(1);
    await connect.press("Enter");
    await expect(dialog).toBeHidden();
    expect(await requests()).toEqual([request, request]);
    await expect(send).toBeEnabled();
    await expect(draft).toHaveValue("B");
    expect(await writes(page)).toEqual([first]);

    // An intervening session was opened elsewhere. Its service is unknown.
    await changeSession(page, {
      ...disconnected,
      revision: "5",
      sessionEpoch: "3",
    });
    await expect(send).toBeDisabled();
    await reopen.press("Enter");
    await expect(service).toHaveText(en["bleSim.chooseService"]);
    await expect(connect).toBeDisabled();
    await expect(notify).toHaveCount(0);
    await service.press("Enter");
    await option(uartA.name).press("Enter");
    await expect(mode).toHaveText(en["bleSim.request"]);
    await expect(connect).toBeEnabled();
    await changeSession(page, {
      ...disconnected,
      revision: "6",
      sessionEpoch: "3",
    });
    await expect(service).toHaveText(uartA.name);
    await expect(connect).toBeEnabled();
    await changeSession(page, {
      ...disconnected,
      revision: "7",
      sessionEpoch: "4",
    });
    await expect(dialog).toBeHidden();
    await reopen.press("Enter");
    await expect(service).toHaveText(en["bleSim.chooseService"]);
    await expect(connect).toBeDisabled();
    expect(await requests()).toEqual([request, request]);
    expect(await writes(page)).toEqual([first]);
  } finally {
    await stream.close();
  }
});

test("narrow Chinese BLE simulator retains a rejected draft and blocks stale submissions after discovery fails", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 560 });
  const { dialog, notify, mode, connect, refresh, option, requests } =
    await openSimulator(page, "zh");
  const alternate = catalog.services[0]!.characteristics.filter(
    (c) => c.notify,
  )[1]!.uuid;
  await notify.click();
  await option(alternate).click();
  await mode.click();
  await option(zhCN["bleSim.command"]).click();
  await connect.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(dialog.getByRole("alert")).toHaveText(
      zhCN["nativeError.deviceBusy"],
    );
    await expect(connect).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(notify).toHaveText(alternate);
  await expect(mode).toHaveText(zhCN["bleSim.command"]);
  await expect(connect).toBeEnabled();
  await page.setViewportSize({ width: 360, height: 290 });
  await notify.focus();
  await page.screenshot({
    path: test.info().outputPath("ble-simulator-short.png"),
  });
  await expect(connect).toBeInViewport({ ratio: 1 });
  await expect(connect).toHaveAccessibleDescription(
    "UART A · " + zhCN["bleSim.command"],
  );
  await expect(refresh).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  expect(await requests()).toHaveLength(1);
  await failDiscovery(page);
  await refresh.press("Enter");
  await expect(connect).toBeDisabled();
  await expect(refresh).toBeEnabled();
  await expect(refresh).toBeFocused();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.locator(".workbench-network-fields")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(refresh).toBeFocused();
  await auditAccessibility(page, test.info(), "ble-discovery-failure");
  await page.evaluate(
    ({ action, value }) =>
      window.workbenchFixture.setExtensionQueryReply(action, {
        kind: "extension",
        value,
      }),
    { action: discover, value: { ...catalog, revision: "stale" } },
  );
  await refresh.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(connect).toBeDisabled();
  await page.evaluate(
    ({ action, value }) =>
      window.workbenchFixture.setExtensionQueryReply(action, {
        kind: "extension",
        value,
      }),
    { action: discover, value: catalog },
  );
  await refresh.click();
  await expect(connect).toBeEnabled();
  await expect(notify).toHaveText(alternate);
  await expect(mode).toHaveText(zhCN["bleSim.command"]);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(await requests()).toHaveLength(1);
  await connect.press("Enter");
  await expect(dialog.getByRole("alert")).toHaveText(
    zhCN["nativeError.deviceBusy"],
  );
  await expect(connect).toBeFocused();
  const attempts = await requests();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});
