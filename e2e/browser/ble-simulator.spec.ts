import { expect, test, type Page } from "@playwright/test";
import { simulatedCatalog } from "../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { builtinTcp, device, networkCapabilities } from "./transport.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

const discover = "swb.market.ble-simulator.discover";
const catalog = simulatedCatalog();

async function openSimulator(page: Page, language: "en" | "zh") {
  const t = language === "en" ? en : zhCN;
  await seedWorkbenchFixture(page, {
    language,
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

test("wireless menu selects a mapped port or TCP without opening either", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    device: builtinTcp,
    secondDevice: {
      ...device,
      deviceId: "mapped",
      systemName: "COM11",
      fingerprint: { transport: "serial", evidence: "unreliable" },
    },
  });
  await page.goto("./#/");
  const choose = async (name: string) => {
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: "Wireless serial" })
      .press("ArrowRight");
    await expect(page.getByText(en["workbench.wireless.spp"])).toBeVisible();
    await page.getByRole("menuitem", { name, exact: true }).press("Enter");
    await expect(page.locator(".workbench-device-select")).toBeFocused();
  };
  await choose("COM11");
  await expect(
    page.getByRole("button", { name: "Open COM11", exact: true }),
  ).toBeVisible();
  await choose("TCP passthrough");
  await expect(
    page.getByRole("button", { name: "Open TCP connection", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(0);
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
  await expect(
    dialog.getByRole("combobox", { name: zhCN["bleSim.service"], exact: true }),
  ).toHaveText(catalog.services[0]!.name);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(0);
});

test("BLE simulator narrows write modes and submits only the selected service's characteristics", async ({
  page,
}) => {
  const { dialog, service, notify, write, mode, connect, option, requests } =
    await openSimulator(page, "en");
  const first = catalog.services[0]!;
  const second = catalog.services[1]!;
  const commandOnly = first.characteristics.find(
    (c) => c.command && !c.request,
  )!;
  await expect(mode).toHaveText(en["bleSim.request"]);
  await write.click();
  await option(commandOnly.uuid).click();
  await expect(mode).toHaveText(en["bleSim.command"]);
  await service.click();
  await option(second.name).click();
  const rx = second.characteristics.find((c) => c.notify)!.uuid;
  const tx = second.characteristics.find((c) => c.command)!.uuid;
  await expect(notify).toHaveText(rx);
  await expect(write).toHaveText(tx);
  await expect(mode).toHaveText(en["bleSim.command"]);
  expect(await requests()).toEqual([]);
  await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
  await connect.click();
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual([
    {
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
    },
  ]);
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
  await connect.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    zhCN["nativeError.deviceBusy"],
  );
  await expect(notify).toHaveText(alternate);
  await expect(mode).toHaveText(zhCN["bleSim.command"]);
  await expect(connect).toBeEnabled();
  expect(await requests()).toHaveLength(1);
  await page.evaluate((action) => {
    window.workbenchFixture.setExtensionQueryReply(action, {
      error: {
        code: "DEVICE_BUSY",
        message: "Discovery unavailable",
        retryable: true,
      },
    });
  }, discover);
  await refresh.click();
  await expect(connect).toBeDisabled();
  await expect(refresh).toBeEnabled();
  await expect(dialog.getByRole("alert")).toBeVisible();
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
});
