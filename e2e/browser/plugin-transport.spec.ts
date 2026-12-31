import { pasteLines } from "./automation-hex";
import { confirmWhilePressed, withComposition } from "./keyboard";
import {
  builtinTcp,
  device,
  networkCapabilities,
  editWhilePressed,
} from "./transport.fixture";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { auditAccessibility } from "./accessibility";
import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer as createHttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { register as registerPipe } from "../../packages/plugin-sdk/examples/reference-pipe/main";
import { buildOfflineBle } from "../../scripts/test-fixtures/offline-plugin.mjs";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { createServer, type Socket } from "node:net";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { simulatedCatalog } from "../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import type {
  NodeQueryHandler,
  TransportOpenHandler,
} from "../../packages/plugin-sdk/src/node";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import type { DeviceDescriptor, OpenParams } from "@serial-workbench/contracts";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { register as registerDeviceWebsocket } from "../../packages/plugin-sdk/examples/reference-websocket/builtin";

for (const dismiss of [true, false]) {
  test(`a late transport form respects ${dismiss ? "Escape" : "keyboard focus"} while loading`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, { device });
    const { release } = await holdWorkbenchChunk(
      page,
      "plugin-transport-parameters",
    );
    const open = page.getByRole("button", {
      name: `${en["workbench.open"]} ${device.systemName}`,
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: en["workbench.pluginTransportParameters"],
    });
    const field = dialog.getByRole("textbox", { name: device.systemName });
    const close = dialog.getByRole("button", {
      name: en["workbench.closeView"],
    });
    try {
      await page.goto("./#/");
      await open.click();
      await expect(dialog.getByRole("status")).toHaveText(en["common.loading"]);
      if (dismiss) {
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(open).toBeFocused();
      } else {
        await page.keyboard.press("Tab");
        await expect(close).toBeFocused();
      }
    } finally {
      release();
    }
    if (dismiss) {
      await open.click();
      await expect(field).toBeFocused();
    } else {
      await expect(field).toBeVisible();
      await expect(close).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}

for (const variant of ["wide", "short", "short-en"] as const) {
  const narrow = variant !== "wide";
  const chinese = variant === "short";
  test(`plugin JSON validation returns to editing without changing the draft (${variant})`, async ({
    page,
  }, info) => {
    const messages = chinese ? zhCN : en;
    await page.setViewportSize(
      narrow ? { width: 400, height: 365 } : { width: 1280, height: 720 },
    );
    await seedWorkbenchFixture(page, {
      device,
      language: chinese ? "zh" : "en",
      theme: narrow ? "dark" : "light",
    });
    await page.goto("./#/");
    const trigger = page.getByRole("button", {
      name: messages["workbench.open"] + " " + device.systemName,
      exact: true,
    });
    await trigger.click();
    const dialog = page.getByRole("dialog", {
      name: messages["workbench.pluginTransportParameters"],
    });
    const parameters = dialog.getByRole("textbox", { name: device.systemName });
    const submit = dialog.getByRole("button", {
      name: messages["workbench.open"],
      exact: true,
    });
    const text = "{\n" + '  "line": 1,\n'.repeat(30) + '  "tail":';
    await parameters.fill(text);
    await parameters.press("Control+End");
    await parameters.press("Tab");
    await expect(submit).toBeFocused();
    await page.keyboard.down("Enter");
    try {
      await expect(dialog.getByRole("alert")).toHaveText(
        messages["workbench.pluginTransportInvalid"],
      );
      await dialog.screenshot({
        path: info.outputPath("json-" + variant + ".png"),
      });
      await expect(parameters).toBeFocused();
      await expect(submit).toBeInViewport({ ratio: 1 });
      const editorBox = await parameters.boundingBox();
      const dialogBox = await dialog.boundingBox();
      if (!narrow)
        expect(editorBox!.height).toBeGreaterThan(dialogBox!.height / 2);
      await expect(parameters).toHaveAttribute("aria-invalid", "true");
      const hiddenTail = await parameters.evaluate(
        (input) =>
          input.scrollHeight -
          input.scrollTop -
          input.clientHeight -
          Number.parseFloat(getComputedStyle(input).paddingBottom),
      );
      expect(hiddenTail).toBeLessThanOrEqual(1);
      const ink = dialog.locator(".workbench-json-ink");
      await expect(ink).toHaveText(text);
      await expect
        .poll(async () =>
          Math.abs(
            (await ink.evaluate((el) => el.scrollTop)) -
              (await parameters.evaluate((el) => el.scrollTop)),
          ),
        )
        .toBeLessThanOrEqual(1);
      await expect(parameters).toHaveAccessibleDescription(
        messages["workbench.pluginTransportHint"] +
          " " +
          messages["workbench.pluginTransportInvalid"],
      );
      await page.keyboard.down("Enter");
      await expect(parameters).toHaveValue(text);
    } finally {
      await page.keyboard.up("Enter");
    }
    await page.keyboard.press("Enter");
    await expect(parameters).toHaveValue(text + "\n");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("plugin JSON composition never submits a tentative endpoint", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    device,
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: en["workbench.open"] + " " + device.systemName,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.pluginTransportParameters"],
  });
  const parameters = dialog.getByRole("textbox", { name: device.systemName });
  const connect = dialog.getByRole("button", {
    name: en["workbench.open"],
    exact: true,
  });
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const draft = '{"endpoint":"line-"}';
  await parameters.fill(draft);
  await parameters.press("End");
  await parameters.press("ArrowLeft");
  await parameters.press("ArrowLeft");
  await withComposition(page, async (compose, commit) => {
    await compose("er");
    await expect(parameters).toHaveValue('{"endpoint":"line-er"}');
    await dialog.screenshot({ path: info.outputPath("plugin-json-input.png") });
    await expect(dialog.locator(".workbench-json-ink")).toHaveCount(0);
    await confirmWhilePressed(page, connect, () => commit("二"));
  });
  await expect(parameters).toBeFocused();
  await expect(parameters).toHaveValue('{"endpoint":"line-二"}');
  await expect(dialog.locator(".workbench-json-ink")).toHaveText(
    '{"endpoint":"line-二"}',
  );
  expect(await requests()).toEqual([]);
  await connect.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["nativeError.deviceBusy"],
  );
  expect(await requests()).toEqual([
    expect.objectContaining({
      params: expect.objectContaining({
        transportParams: { endpoint: "line-二" },
      }),
    }),
  ]);
  await parameters.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("x");
    await expect(dialog.getByRole("alert")).toHaveText(
      en["nativeError.deviceBusy"],
    );
    await compose("");
  });
  await expect(dialog.getByRole("alert")).toHaveText(
    en["nativeError.deviceBusy"],
  );
  expect(await requests()).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("plugin connection sends only valid JSON objects and retains the draft on a Host error", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    device,
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  const open = page.getByRole("button", {
    name: `${en["workbench.open"]} ${device.systemName}`,
    exact: true,
  });
  await open.click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.pluginTransportParameters"],
  });
  const parameters = dialog.getByRole("textbox", { name: device.systemName });
  const connect = dialog.getByRole("button", { name: en["workbench.open"] });
  await expect(parameters).toBeFocused();
  await parameters.fill('{"port": 9007199254740992}');
  await connect.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["workbench.pluginTransportInvalid"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);

  const draft = '{\n"port": 43210}';
  await parameters.fill('{"port": 43209}');
  await editWhilePressed(connect, parameters, draft);
  await parameters.fill("{");
  await parameters.press("Enter");
  await page.keyboard.insertText('"port": 43210}');
  await expect(parameters).toHaveValue(draft);
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  expect(await requests()).toEqual([]);
  await connect.focus();
  try {
    await page.keyboard.down("Enter");
    await expect(dialog.getByRole("alert")).toHaveText(
      en["nativeError.deviceBusy"],
    );
    await expect(connect).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(parameters).toHaveValue(draft);
  const first = await requests();
  expect(first).toEqual([
    {
      deviceId: "device",
      params: expect.objectContaining({ transportParams: { port: 43210 } }),
    },
  ]);
  await page.keyboard.down("Enter");
  await expect.poll(requests).toEqual([...first, ...first]);
  await expect(connect).toBeFocused();
  await expect(parameters).toHaveValue(draft);

  await page.keyboard.press("Escape");
  const discard = page.getByRole("button", { name: en["lifecycle.discard"] });
  await expect(
    page.getByRole("button", { name: en["common.cancel"], exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(discard).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(discard).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(discard).toBeHidden();
  await expect(parameters).toHaveValue(draft);
  expect(await requests()).toEqual([...first, ...first]);

  await parameters.press("Escape");
  await discard.click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test("successful plugin connection clears its parameter draft from window work", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { device });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${en["workbench.open"]} ${device.systemName}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.pluginTransportParameters"],
  });
  await dialog
    .getByRole("textbox", { name: device.systemName })
    .fill('{"port": 43210}');
  const hasWindowWork = () =>
    page.evaluate(() => window.workbenchFixture.windowWorkNames.length > 0);
  await expect.poll(hasWindowWork).toBe(true);
  await dialog.getByRole("button", { name: en["workbench.open"] }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(hasWindowWork).toBe(false);
});

for (const picker of [false, true]) {
  test(`offline SDK BLE ZIP accepts UART B from the ${picker ? "service picker" : "generic connection dialog"}`, async ({
    page,
  }, testInfo) => {
    const { id, provider, draft, register, manifest } = await buildOfflineBle();
    if (!validateNodePackageManifest(manifest))
      throw new Error("Invalid BLE ZIP");
    const action = manifest.contributes.queries[0]!;
    expect(action.actionId).toBe(id + ".discover");
    const registered: {
      open?: TransportOpenHandler;
      discover?: NodeQueryHandler;
    } = {};
    const dispose = await register({
      queries: {
        register(actionId, handler) {
          expect(actionId).toBe(action.actionId);
          registered.discover = handler;
        },
      },
      transports: {
        register(actionId, open) {
          expect(actionId).toBe(provider);
          registered.open = open;
        },
      },
    });
    try {
      if (!registered.open) throw new Error("Missing BLE provider");

      if (!registered.discover) throw new Error("Missing discovery query");
      const discovered = await registered.discover({
        protocolVersion: "1.0",
        instanceEpoch: "1",
        actorId: "actor",
        hostId: device.hostId,
        actionId: action.actionId,
        requestId: randomUUID(),
        params: {},
        target: { kind: "host", hostId: device.hostId, id: device.hostId },
        revealTarget: { pageId: "workbench" },
      });
      const catalog = simulatedCatalog();
      expect(discovered).toEqual(catalog);
      await seedWorkbenchFixture(page, {
        extraActions: [action],
        secondDevice: picker
          ? { ...builtinTcp, deviceId: "other-tcp" }
          : undefined,
        extensionQueryResults: {
          [action.actionId]: { kind: "extension", value: discovered },
        },
        device: {
          ...device,
          systemName: provider,
          driver: id,
          capabilities: networkCapabilities,
        },
      });
      await page.goto("./#/");
      const discoveries = () =>
        page.evaluate(() =>
          window.workbenchFixture.hostQueries.filter((id) =>
            id.endsWith(".discover"),
          ),
        );
      if (picker) {
        const menu = async () => {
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
            .press("ArrowRight");
        };
        await menu();
        await page
          .getByRole("menuitem", {
            name: en["workbench.wireless.tcp"],
            exact: true,
          })
          .press("Enter");
        await expect(
          page.getByRole("button", {
            name: en["workbench.open"] + " " + en["tcpConnection.title"],
            exact: true,
          }),
        ).toBeVisible();
        await menu();
        const uart = page.getByRole("menuitem", {
          name: "BLE UART · " + id,
          exact: true,
        });
        await expect(uart).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath("wireless-uart.png"),
        });
        await uart.press("Enter");
        await expect(page.locator(".workbench-device-select")).toBeFocused();
        expect(await discoveries()).toEqual([]);
        expect(
          await page.evaluate(() => window.workbenchFixture.connectRequests),
        ).toEqual([]);
      }
      await page
        .getByRole("button", {
          name: en["workbench.open"] + " " + provider,
          exact: true,
        })
        .click();
      const dialog = page.getByRole("dialog", {
        name: en["workbench.pluginTransportParameters"],
      });

      const input = dialog.getByRole("textbox", { name: provider });
      await expect(input).toBeVisible();
      expect(await discoveries()).toEqual([]);
      await input.fill(draft);
      if (picker) {
        await page.setViewportSize({ width: 420, height: 720 });
        const toggle = dialog.getByRole("button", {
          name: en["bleSim.discover"],
        });
        const refresh = dialog.getByRole("button", {
          name: en["bleSim.refresh"],
        });
        const service = dialog.getByRole("combobox", {
          name: en["bleSim.service"],
          exact: true,
        });
        const connect = dialog.getByRole("button", {
          name: en["workbench.open"],
          exact: true,
        });
        await input.press("Control+End");
        await withComposition(page, async (compose) => {
          await compose("yi");
          await confirmWhilePressed(page, toggle, () => compose(""));
        });
        await expect(input).toBeFocused();
        await expect(input).toHaveValue(draft);
        expect(await discoveries()).toEqual([]);
        await toggle.press("Enter");
        await expect(service).toHaveText(en["bleSim.select"]);
        expect(await discoveries()).toEqual([action.actionId]);
        await expect(connect).toBeDisabled();
        await service.click();
        await page.getByRole("option", { name: "UART A" }).click();
        await expect(connect).toBeEnabled();
        const custom = {
          ...catalog,
          revision: "modified",
          services: [{ ...catalog.services[1]!, name: "Lab Sensor" }],
        };
        const reply = (value: typeof catalog) =>
          page.evaluate(
            ({ key, value }) =>
              window.workbenchFixture.setExtensionQueryReply(key, {
                kind: "extension",
                value,
              }),
            { key: action.actionId, value },
          );
        await reply(custom);
        await refresh.click();
        await expect(service).toHaveText(en["bleSim.select"]);
        await expect(connect).toBeDisabled();
        await service.click();
        await page.getByRole("option", { name: "Lab Sensor" }).click();
        await reply({ ...catalog, services: [] });
        await refresh.click();
        await expect(dialog.getByRole("alert")).toHaveText(
          en["bleSim.discoveryFailed"],
        );
        await expect(service).toBeHidden();
        await expect(connect).toBeDisabled();
        await dialog.getByRole("button", { name: en["bleSim.manual"] }).click();
        await expect(input).toHaveValue(draft);
        await input.fill("{}");
        await reply(catalog);
        await toggle.click();
        await service.click();
        await page.getByRole("option", { name: "UART B" }).click();
        await expect(
          dialog.getByRole("combobox", {
            name: en["bleSim.mode"],
            exact: true,
          }),
        ).toHaveText(en["bleSim.command"]);
        await expect(dialog.getByRole("status")).toContainText("64");
        await page.screenshot({ path: testInfo.outputPath("uart.png") });
        const queries = await page.evaluate(() =>
          window.workbenchFixture.queryInputs.filter((q) =>
            q.actionId.endsWith(".discover"),
          ),
        );
        expect(queries).toMatchObject(
          Array(4).fill({
            actionId: id + ".discover",
            hostId: device.hostId,
            target: { kind: "host", hostId: device.hostId, id: device.hostId },
            params: {},
            revealTarget: { pageId: "workbench" },
          }),
        );
      }
      await dialog.getByRole("button", { name: en["workbench.open"] }).click();
      await expect(dialog).toBeHidden();
      const requests = await page.evaluate(
        () => window.workbenchFixture.connectRequests,
      );
      expect(requests).toHaveLength(1);
      expect(requests[0]?.deviceId).toBe(device.deviceId);
      const params = (requests[0]?.params as OpenParams).transportParams;
      expect(params).toEqual(JSON.parse(draft));
      if (!params) throw new Error("Missing BLE parameters");

      const signal = AbortSignal.timeout(5000);
      const stream = await registered.open({ params, signal });
      if (!("read" in stream)) throw new Error("Expected BLE stream");
      const io = { signal, waitMs: 0, maxBytes: 128 };
      const bytes = new TextEncoder().encode("A".repeat(64) + "B");
      expect(await stream.write({ ...io, bytes })).toBe(65);
      expect(await stream.read(io)).toEqual(bytes.slice(0, 64));
      expect(await stream.read(io)).toEqual(bytes.slice(64));
      await stream.close();
    } finally {
      await dispose?.();
    }
  });
}

function bluezFixture() {
  const manifest: unknown = createRequire(import.meta.url)(
    "../../packages/plugin-sdk/examples/reference-bluez/manifest.json",
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid BlueZ manifest");
  const action = manifest.contributes.queries[0]!;
  const provider = manifest.contributes.transports[0]!.actionId;
  return { manifest, action, provider };
}

test("BlueZ reviews long peripheral IDs and duplicate service names before opening", async ({
  page,
}, info) => {
  const { manifest, action, provider } = bluezFixture();
  const services = simulatedCatalog().services.map((s) => ({
    ...s,
    name: "UART",
  }));
  const prefix = "bench-" + "9".repeat(56);
  const b = prefix + "B";
  const peripherals = [prefix + "A", b].map((id) => ({
    id,
    name: "Controller",
    revision: "bench1",
    services,
  }));
  await page.setViewportSize({ width: 360, height: 380 });
  await seedWorkbenchFixture(page, {
    extraActions: [action],
    device: {
      ...device,
      driver: manifest.id,
      systemName: provider,
      capabilities: networkCapabilities,
    },
    extensionQueryResults: {
      [action.actionId]: { kind: "extension", value: { peripherals } },
    },
    connectFailure: { code: "DEVICE_BUSY", message: "busy", retryable: true },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open " + provider, exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.pluginTransportParameters"],
  });
  const connect = dialog.getByRole("button", {
    name: en["workbench.open"],
    exact: true,
  });
  const refresh = dialog.getByRole("button", {
    name: en["bleSim.refresh"],
    exact: true,
  });
  const json = dialog.getByRole("textbox", { name: provider, exact: true });
  await json.fill('{"timeout":32}');
  await dialog.getByRole("button", { name: en["bleSim.discover"] }).click();
  const peripheral = dialog.getByRole("combobox", {
    name: en["bleSim.peripheral"],
    exact: true,
  });
  await peripheral.press("Enter");
  const second = page.getByRole("option", {
    name: "Controller · " + b,
    exact: true,
  });
  await expect(second).toBeVisible();
  expect(
    await second
      .getByText("Controller", { exact: true })
      .evaluate((el) => el.getClientRects().length),
  ).toBe(1);
  await page.screenshot({ path: info.outputPath("bluez-identical.png") });
  await second.click();
  await expect(peripheral).toHaveAccessibleDescription(b);
  await expect(connect).toBeDisabled();
  const service = dialog.getByRole("combobox", {
    name: en["bleSim.service"],
    exact: true,
  });
  await service.press("Enter");
  const name = "UART · " + services[1]!.uuid;
  const opt = page.getByRole("option", { name, exact: true });
  await expect(opt).toBeVisible();
  await page.screenshot({ path: info.outputPath("bluez-service-list.png") });
  await opt.click();
  await expect(service).toBeFocused();
  await expect(service).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("bluez-selected.png") });
  const preview = dialog.locator("code");
  await expect(preview).toHaveAttribute("tabindex", "0");
  await preview.focus();
  await page.keyboard.press("End");
  await expect
    .poll(() => preview.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await expect(connect).toBeInViewport({ ratio: 1 });
  await expect(refresh).toBeInViewport({ ratio: 1 });
  await expect(connect).toHaveAccessibleDescription(
    [b, name, en["bleSim.command"]].join(" · "),
  );
  await auditAccessibility(page, info, "bluez-long-selection");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  expect(await requests()).toEqual([]);
  await connect.click();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["nativeError.deviceBusy"],
  );
  expect(await requests()).toEqual([
    {
      deviceId: device.deviceId,
      params: expect.objectContaining({
        transportParams: {
          peripheralId: b,
          revision: "bench1",
          service: services[1]!.uuid,
          notify: services[1]!.characteristics[0]!.uuid,
          write: services[1]!.characteristics[1]!.uuid,
          mode: "command",
        },
      }),
    },
  ]);
  await dialog.getByRole("button", { name: en["bleSim.manual"] }).click();
  await expect(json).toHaveValue('{"timeout":32}');
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(await requests()).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("BlueZ requires a fresh peripheral and service choice for identical UART UUIDs", async ({
  page,
}, info) => {
  const { manifest, action, provider } = bluezFixture();
  const { services } = simulatedCatalog();
  const a = { ...services[0]!, name: "UART" };
  const b = { ...services[1]!, name: a.name, uuid: a.uuid };
  await page.setViewportSize({ width: 400, height: 760 });
  await seedWorkbenchFixture(page, {
    extraActions: [action],
    device: {
      ...device,
      driver: manifest.id,
      systemName: provider,
      capabilities: networkCapabilities,
    },
    extensionQueryResults: {
      [action.actionId]: { kind: "extension", value: { peripherals: [] } },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: `Open ${provider}`, exact: true })
    .press("Enter");
  const dialog = page.getByRole("dialog", {
    name: en["workbench.pluginTransportParameters"],
  });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const select = (name: string) =>
    dialog.getByRole("combobox", { name, exact: true });
  const choose = async (name: string, option: string) => {
    await select(name).press("Enter");
    await page
      .getByRole("option", { name: option, exact: true })
      .press("Enter");
  };
  const connect = button(en["workbench.open"]);
  const peripheral = en["bleSim.peripheral"];
  const service = en["bleSim.service"];
  await button(en["bleSim.discover"]).press("Enter");
  await expect(dialog.getByText(en["bleSim.noPeripherals"])).toBeVisible();
  await expect(connect).toBeDisabled();

  const refresh = async (revision: string) => {
    await page.evaluate(
      ({ actionId, peripherals }) =>
        window.workbenchFixture.setExtensionQueryReply(actionId, {
          kind: "extension",
          value: { peripherals },
        }),
      {
        actionId: action.actionId,
        peripherals: [
          { id: "A", name: "Bench", revision: "a1", services: [a] },
          { id: "B", name: "Bench", revision, services: [b] },
        ],
      },
    );
    await button(en["bleSim.refresh"]).press("Enter");
    await expect(select(peripheral)).toHaveText(en["bleSim.selectPeripheral"]);
    await expect(select(service)).toBeHidden();
    await expect(connect).toBeDisabled();
  };
  await refresh("b1");
  await choose(peripheral, "Bench · A");
  await expect(select(peripheral)).toHaveAccessibleDescription("A");
  await expect(select(service)).toHaveText(en["bleSim.select"]);
  await expect(connect).toBeDisabled();
  await choose(service, a.name);
  await expect(connect).toBeEnabled();
  await choose(peripheral, "Bench · B");
  await expect(select(peripheral)).toHaveAccessibleDescription("B");
  await expect(select(service)).toHaveText(en["bleSim.select"]);
  await expect(connect).toBeDisabled();
  await choose(service, b.name);
  await expect(connect).toBeEnabled();
  await refresh("b2");
  await choose(peripheral, "Bench · B");
  await expect(select(service)).toHaveText(en["bleSim.select"]);
  await expect(connect).toBeDisabled();
  await choose(service, b.name);
  await expect(select(en["bleSim.mode"])).toHaveText(en["bleSim.command"]);
  await expect(connect).toBeEnabled();
  await expect(
    dialog.getByText(
      en["bleSim.writePayload"].replace("{count}", String(b.payloadBytes)),
    ),
  ).toBeVisible();
  await expect(connect).toBeInViewport({ ratio: 1 });
  await expect(button(en["bleSim.refresh"])).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("bluez-peripheral.png") });
  await page.setViewportSize({ width: 400, height: 360 });
  await select(en["bleSim.mode"]).focus();
  await page.keyboard.press("Tab");
  await expect(button(en["bleSim.refresh"])).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(connect).toBeFocused();
  await expect(connect).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("bluez-short.png") });
  await expect(connect).toHaveAccessibleDescription(
    "B · UART · " + en["bleSim.command"],
  );
  await expect(
    dialog.getByText("B · UART · " + en["bleSim.command"], { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  expect(await requests()).toEqual([]);
  await connect.press("Enter");
  await expect(dialog).toBeHidden();
  const opened = await requests();
  expect(opened).toHaveLength(1);
  expect(opened[0]?.deviceId).toBe(device.deviceId);
  expect((opened[0]?.params as OpenParams).transportParams).toEqual({
    peripheralId: "B",
    revision: "b2",
    service: b.uuid,
    notify: b.characteristics[0]!.uuid,
    write: b.characteristics[1]!.uuid,
    mode: "command",
  });
});

const pipe = {
  ...device,
  systemName: "reference.pipe.transport",
  driver: "reference.pipe",
  capabilities: networkCapabilities,
};

test("short Chinese local pipe reviews the exact path and clears a rejected attempt on edit", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 760 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    device: { ...device, deviceId: "other" },
    secondDevice: pipe,
    localHostPlatform: "linux",
    connectFailure: { code: "DEVICE_BUSY", message: "busy", retryable: true },
  });
  await page.goto("./#/");
  await page.getByRole("combobox", { name: "选择设备", exact: true }).click();
  await page.getByRole("option", { name: "本机管道", exact: true }).click();
  const opener = page.getByRole("button", {
    name: zhCN["workbench.open"] + " " + zhCN["pipeConnection.title"],
    exact: true,
  });
  await opener.press("Enter");
  const dialog = page.getByRole("dialog", {
    name: zhCN["pipeConnection.title"],
  });
  const field = dialog.getByRole("textbox");
  const open = dialog.getByRole("button", {
    name: zhCN["workbench.open"],
    exact: true,
  });
  const alert = dialog.getByRole("alert");
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  await expect(field).toBeFocused();
  const path = "/tmp/" + "界".repeat(27) + "  A.sock";
  await field.fill("/tmp/previous.sock");
  await editWhilePressed(open, field, path);
  await page.screenshot({ path: info.outputPath("pipe-wide.png") });
  await page.setViewportSize({ width: 360, height: 265 });
  await field.focus();
  await page.screenshot({ path: info.outputPath("pipe-short.png") });
  const preview = dialog.locator("code");
  await expect(open).toHaveAccessibleDescription(path.replace("  ", " "));
  await expect(preview).toHaveCSS("white-space", "break-spaces");
  expect(await preview.textContent()).toBe(path);
  await expect(field).toHaveAccessibleDescription(/94.*Linux.*107/);
  await expect(open).toBeInViewport({ ratio: 1 });
  expect(await requests()).toEqual([]);
  await page.keyboard.down("Enter");
  try {
    await expect(alert).toHaveText(zhCN["nativeError.deviceBusy"]);
    await page.keyboard.down("Enter");
    await expect(field).toBeFocused();
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.screenshot({ path: info.outputPath("pipe-busy.png") });
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
  for (const item of [field, alert, open, preview])
    await expect(item).toBeInViewport({ ratio: 1 });
  await auditAccessibility(page, info, "pipe-retry");
  await expect(field).toHaveValue(path);
  expect(await requests()).toHaveLength(1);
  await field.fill(path + "2");
  await expect(alert).toHaveCount(0);
  await field.fill(path);
  await expect(alert).toHaveCount(0);
  await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
  await field.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual(
    [1, 2].map(() => ({
      deviceId: pipe.deviceId,
      params: expect.objectContaining({ transportParams: { endpoint: path } }),
    })),
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

const macPath = "/" + "界".repeat(34);
for (const [platform, invalid, endpoint] of [
  ["win32", "/tmp/swb.sock", "swb-test"],
  ["darwin", macPath + "a", macPath],
  ["linux", "swb-test", macPath + "abcd"],
] as const) {
  test(`local pipe validates against the attached ${platform} Host`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      device: pipe,
      localHostPlatform: platform,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Local pipe", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Local pipe" });
    const field = dialog.getByRole("textbox");
    await field.fill(invalid);
    await field.press("Enter");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByRole("alert")).toContainText(
      platform === "win32"
        ? "Windows"
        : platform === "darwin"
          ? "104"
          : "Linux",
    );
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    await field.fill(endpoint);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    // 未给按键打组字标记时，确认和取消选词仍属于正在编辑的输入框。
    await field.dispatchEvent("compositionstart");
    await field.press("Enter");
    await field.press("Escape");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(endpoint);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    await field.dispatchEvent("compositionend");
    // 即使切换焦点时没有收到 compositionend，返回输入框后也应能正常确认。
    await field.dispatchEvent("compositionstart");
    await field.press("Tab");
    const cancel = dialog.getByRole("button", {
      name: en["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      dialog.getByRole("button", { name: "Open", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();
    await field.press("Enter");
    await expect(dialog).toBeHidden();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([
      {
        deviceId: pipe.deviceId,
        params: expect.objectContaining({ transportParams: { endpoint } }),
      },
    ]);
  });
}

test("local pipe form and HEX exchange use the SDK stream without serial controls", async ({
  page,
}) => {
  const windows = process.platform === "win32";
  const name = "swb-e2e-" + randomUUID();
  const endpoint = windows ? name : "/tmp/" + name;
  await seedWorkbenchFixture(page, {
    device: pipe,
    secondDevice: { ...device, deviceId: "other" },
    openedCapabilities: networkCapabilities,
    manualSendReceipts: true,
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option", { name: "Local pipe", exact: true }).click();
  await page
    .getByRole("button", { name: "Open Local pipe", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Local pipe" });
  const field = dialog.getByRole("textbox", {
    name: "Pipe name or socket path",
  });
  const open = dialog.getByRole("button", { name: "Open", exact: true });
  await expect(field).toBeFocused();
  const path = "/" + "界".repeat(34);
  await field.fill(path);
  await expect(field).toHaveAccessibleDescription(
    /103 UTF-8 bytes.*macOS 103.*Linux 107/,
  );
  await field.fill(path + "abcd");
  await expect(field).toHaveAccessibleDescription(
    /107 UTF-8 bytes.*Fits Linux/,
  );
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
  await field.fill(path + "abcde");
  await expect(field).toHaveAccessibleDescription(/108 UTF-8 bytes/);
  await field.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("a".repeat(129));
  await expect(field).toHaveAccessibleDescription(/129 characters.*128/);
  await field.press("Enter");
  await field.fill("a".repeat(128));
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
  await field.fill("../a");
  await open.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await field.fill(endpoint);
  await open.click();
  await expect(dialog).toBeHidden();
  const requests = await page.evaluate(
    () => window.workbenchFixture.connectRequests,
  );
  expect(requests).toEqual([
    {
      deviceId: pipe.deviceId,
      params: expect.objectContaining({ transportParams: { endpoint } }),
    },
  ]);
  const params = (requests[0]?.params as OpenParams).transportParams;
  if (!params) throw new Error("Missing pipe endpoint");
  const settings = page.getByRole("button", {
    name: en["workbench.tools.parameters"],
    exact: true,
  });
  await expect(settings).toHaveAttribute(
    "aria-description",
    "Local pipe · " + en["workbench.transport.stream"],
  );
  await settings.click();
  await expect(
    page.getByText(en["workbench.transport.configurationUnavailable"]),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", {
      name: en["workbench.tools.baudRate"],
      exact: true,
    }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Bridge the fixture's open and TX requests to a real SDK connection, not a signed Host install.
  const registered: { open?: TransportOpenHandler } = {};
  const dispose = await registerPipe({
    transports: {
      register(id: string, handler: TransportOpenHandler) {
        expect(id).toBe(pipe.systemName);
        registered.open = handler;
      },
    },
  } as Parameters<typeof registerPipe>[0]);
  let peer: Socket | undefined;
  const server = createServer((socket) => {
    peer = socket;
    socket.pipe(socket);
  });
  try {
    server.listen(windows ? "\\\\.\\pipe\\" + endpoint : endpoint);
    await once(server, "listening");
    if (!registered.open) throw new Error("Pipe transport not registered");
    const signal = AbortSignal.timeout(15000);
    const ready = once(server, "connection", { signal });
    const connection = await registered.open({ params, signal });
    await ready;
    if (!peer || !("read" in connection))
      throw new Error("Expected pipe stream");
    const sender = page.getByRole("region", { name: "Send", exact: true });
    await sender.getByRole("radio", { name: "HEX", exact: true }).click();
    await sender.locator("textarea.workbench-draft").fill("00 FF 0D 0A");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    const sent = () => page.evaluate(() => window.workbenchFixture.sentBytes);
    await expect.poll(sent).toEqual(["AP8NCg=="]);
    const [payload] = await sent();
    if (!payload) throw new Error("Missing HEX payload");
    const bytes = Buffer.from(payload, "base64");
    expect(await connection.write({ bytes, signal, waitMs: 2000 })).toBe(
      bytes.length,
    );
    const echo: number[] = [];
    while (echo.length < bytes.length) {
      const chunk = await connection.read({
        maxBytes: 2,
        signal,
        waitMs: 2000,
      });
      if (!chunk?.length) throw new Error("Missing pipe echo");
      echo.push(...chunk);
    }
    expect(echo).toEqual([...bytes]);
    const rx = workbenchStreamItems().find(
      (item) => item.kind === "source" && item.event.kind === "rx",
    );
    if (rx?.kind !== "source" || rx.event.kind !== "rx")
      throw new Error("Missing RX fixture");
    rx.event.payload.bytesBase64 = Buffer.from(echo).toString("base64");
    await page.evaluate(
      (item: unknown) => window.workbenchFixture.emitRaw([item]),
      rx as unknown,
    );
    const receiver = page.getByRole("region", { name: "Receive", exact: true });
    await receiver.getByRole("radio", { name: "HEX", exact: true }).click();
    await expect(
      receiver.locator("[data-direction=rx] [data-hex-source]"),
    ).toHaveText("00 FF 0D 0A");
    await page.evaluate(() => {
      window.workbenchFixture.holdOpenSessionClose = true;
    });
    const close = page.getByRole("button", {
      name: "Close session",
      exact: true,
    });
    await close.click();
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.finishSessionClose),
      )
      .toBe(true);
    const closed = once(peer, "close", { signal });
    await connection.close();
    await closed;
    await page.evaluate(() => window.workbenchFixture.finishSessionClose?.());
    await expect(
      page.getByRole("button", { name: "Open Local pipe", exact: true }),
    ).toBeVisible();
    await expect.poll(sent).toEqual(["AP8NCg=="]);
  } finally {
    peer?.destroy();
    await dispose();
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("the bundled TCP server validates fields and opens through the normal device action", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  await seedWorkbenchFixture(page, {
    device: builtinTcp,
    openedCapabilities: builtinTcp.capabilities,
  });
  await page.goto("./#/");
  const settings = page.getByRole("button", {
    name: en["workbench.tools.parameters"],
    exact: true,
  });
  await expect(settings).toHaveAttribute(
    "aria-description",
    en["tcpConnection.title"] + " · " + en["workbench.transport.pending"],
  );
  await settings.click();
  const parameters = page.getByRole("dialog", {
    name: en["workbench.tools.parameters"],
  });
  await expect(
    parameters.getByRole("combobox", {
      name: en["workbench.tools.baudRate"],
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    parameters.getByRole("combobox", {
      name: en["workbench.tools.writeWaitMode"],
    }),
  ).toBeEnabled();
  await parameters.screenshot({
    path: info.outputPath("tcp-parameters-before.png"),
  });
  await page.keyboard.press("Escape");
  await expect(parameters).toBeHidden();
  await page
    .getByRole("button", {
      name: `${en["workbench.open"]} ${en["tcpConnection.title"]}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", { name: en["tcpConnection.title"] });
  const role = dialog.getByRole("combobox", { name: en["tcpConnection.role"] });
  const port = dialog.getByRole("textbox", { name: en["tcpConnection.port"] });
  const remote = dialog.getByRole("textbox", {
    name: en["tcpConnection.remoteAddress"],
  });
  await expect(role).toBeFocused();
  await expect(remote).toHaveValue("127.0.0.1");
  await dialog
    .getByRole("button", { name: en["tcpConnection.connect"], exact: true })
    .click();
  await expect(port).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["tcpConnection.invalidPort"],
  );

  await remote.fill("localhost");
  await port.fill("43210");
  await role.press("Enter");
  await page
    .getByRole("option", { name: en["tcpConnection.server"], exact: true })
    .click();
  await expect(role).toHaveText(en["tcpConnection.server"]);
  await expect(role).toBeFocused();
  const local = dialog.getByRole("textbox", {
    name: en["tcpConnection.bindAddress"],
  });
  const listen = dialog.getByRole("button", {
    name: en["tcpConnection.listen"],
    exact: true,
  });
  await expect(local).toHaveValue("localhost");
  await expect(port).toHaveValue("43210");
  await listen.click();
  await expect(local).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["tcpConnection.invalidBindAddress"],
  );
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  expect(await requests()).toEqual([]);

  await local.fill("::1");
  await port.fill("43211");
  await role.press("Enter");
  await page
    .getByRole("option", { name: en["tcpConnection.client"], exact: true })
    .press("Enter");
  await expect(remote).toHaveValue("localhost");
  await expect(port).toHaveValue("43210");
  await role.press("Enter");
  await page
    .getByRole("option", { name: en["tcpConnection.server"], exact: true })
    .press("Enter");
  await expect(local).toHaveValue("::1");
  await expect(port).toHaveValue("43211");
  await port.fill("43210");
  expect(await requests()).toEqual([]);
  const [roleBox, addressBox, portBox, buttonBox] = await Promise.all(
    [role, local, port, listen].map((control) => control.boundingBox()),
  );
  expect(addressBox!.y).toBe(portBox!.y);
  expect(addressBox!.x).toBe(roleBox!.x);
  expect(
    new Set([
      roleBox!.height,
      addressBox!.height,
      portBox!.height,
      buttonBox!.height,
    ]).size,
  ).toBe(1);
  await expect(listen).toHaveAccessibleDescription("[::1]:43210");
  await expect(dialog.getByText("[::1]:43210", { exact: true })).toBeInViewport(
    { ratio: 1 },
  );
  await dialog.screenshot({ path: info.outputPath("tcp-server-wide.png") });
  await auditAccessibility(page, info, "tcp-listener");
  await listen.click();
  await expect(dialog).toBeHidden();
  await expect(settings).toHaveAttribute(
    "aria-description",
    en["tcpConnection.title"] + " · " + en["workbench.transport.stream"],
  );
  await settings.click();
  await expect(
    parameters.getByText(en["workbench.transport.configurationUnavailable"]),
  ).toBeVisible();
  await expect(
    parameters.getByRole("combobox", {
      name: en["workbench.tools.baudRate"],
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    parameters.getByRole("combobox", {
      name: en["workbench.tools.writeWaitMode"],
    }),
  ).toBeEnabled();
  await parameters.screenshot({
    path: info.outputPath("tcp-parameters-open.png"),
  });
  await page.keyboard.press("Escape");
  await expect(parameters).toBeHidden();
  expect(await requests()).toEqual([
    {
      deviceId: builtinTcp.deviceId,
      params: expect.objectContaining({
        transportParams: { role: "server", host: "::1", port: 43210 },
      }),
    },
  ]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.windowWorkNames))
    .not.toContain(en["tcpConnection.title"]);
});

test("TCP client checks pasted address and port before any request", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 300 });
  await seedWorkbenchFixture(page, { device: builtinTcp });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open TCP connection", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "TCP connection",
    exact: true,
  });
  const address = dialog.getByRole("textbox", {
    name: "Remote address",
    exact: true,
  });
  const port = dialog.getByRole("textbox", { name: "Port", exact: true });
  const role = dialog.getByRole("combobox", { name: "Role" });
  await role.focus();
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.press("ArrowDown");
    const server = page.getByRole("option", {
      name: en["tcpConnection.server"],
    });
    await expect(server).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(server).toBeFocused();
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.keyboard.press("Escape");
  await expect(role).toHaveText(en["tcpConnection.client"]);
  await address.fill("debug.example");
  await pasteLines(port, "80\n00");
  await port.press("Enter");
  await expect(port).toBeFocused();
  await expect(port).toHaveAttribute("aria-invalid", "true");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await address.fill("debug.example:7000");
  await pasteLines(port, "80\n00");
  await expect(port).toHaveValue("80 00");
  await port.fill("8000");
  await port.press("Enter");
  await page.screenshot({ path: info.outputPath("tcp-client-conflict.png") });
  await expect(address).toBeFocused();
  await expect(address).toHaveAccessibleDescription(
    en["tcpConnection.invalidRemoteAddress"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  const connect = dialog.getByRole("button", { name: "Connect", exact: true });
  await expect(connect).toBeInViewport({ ratio: 1 });
  const longHost = Array(4).fill("m".repeat(59)).join(".") + ".example";
  await address.fill(longHost);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(connect).toHaveAccessibleDescription(longHost + ":8000");
  await expect(connect).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("tcp-long-host.png") });
  await auditAccessibility(page, info, "tcp-long-host");
  const preview = dialog.locator("code");
  await expect(preview).toHaveAttribute("tabindex", "0");
  await port.focus();
  await page.keyboard.press("Tab");
  await expect(preview).toBeFocused();
  await page.keyboard.press("End");
  await expect
    .poll(() => preview.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  await editWhilePressed(connect, address, "2001:db8::1");
  await expect(connect).toHaveAccessibleDescription("[2001:db8::1]:8000");
  await expect(preview).not.toHaveAttribute("tabindex", "0");
  await port.press("Enter");
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinTcp.deviceId,
      params: expect.objectContaining({
        transportParams: { role: "client", host: "2001:db8::1", port: 8000 },
      }),
    },
  ]);
});

for (const language of ["zh", "en"] as const) {
  test(`right-docked device picker keeps the port and TCP target separate (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: 440, height: 425 });
    const serial = {
      ...device,
      systemName: "COM42",
      driver: "fixture-serial",
      fingerprint: { transport: "serial", evidence: "unreliable" },
    } as const;
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      device: serial,
      watchDeviceDirectory: true,
      secondDevice: { ...builtinTcp, deviceId: "builtin-tcp" },
      recentConnections: { revision: "1", entries: [] },
    });
    await page.goto("./#/");
    const nav = page.locator("#app-sidebar");
    await nav
      .getByRole("button", { name: t["workbench.dockRight"] })
      .press("Space");
    await expect(nav).toHaveAttribute("data-dock", "right");
    const picker = page.locator(".workbench-device-select");
    const list = page.getByRole("listbox");
    const tcp = t["tcpConnection.title"];
    const option = list.getByRole("option", { name: tcp, exact: true });
    const shot = (name: string) =>
      page.screenshot({
        path: info.outputPath(name + "-" + language + ".png"),
        animations: "disabled",
      });
    await expect(picker).toHaveText("COM42");
    const anchor = (await picker.boundingBox())!;
    await picker.press("Enter");
    await expect(
      list.getByRole("option", { name: "COM42", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(option).toBeFocused();
    await expect(option).toBeInViewport({ ratio: 1 });
    await shot("ports");
    const popup = (await list.boundingBox())!;
    expect(popup.width).toBeCloseTo(anchor.width, 0);
    expect(popup.x).toBeCloseTo(anchor.x, 0);
    const another = {
      ...serial,
      deviceId: "adapter-19",
      systemName: "operator-station-rear-connector-19",
    };
    await page.evaluate(
      (entries) => window.workbenchFixture.publishDeviceDirectory(entries),
      [serial, { ...builtinTcp, deviceId: "builtin-tcp" }, another],
    );
    await expect(
      list.getByRole("option", { name: another.systemName }),
    ).toBeVisible();
    await expect(option).toBeFocused();
    expect((await list.boundingBox())!.width).toBeCloseTo(popup.width, 0);
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveText("COM42");
    await picker.press("Enter");
    await page.keyboard.press("ArrowDown");
    await expect(option).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker).toHaveText(tcp);
    await expect(picker).toBeFocused();
    const open = page.getByRole("button", {
      name: t["workbench.open"] + " " + tcp,
      exact: true,
    });
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.press("Enter");
    const dialog = page.getByRole("dialog", { name: tcp, exact: true });
    await expect(dialog).toBeVisible();
    await shot("tcp");
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(picker).toHaveText(tcp);
    await shot("selected");
    if (language === "en") {
      const gap = await picker.locator("bdi").evaluate((node) => {
        const before = node.parentElement!.previousElementSibling!;
        return (
          node.getBoundingClientRect().left -
          before.getBoundingClientRect().right
        );
      });
      expect(gap).toBeGreaterThan(0);
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("TCP role list follows the field without horizontal animation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 740 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await seedWorkbenchFixture(page, {
    device: builtinTcp,
    language: "zh",
    theme: "dark",
    motion: "full",
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${zhCN["workbench.open"]} ${zhCN["tcpConnection.title"]}`,
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["tcpConnection.title"],
  });
  const role = dialog.getByRole("combobox", {
    name: zhCN["tcpConnection.role"],
  });
  await expect(role).toBeVisible();
  await dialog.evaluate(async (el) => {
    await Promise.all(
      el.getAnimations().map((animation) => animation.finished),
    );
  });
  const fieldId = await role.getAttribute("id");
  if (!fieldId) throw new Error("Missing TCP role field");
  const list = page.getByRole("listbox");
  const checkAlignment = async () => {
    await expect(list).toBeVisible();
    const frames = await list.evaluate(async (element, id) => {
      const field = document.getElementById(id)!;
      const samples = [];
      for (let i = 0; i <= 10; i++) {
        if (i) await new Promise(requestAnimationFrame);
        const control = field.getBoundingClientRect();
        const menu = element.getBoundingClientRect();
        samples.push({
          left: menu.left - control.left,
          right: menu.right - control.right,
          difference: menu.width - control.width,
          width: menu.width,
        });
      }
      return samples;
    }, fieldId);
    for (const frame of frames) {
      expect(Math.abs(frame.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.right)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.difference)).toBeLessThan(0.5);
    }
    const widths = frames.map((frame) => frame.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(0.5);
  };
  await role.press("ArrowDown");
  await checkAlignment();
  await page.screenshot({ path: info.outputPath("tcp-role.png") });
  await page.keyboard.press("Escape");
  await expect(role).toBeFocused();
  await page.setViewportSize({ width: 390, height: 530 });
  const transitions = await dialog.evaluate(async (el) => {
    await new Promise(requestAnimationFrame);
    return el
      .getAnimations()
      .filter((a) => a instanceof CSSTransition)
      .map((a) => a.transitionProperty);
  });
  expect(
    transitions.filter((property) => /width|height/.test(property)),
  ).toEqual([]);
  await role.click();
  await checkAlignment();
  await page.screenshot({ path: info.outputPath("tcp-role-narrow.png") });
  await page.keyboard.press("Escape");
  await expect(role).toBeFocused();
  await role.press("ArrowDown");
  await expect(list).toBeVisible();
  await page.setViewportSize({ width: 1120, height: 740 });
  await expect(list).toBeHidden();
  await expect(role).toBeFocused();
  await role.press("ArrowDown");
  await checkAlignment();
  await page.keyboard.press("Escape");
  await expect(role).toBeFocused();
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the narrow Chinese TCP client keeps an editable draft after a Host failure", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 560 });
  await seedWorkbenchFixture(page, {
    device: builtinTcp,
    language: "zh",
    theme: "dark",
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  const open = page.getByRole("button", {
    name: `${zhCN["workbench.open"]} ${zhCN["tcpConnection.title"]}`,
    exact: true,
  });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "TCP 连接", exact: true });
  const remote = dialog.getByRole("textbox", { name: "远端地址", exact: true });
  const port = dialog.getByRole("textbox", { name: "端口", exact: true });
  await remote.fill("debug.example");
  await port.fill("65535");
  const [addressBox, portBox] = await Promise.all([
    remote.boundingBox(),
    port.boundingBox(),
  ]);
  expect(portBox!.x).toBe(addressBox!.x);
  expect(portBox!.y).toBeGreaterThanOrEqual(addressBox!.y + addressBox!.height);
  await port.press("Enter");
  const inlineError = dialog.getByRole("alert");
  await expect(inlineError).toBeVisible();
  const message = await inlineError.innerText();
  await expect(page.getByText(message, { exact: true })).toHaveCount(1);
  const connect = dialog.getByRole("button", { name: "连接", exact: true });
  await expect(connect).toBeEnabled();
  await expect
    .poll(() =>
      connect.evaluate((button) => {
        const bounds = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          bounds.x + bounds.width / 2,
          bounds.y + bounds.height / 2,
        );
        return hit !== null && button.contains(hit);
      }),
    )
    .toBe(true);
  await expect(remote).toHaveValue("debug.example");
  await expect(port).toHaveValue("65535");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinTcp.deviceId,
      params: expect.objectContaining({
        transportParams: { role: "client", host: "debug.example", port: 65535 },
      }),
    },
  ]);
  await dialog.screenshot({ path: info.outputPath("tcp-client-narrow.png") });
  await remote.fill("other.example");
  await expect(inlineError).toHaveCount(0);
  await expect(connect).toHaveAccessibleDescription("other.example:65535");
  await page.setViewportSize({ width: 360, height: 260 });
  await port.focus();
  await page.screenshot({ path: info.outputPath("tcp-client-short.png") });
  await expect(connect).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "放弃并继续", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

const builtinUdp = {
  ...device,
  systemName: "swb.builtin.udp.transport",
  driver: "swb.builtin.udp",
  capabilities: networkCapabilities,
} satisfies DeviceDescriptor;

test("UDP mode needs an independent key before switching to broadcast", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { device: builtinUdp });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open UDP datagrams", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "UDP datagrams" });
  const mode = dialog.getByRole("combobox", { name: "Mode", exact: true });
  await mode.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(
      page.getByRole("option", { name: "Unicast", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("ArrowDown");
    const broadcast = page.getByRole("option", {
      name: "Broadcast",
      exact: true,
    });
    await expect(broadcast).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(broadcast).toBeFocused();
    await broadcast.dispatchEvent("keydown", {
      key: " ",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    await expect(broadcast).toBeFocused();
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.keyboard.press("Escape");
  await expect(mode).toHaveText("Unicast");
  await expect(
    dialog.getByRole("textbox", { name: "Destination address" }),
  ).toBeVisible();
  await mode.press("Enter");
  await page
    .getByRole("option", { name: "Unicast", exact: true })
    .press("ArrowDown");
  await expect(
    page.getByRole("option", { name: "Broadcast", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(mode).toHaveText("Broadcast");
  await expect(mode).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
});

test("short UDP form keeps the directed broadcast target visible and validates the interface", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 300 });
  await seedWorkbenchFixture(page, {
    device: builtinUdp,
    localHostPlatform: "linux",
    openedCapabilities: { ...builtinUdp.capabilities, semantics: "message" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open UDP datagrams", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "UDP datagrams" });
  const mode = dialog.getByRole("combobox", { name: "Mode", exact: true });
  await mode.click();
  await page.getByRole("option", { name: "Broadcast", exact: true }).click();
  const host = dialog.getByRole("textbox", { name: "Broadcast address" });
  const port = dialog.getByRole("textbox", { name: "Destination port" });
  const local = dialog.getByRole("textbox", {
    name: en["tcpConnection.bindAddress"],
    exact: true,
  });
  const open = dialog.getByRole("button", {
    name: "Open session",
    exact: true,
  });
  await host.fill("192.0.2.255");
  await pasteLines(port, "42\n000");
  await expect(port).toHaveValue("42 000");
  await port.fill("42000");
  await port.press("Enter");
  await expect(local).toBeFocused();
  await expect(local).toHaveAttribute("aria-invalid", "true");
  await expect(local).toHaveAccessibleDescription(
    en["udpConnection.directedInterface"],
  );
  await expect(local).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath("udp-directed-error.png") });
  await local.fill("192.0.2.20");
  await editWhilePressed(open, local, "192.0.2.21");
  await host.focus();
  const target = "Local 192.0.2.21:auto → Destination 192.0.2.255:42000";
  await expect(open).toHaveAccessibleDescription(target);
  await page.screenshot({ path: info.outputPath("udp-directed-short.png") });
  await expect(open).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText(target, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  const cancel = dialog.getByRole("button", {
    name: en["common.cancel"],
    exact: true,
  });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  expect((await cancel.boundingBox())!.y).toBe((await open.boundingBox())!.y);
  await auditAccessibility(page, info, "udp-directed-short");
  await open.click();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinUdp.deviceId,
      params: expect.objectContaining({
        transportParams: {
          family: "ipv4",
          mode: "broadcast",
          host: "192.0.2.255",
          port: 42000,
          localAddress: "192.0.2.21",
        },
      }),
    },
  ]);
});

test("the wide UDP form submits the IPv6 multicast interface and preserves mode drafts", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, {
    device: builtinUdp,
    localHostPlatform: "linux",
    openedCapabilities: { ...builtinUdp.capabilities, semantics: "message" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open UDP datagrams", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "UDP datagrams",
    exact: true,
  });
  const family = dialog.getByRole("combobox", { name: "Address family" });
  const mode = dialog.getByRole("combobox", { name: "Mode", exact: true });
  const open = dialog.getByRole("button", {
    name: "Open session",
    exact: true,
  });
  await expect(family).toBeFocused();
  await mode.click();
  await expect(
    page.getByRole("option", { name: "Broadcast", exact: true }),
  ).toBeVisible();
  await page.getByRole("option", { name: "Multicast", exact: true }).click();
  await dialog
    .getByRole("textbox", { name: "Multicast group address" })
    .fill("239.255.15.42");
  await family.click();
  await page.getByRole("option", { name: "IPv6", exact: true }).click();
  await mode.click();
  await expect(
    page.getByRole("option", { name: "Broadcast", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("option", { name: "Unicast", exact: true }).click();
  await mode.click();
  await page.getByRole("option", { name: "Multicast", exact: true }).click();
  const group = dialog.getByRole("textbox", {
    name: "Multicast group address",
  });
  const port = dialog.getByRole("textbox", { name: "Destination port" });
  const iface = dialog.getByRole("textbox", { name: "Multicast interface" });
  await expect(
    dialog.getByRole("textbox", { name: "Local address", exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("textbox", { name: "Local port", exact: true }),
  ).toHaveAccessibleDescription("Defaults to the destination port.");
  await expect(
    dialog.getByText(/Privacy & Security → Local Network/),
  ).toHaveCount(0);
  await expect(group).toHaveValue("");
  await group.fill("ff02::114");
  await port.fill("42000");
  await open.click();
  await expect(iface).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["udpConnection.interfaceIndex"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await iface.fill("1");
  const preview =
    "Local [::]:42000 → Destination [ff02::114]:42000 · Multicast interface 1";
  await expect(open).toHaveAccessibleDescription(preview);
  const localPort = dialog.getByRole("textbox", {
    name: "Local port",
    exact: true,
  });
  await localPort.fill("41000");
  await expect(open).toHaveAccessibleDescription(
    preview.replace("[::]:42000", "[::]:41000"),
  );
  await localPort.clear();
  for (const address of ["ff::1", "ff1::1"]) {
    await group.fill(address);
    await expect(dialog.getByText(preview)).toHaveCount(0);
    await open.click();
    await expect(group).toBeFocused();
    await expect(dialog.getByRole("alert")).toHaveText(
      en["udpConnection.invalidHost"],
    );
  }
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await group.fill("ff02::114");
  await family.click();
  await page.getByRole("option", { name: "IPv4", exact: true }).click();
  await expect(group).toHaveValue("239.255.15.42");
  await family.click();
  await page.getByRole("option", { name: "IPv6", exact: true }).click();
  await expect(group).toHaveValue("ff02::114");
  await expect(port).toHaveValue("42000");
  await expect(iface).toHaveValue("1");
  await expect(open).toHaveAccessibleDescription(preview);
  const [familyBox, groupBox, portBox, openBox] = await Promise.all(
    [family, group, port, open].map((control) => control.boundingBox()),
  );
  expect(groupBox!.y).toBe(portBox!.y);
  expect(groupBox!.x).toBe(familyBox!.x);
  expect(
    new Set([
      familyBox!.height,
      groupBox!.height,
      portBox!.height,
      openBox!.height,
    ]).size,
  ).toBe(1);
  await dialog.screenshot({ path: info.outputPath("udp-multicast-wide.png") });
  await open.click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", {
      name: en["workbench.tools.parameters"],
      exact: true,
    }),
  ).toHaveAttribute(
    "aria-description",
    en["udpConnection.title"] + " · " + en["workbench.transport.message"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinUdp.deviceId,
      params: expect.objectContaining({
        transportParams: {
          family: "ipv6",
          mode: "multicast",
          host: "ff02::114",
          port: 42000,
          multicastInterface: "1",
        },
      }),
    },
  ]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.windowWorkNames))
    .not.toContain(en["udpConnection.title"]);
});

test("UDP on a local Mac retains the endpoint until an explicit retry", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 960, height: 680 });
  await seedWorkbenchFixture(page, {
    device: builtinUdp,
    localHostPlatform: "darwin",
    openedCapabilities: { ...builtinUdp.capabilities, semantics: "message" },
    language: "en",
    connectFailure: {
      code: "PERMISSION_DENIED",
      message: "Fixture access denied",
      retryable: false,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open UDP datagrams", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "UDP datagrams",
    exact: true,
  });
  const hint = dialog.getByText(/Privacy & Security → Local Network/);
  await expect(hint).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: en["udpConnection.open"] }),
  ).toHaveAccessibleDescription(en["udpConnection.macNetwork"]);
  const host = dialog.getByRole("textbox", { name: "Destination address" });
  const port = dialog.getByRole("textbox", { name: "Destination port" });
  await host.fill("192.0.2.14");
  await port.fill("42000");
  await expect(
    dialog.getByText("Local 0.0.0.0:auto → Destination 192.0.2.14:42000"),
  ).toBeVisible();
  await port.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(host).toHaveValue("192.0.2.14");
  await expect(port).toHaveValue("42000");
  await expect(hint).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("udp-mac-permission.png") });
  await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
  const requests = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests);
  const initial = await requests();
  expect(initial).toHaveLength(1);
  await port.press("Enter");
  await expect(dialog).toBeHidden();
  expect(await requests()).toEqual([...initial, ...initial]);
});

test("the narrow Chinese UDP form retains a failed broadcast draft and returns focus", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  await seedWorkbenchFixture(page, {
    device: builtinUdp,
    localHostPlatform: "darwin",
    language: "zh",
    theme: "dark",
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  const connection = page.getByRole("button", {
    name: "打开 UDP 数据报",
    exact: true,
  });
  await connection.click();
  const dialog = page.getByRole("dialog", { name: "UDP 数据报", exact: true });
  await dialog.getByRole("combobox", { name: "模式", exact: true }).click();
  await page.getByRole("option", { name: "广播", exact: true }).click();
  const host = dialog.getByRole("textbox", { name: "广播地址", exact: true });
  const port = dialog.getByRole("textbox", { name: "目标端口", exact: true });
  await expect(dialog.getByText(/隐私与安全性 → 本地网络/)).toBeVisible();
  await host.fill("255.255.255.255");
  await port.fill("42000");
  const [hostBox, portBox] = await Promise.all([
    host.boundingBox(),
    port.boundingBox(),
  ]);
  expect(portBox!.x).toBe(hostBox!.x);
  expect(portBox!.y).toBeGreaterThanOrEqual(hostBox!.y + hostBox!.height);
  await dialog.getByRole("button", { name: "打开会话", exact: true }).click();
  const feedback = dialog.getByRole("alert");
  await expect(feedback).toBeVisible();
  await expect(
    page.getByText(await feedback.innerText(), { exact: true }),
  ).toHaveCount(1);
  await expect(host).toHaveValue("255.255.255.255");
  await expect(port).toHaveValue("42000");
  const retry = dialog.getByRole("button", { name: "打开会话", exact: true });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(feedback).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByRole("button", { name: zhCN["common.cancel"], exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(retry).toHaveAccessibleDescription(
    "本机 0.0.0.0:自动 → 目标 255.255.255.255:42000 " +
      zhCN["udpConnection.macNetwork"],
  );
  await dialog.screenshot({
    path: info.outputPath("udp-broadcast-narrow.png"),
  });
  await port.fill("42001");
  await expect(feedback).toHaveCount(0);
  await port.fill("42000");
  await expect(feedback).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  await port.press("Escape");
  await page.getByRole("button", { name: "放弃并继续", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(connection).toBeFocused();
});

const builtinWebsocket = {
  ...device,
  systemName: "swb.builtin.websocket.transport",
  driver: "swb.builtin.websocket",
} satisfies DeviceDescriptor;

test("Chromium exchanges messages over the independent device WebSocket listener", async ({
  page,
}) => {
  const reserved = createServer();
  reserved.listen(0, "127.0.0.1");
  await once(reserved, "listening");
  const address = reserved.address();
  if (!address || typeof address === "string")
    throw new Error("No loopback address");
  await new Promise<void>((resolve) => reserved.close(() => resolve()));

  const registered: { open?: TransportOpenHandler } = {};
  const dispose = await registerDeviceWebsocket({
    transports: {
      register(_id: string, handler: TransportOpenHandler) {
        registered.open = handler;
      },
    },
  } as Parameters<typeof registerDeviceWebsocket>[0]);
  const peerPage = createHttpServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end("<!doctype html><title>Device WebSocket peer</title>");
  });
  try {
    // Chromium needs the real loopback response address for its network checks.
    peerPage.listen(0, "127.0.0.1");
    await once(peerPage, "listening");
    const peerAddress = peerPage.address();
    if (!peerAddress || typeof peerAddress === "string")
      throw new Error("No browser peer address");
    await page.goto("http://127.0.0.1:" + peerAddress.port + "/");
    const signal = AbortSignal.timeout(5_000);
    if (!registered.open)
      throw new Error("Device WebSocket was not registered");
    const connection = await registered.open({
      params: {
        role: "server",
        path: "/device",
        port: address.port,
        browserOrigin: new URL(page.url()).origin,
      },
      signal,
    });
    if (!("readMessage" in connection))
      throw new Error("Expected a message connection");
    const browser = page
      .evaluate(
        (url) =>
          new Promise<number[]>((resolve, reject) => {
            const socket = new WebSocket(url);
            socket.binaryType = "arraybuffer";
            socket.onopen = () => socket.send("Chromium");
            socket.onerror = () => reject(new Error("Device handshake failed"));
            socket.onclose = () =>
              reject(new Error("Device closed before sending a message"));
            socket.onmessage = (event: MessageEvent<unknown>) => {
              if (!(event.data instanceof ArrayBuffer)) {
                reject(new Error("Expected binary frame"));
                return;
              }
              resolve(Array.from(new Uint8Array(event.data)));
              socket.close(1000);
            };
          }),
        "ws://127.0.0.1:" + address.port + "/device",
      )
      .then(
        (data) => ({ data }),
        (error: unknown) => ({ error }),
      );
    const options = { maxBytes: 128 * 1024, waitMs: 4_000, signal };
    expect(await connection.readMessage(options)).toEqual({
      bytes: Buffer.from("Chromium"),
      messageType: "text",
    });
    expect(
      await connection.write({
        bytes: Uint8Array.of(0, 255, 13),
        waitMs: 2_000,
        signal,
      }),
    ).toBe(3);
    expect(await browser).toEqual({ data: [0, 255, 13] });
    expect(await connection.readMessage(options)).toBeNull();
  } finally {
    try {
      await dispose();
    } finally {
      await new Promise<void>((resolve) => peerPage.close(() => resolve()));
    }
  }
});

test("short WebSocket client reviews the normalized endpoint without echoing query parameters", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 280 });
  await seedWorkbenchFixture(page, { device: builtinWebsocket });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open WebSocket device", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "WebSocket device" });
  const url = dialog.getByRole("textbox", { name: "Endpoint URL" });
  const connect = dialog.getByRole("button", { name: "Connect", exact: true });
  await url.fill("wss://user@device.example/data");
  await url.press("Enter");
  await expect(url).toHaveAttribute("aria-invalid", "true");
  await expect(url).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await url.fill("wss://DEVICE.example:443/test/../events?channel=first");
  await editWhilePressed(
    connect,
    url,
    "wss://DEVICE.example:443/test/../events?channel=sample",
  );
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("websocket-short-target.png"),
  });
  await expect(connect).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByText("wss://device.example/events?… · Binary", { exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(connect).toHaveAccessibleDescription(
    "wss://device.example/events?… · Binary",
  );
  await expect(dialog.getByText(/channel=sample/)).toHaveCount(0);
  await auditAccessibility(page, info, "ws-confirm");
  await connect.click();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinWebsocket.deviceId,
      params: expect.objectContaining({
        transportParams: {
          role: "client",
          sendType: "binary",
          url: "wss://device.example/events?channel=sample",
        },
      }),
    },
  ]);
});

test("the wide WebSocket listener sends only its validated role parameters", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, { device: builtinWebsocket });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open WebSocket device", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "WebSocket device",
    exact: true,
  });
  const role = dialog.getByRole("combobox", { name: "Role", exact: true });
  const type = dialog.getByRole("combobox", { name: "Send type" });
  const url = dialog.getByRole("textbox", { name: "Endpoint URL" });
  await expect(role).toBeFocused();
  await url.fill("https://device.example/");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(url).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["websocketConnection.invalidUrl"],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);

  await url.fill("wss://device.example/data");
  const fingerprint = dialog.getByRole("textbox", {
    name: "Server certificate SHA-256",
  });
  await fingerprint.fill("A1".repeat(32));
  const [urlBox, fingerprintBox] = await Promise.all([
    url.boundingBox(),
    fingerprint.boundingBox(),
  ]);
  expect(fingerprintBox!.x).toBe(urlBox!.x);
  expect(fingerprintBox!.width).toBe(urlBox!.width);
  await dialog.screenshot({
    path: info.outputPath("websocket-client-wide.png"),
  });
  await role.click();
  await page.getByRole("option", { name: "Listen for a peer" }).click();
  await expect(fingerprint).toBeHidden();
  const port = dialog.getByRole("textbox", { name: "Port", exact: true });
  const local = dialog.getByRole("textbox", {
    name: "Local address",
    exact: true,
  });
  const origin = dialog.getByRole("textbox", { name: "Browser origin" });
  const listen = dialog.getByRole("button", {
    name: "Start listening",
    exact: true,
  });
  await expect(local).toHaveValue("127.0.0.1");
  await pasteLines(port, "43\n100");
  await expect(port).toHaveValue("43 100");
  await port.fill("43100");
  await origin.fill("http://localhost:5173/page");
  await listen.click();
  await expect(origin).toBeFocused();
  await expect(dialog.getByRole("alert")).toHaveText(
    en["websocketConnection.invalidOrigin"],
  );
  await origin.fill("http://localhost:5173/");
  await type.click();
  await page.getByRole("option", { name: "UTF-8 text" }).click();
  await role.click();
  await page.getByRole("option", { name: "Connect to device" }).click();
  await expect(url).toHaveValue("wss://device.example/data");
  await expect(type).toHaveText("Binary");
  await expect(fingerprint).toHaveValue("A1".repeat(32));
  await role.click();
  await page.getByRole("option", { name: "Listen for a peer" }).click();
  await expect(port).toHaveValue("43100");
  await expect(type).toHaveText("UTF-8 text");
  await expect(listen).toHaveAccessibleDescription(
    "ws://127.0.0.1:43100/device · UTF-8 text",
  );
  const [roleBox, localBox, portBox, buttonBox] = await Promise.all(
    [role, local, port, listen].map((control) => control.boundingBox()),
  );
  expect(portBox!.y).toBeGreaterThanOrEqual(localBox!.y + localBox!.height);
  expect(portBox!.x).toBe(roleBox!.x);
  expect(localBox!.x).toBe(roleBox!.x);
  expect(portBox!.width).toBe(roleBox!.width);
  expect(localBox!.width).toBe(roleBox!.width);
  expect(
    new Set([
      roleBox!.height,
      localBox!.height,
      portBox!.height,
      buttonBox!.height,
    ]).size,
  ).toBe(1);
  await dialog.screenshot({
    path: info.outputPath("websocket-listener-wide.png"),
  });
  await listen.click();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinWebsocket.deviceId,
      params: expect.objectContaining({
        transportParams: {
          role: "server",
          sendType: "text",
          bindAddress: "127.0.0.1",
          port: 43100,
          path: "/device",
          browserOrigin: "http://localhost:5173",
        },
      }),
    },
  ]);
});

test("the narrow Chinese WSS client rejects an insecure URL and retains its fingerprint draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const caCertificateRef = {
    hostId: "workbench-gui-host",
    kind: "file",
    id: "ca",
    revision: "2",
  };
  await seedWorkbenchFixture(page, {
    device: builtinWebsocket,
    language: "zh",
    theme: "dark",
    certificateSource: {
      reference: caCertificateRef,
      name: "device-ca.pem",
      length: "600",
      mime: "application/x-pem-file",
    },
    connectFailure: {
      code: "DEVICE_BUSY",
      message: "Fixture device is busy",
      retryable: true,
    },
  });
  await page.goto("./#/");
  const connection = page.getByRole("button", {
    name: "打开 WebSocket 设备",
    exact: true,
  });
  await connection.click();
  const dialog = page.getByRole("dialog", {
    name: "WebSocket 设备",
    exact: true,
  });
  const role = dialog.getByRole("combobox", { name: "角色", exact: true });
  const type = dialog.getByRole("combobox", { name: "发送类型", exact: true });
  const url = dialog.getByRole("textbox", { name: "端点 URL", exact: true });
  const secure = "wss://[::1]:43100/device";
  await url.fill(secure);
  const fingerprint = dialog.getByRole("textbox", {
    name: "服务器证书 SHA-256 指纹",
  });
  const connect = dialog.getByRole("button", { name: "连接", exact: true });
  await fingerprint.fill("A1");
  await connect.click();
  await expect(fingerprint).toBeFocused();
  await expect(fingerprint).toHaveAttribute("aria-invalid", "true");
  await fingerprint.fill("");
  const chooseCa = dialog.getByRole("button", { name: "选择 CA 文件" });
  await chooseCa.click();
  await expect(
    dialog.getByRole("textbox", { name: "专用 CA 证书", exact: true }),
  ).toHaveValue("device-ca.pem");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.filePickerCalls.map(({ role }) => role),
    ),
  ).toEqual(["certificateSource"]);
  await url.fill(secure.replace("wss:", "ws:"));
  await connect.click();
  await expect(chooseCa).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText("清空 CA 文件");
  await url.fill(secure);
  const current = Array(32).fill("A1").join(":");
  const next = "b2".repeat(32);
  const fingerprints = `${current}, ${next}`;
  await fingerprint.fill(fingerprints);
  await url.fill(secure.replace("wss:", "ws:"));
  await connect.click();
  await expect(fingerprint).toBeFocused();
  await expect(dialog.getByRole("alert")).toContainText("wss://");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await url.fill(secure);
  const ca = dialog.getByRole("textbox", {
    name: "专用 CA 证书",
    exact: true,
  });
  const [roleBox, typeBox, urlBox, fingerprintBox, caBox, folder, arrow] =
    await Promise.all([
      role.boundingBox(),
      type.boundingBox(),
      url.boundingBox(),
      fingerprint.boundingBox(),
      ca.locator("..").boundingBox(),
      chooseCa.locator("svg").boundingBox(),
      role.locator("svg").boundingBox(),
    ]);
  if (!roleBox || !folder || !arrow) throw new Error("Missing WSS controls");
  for (const field of [typeBox, urlBox, fingerprintBox, caBox]) {
    expect(field).toMatchObject({
      x: roleBox.x,
      width: roleBox.width,
      height: roleBox.height,
    });
  }
  expect(
    Math.abs(folder.x + folder.width / 2 - arrow.x - arrow.width / 2),
  ).toBeLessThanOrEqual(0.5);
  expect(typeBox!.y).toBeGreaterThanOrEqual(roleBox!.y + roleBox!.height);
  await connect.click();
  const feedback = dialog.getByRole("alert");
  await expect(feedback).toBeVisible();
  await expect(
    page.getByText(await feedback.innerText(), { exact: true }),
  ).toHaveCount(1);
  await expect(url).toHaveValue(secure);
  await expect(fingerprint).toHaveValue(fingerprints);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toMatchObject([
    {
      params: {
        transportParams: {
          url: secure,
          peerCertificateSha256: ["a1".repeat(32), next],
          caCertificateRef,
        },
      },
    },
  ]);
  await url.fill("wss://[::1]:43100/metrics");
  await expect(feedback).toHaveCount(0);
  await url.fill(secure);
  await expect(feedback).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  await dialog.getByRole("button", { name: "清除 CA 文件" }).press("Tab");
  await expect(
    dialog.getByRole("button", { name: zhCN["common.cancel"], exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(connect).toBeFocused();
  await expect(connect).toHaveAccessibleDescription(
    secure + " · " + zhCN["websocketConnection.binary"],
  );
  await expect(connect).toBeInViewport({ ratio: 0.95 });
  await connect.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.connectRequests.length),
    )
    .toBe(2);
  await dialog.screenshot({
    path: info.outputPath("websocket-client-narrow.png"),
  });
  await url.press("Escape");
  await page.getByRole("button", { name: "放弃并继续", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(connection).toBeFocused();
});

const builtinRfc2217 = {
  ...device,
  systemName: "swb.builtin.rfc2217.transport",
  driver: "swb.builtin.rfc2217",
} satisfies DeviceDescriptor;

for (const { platform, userAgent, label } of [
  {
    platform: "windows",
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    label: "Windows client certificate SHA-256",
  },
  {
    platform: "macos",
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    label: "macOS Keychain client certificate SHA-256",
  },
  {
    platform: "linux",
    userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
    label: "Linux PKCS#11 client certificate SHA-256",
  },
]) {
  test(`the ${platform} WSS form binds one system certificate fingerprint to the request`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 540 });
    await page.addInitScript((ua) => {
      Object.defineProperty(navigator, "userAgent", {
        get: () => ua,
      });
    }, userAgent);
    await seedWorkbenchFixture(page, {
      device: builtinWebsocket,
      connectFailure: {
        code: "TLS_CLIENT_IDENTITY_UNAVAILABLE",
        message: "Certificate unavailable",
        retryable: false,
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open WebSocket device", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "WebSocket device",
      exact: true,
    });
    const url = dialog.getByRole("textbox", {
      name: "Endpoint URL",
      exact: true,
    });
    const identity = dialog.getByRole("textbox", {
      name: label,
    });
    const connect = dialog.getByRole("button", {
      name: "Connect",
      exact: true,
    });
    await expect(identity).toHaveCount(0);
    await url.fill("wss://gateway.example/device");
    await identity.fill("A1");
    await connect.click();
    await expect(identity).toBeFocused();
    await expect(identity).toHaveAttribute("aria-invalid", "true");
    await identity.fill(Array(32).fill("A1").join(":"));
    await url.fill("ws://gateway.example/device");
    await connect.click();
    await expect(identity).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    await url.fill("wss://gateway.example/device");
    await identity.press("Tab");
    const chooseCa = dialog.getByRole("button", { name: "Choose CA file" });
    await expect(chooseCa).toHaveAttribute("aria-label", "Choose CA file");
    await expect(chooseCa).toBeFocused();
    await chooseCa.press("Tab");
    await expect(
      dialog.getByRole("button", { name: en["common.cancel"], exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(connect).toBeFocused();
    await connect.press("Enter");
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
      .toMatchObject([
        {
          params: {
            transportParams: {
              url: "wss://gateway.example/device",
              clientCertificateSha256: "a1".repeat(32),
            },
          },
        },
      ]);
    await expect(identity).toHaveValue(Array(32).fill("A1").join(":"));
    await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 0.95 });
    await expect(connect).toBeInViewport({ ratio: 0.95 });
    await dialog.screenshot({
      path: info.outputPath(`${platform}-client-certificate-narrow.png`),
    });
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(identity).toBeVisible();
    const [urlBox, identityBox] = await Promise.all([
      url.boundingBox(),
      identity.boundingBox(),
    ]);
    expect(identityBox?.x).toBe(urlBox?.x);
    expect(identityBox?.width).toBe(urlBox?.width);
    await dialog.screenshot({
      path: info.outputPath(`${platform}-client-certificate-wide.png`),
    });
  });
}

test("the wide RFC 2217 form keeps the negotiated line settings in the session request", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, {
    device: builtinRfc2217,
    openedCapabilities: {
      semantics: "stream",
      configuration: false,
      dtr: true,
      rts: false,
      finiteBreak: false,
      queueStatus: false,
      drain: false,
      purgeRx: false,
      purgeTx: false,
    },
    openedConfiguration: {
      ...session().configuration,
      baudRate: "230400",
      dataBits: "5",
      stopBits: "onePointFive",
      flowControl: "rtsCts",
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: "Open RFC 2217 remote serial",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", { name: "RFC 2217 remote serial" });
  const address = dialog.getByRole("textbox", { name: "Remote address" });
  const port = dialog.getByRole("textbox", { name: "Port", exact: true });
  const baud = dialog.getByRole("textbox", { name: "Baud rate (bit/s)" });
  const connect = dialog.getByRole("button", { name: "Connect", exact: true });
  await expect(address).toBeFocused();
  await expect(baud).toHaveValue("115200");
  await address.fill("serial-gateway.local:2218");
  await pasteLines(port, "22\n17");
  await expect(port).toHaveValue("22 17");
  await port.fill("2217");
  await connect.click();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await expect(address).toBeFocused();
  await expect(address).toHaveAccessibleDescription(
    en["tcpConnection.invalidRemoteAddress"],
  );
  await address.fill("fe80::1%2");
  await expect(connect).toHaveAccessibleDescription(
    "[fe80::1%2]:2217 · 115200 bit/s · 8N1",
  );
  await port.clear();
  await address.fill("serial-gateway.local");
  await connect.click();
  await expect(port).toBeFocused();
  await port.fill("2217");
  await editWhilePressed(connect, baud, "230400");
  const summary = dialog.locator("summary");
  await summary.focus();
  await summary.press("Enter");
  const data = dialog.getByRole("combobox", { name: "Data bits" });
  const stop = dialog.getByRole("combobox", { name: "Stop bits" });
  const flow = dialog.getByRole("combobox", { name: "Flow control" });
  const dtr = dialog.getByRole("combobox", { name: "DTR" });
  const rts = dialog.getByRole("combobox", { name: "RTS" });
  await expect(data).toBeVisible();
  await stop.click();
  await page.getByRole("option", { name: "1.5", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Choose 5 data bits to use 1.5 stop bits.",
  );
  await summary.press("Enter");
  await connect.click();
  await expect(stop).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await data.click();
  await page.getByRole("option", { name: "5", exact: true }).click();
  await dtr.click();
  await page.getByRole("option", { name: "Set", exact: true }).click();
  await rts.click();
  await page.getByRole("option", { name: "Clear", exact: true }).click();
  await flow.click();
  await page.getByRole("option", { name: "RTS/CTS", exact: true }).click();
  await expect(rts).toBeDisabled();
  await expect(rts).toHaveAccessibleDescription(
    "RTS is managed by hardware flow control.",
  );
  const [addressBox, portBox, dataBox, stopBox, connectBox] = await Promise.all(
    [address, port, data, stop, connect].map((control) =>
      control.boundingBox(),
    ),
  );
  expect(addressBox!.y).toBe(portBox!.y);
  expect(dataBox!.y).toBe(stopBox!.y);
  expect(dataBox!.x).toBe(addressBox!.x);
  expect(
    new Set([
      addressBox!.height,
      portBox!.height,
      dataBox!.height,
      stopBox!.height,
      connectBox!.height,
    ]).size,
  ).toBe(1);
  await expect(connect).toHaveAccessibleDescription(
    "serial-gateway.local:2217 · 230400 bit/s · 5N1.5",
  );
  await dialog.screenshot({ path: info.outputPath("rfc2217-wide.png") });
  await connect.click();
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([
    {
      deviceId: builtinRfc2217.deviceId,
      params: expect.objectContaining({
        configuration: expect.objectContaining({
          baudRate: "230400",
          dataBits: "5",
          parity: "none",
          stopBits: "onePointFive",
          flowControl: "rtsCts",
        }),
        transportParams: {
          host: "serial-gateway.local",
          port: 2217,
          baudRate: 230400,
          dataBits: 5,
          parity: "none",
          stopBits: "1.5",
          flowControl: "hardware",
          dtr: true,
        },
      }),
    },
  ]);
  const controls = page.getByRole("button", {
    name: "Control lines and receipts",
    exact: true,
  });
  await controls.click();
  await page.mouse.move(0, 0);
  const controlDialog = page.getByRole("dialog", {
    name: "Control lines and receipts",
  });
  const dtrOn = controlDialog.getByRole("button", {
    name: "DTR on",
    exact: true,
  });
  const dtrOff = controlDialog.getByRole("button", {
    name: "DTR off",
    exact: true,
  });
  const rtsOn = controlDialog.getByRole("button", {
    name: "RTS on",
    exact: true,
  });
  const rtsOff = controlDialog.getByRole("button", {
    name: "RTS off",
    exact: true,
  });
  const layout = async () => {
    const [dtr, dtrReset, rts, rtsReset] = await Promise.all(
      [dtrOn, dtrOff, rtsOn, rtsOff].map((button) => button.boundingBox()),
    );
    return {
      sameRow: dtr!.y === rts!.y,
      dtrTogether: dtr!.y === dtrReset!.y,
      rtsTogether: rts!.y === rtsReset!.y,
      sameSize:
        new Set([dtr!.height, dtrReset!.height, rts!.height, rtsReset!.height])
          .size === 1,
    };
  };
  await expect(dtrOn).toBeEnabled();
  await expect(rtsOn).toBeDisabled();
  await expect(
    controlDialog
      .getByRole("group", { name: "RTS", exact: true })
      .getByText("RTS/CTS controls RTS.", { exact: true }),
  ).toBeVisible();
  await expect.poll(layout).toEqual({
    sameRow: true,
    dtrTogether: true,
    rtsTogether: true,
    sameSize: true,
  });
  await controlDialog.screenshot({
    path: info.outputPath("rfc2217-live-wide.png"),
  });
  await page.setViewportSize({ width: 420, height: 460 });
  await expect.poll(layout).toEqual({
    sameRow: false,
    dtrTogether: true,
    rtsTogether: true,
    sameSize: true,
  });
  await controlDialog.screenshot({
    path: info.outputPath("rfc2217-live-narrow.png"),
  });
});

test("the short Chinese RFC 2217 form keeps one retry message and the connection draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 460 });
  await seedWorkbenchFixture(page, {
    device: builtinRfc2217,
    language: "zh",
    theme: "dark",
    sharedSettings: { fontSize: "lg" },
    connectFailure: {
      code: "PLUGIN_TRANSPORT_OPEN_FAILED",
      message: "Fixture serial gateway did not confirm a parameter",
      retryable: false,
      details: {
        protocol: "rfc2217",
        reason: "different_value",
        field: "baudRate",
        requestedValue: 57600,
        reportedValue: 9600,
      },
    },
  });
  await page.goto("./#/");
  const open = page.getByRole("button", {
    name: "打开 RFC 2217 远程串口",
    exact: true,
  });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "RFC 2217 远程串口" });
  const address = dialog.getByRole("textbox", {
    name: "远端地址",
    exact: true,
  });
  const port = dialog.getByRole("textbox", { name: "端口", exact: true });
  const baud = dialog.getByRole("textbox", {
    name: "波特率（bit/s）",
    exact: true,
  });
  const connect = dialog.getByRole("button", { name: "连接", exact: true });
  const host = "serial-gateway-line-b-controller-access.example";
  await address.fill(host);
  await port.fill("2217");
  await baud.fill("57600");
  const [addressBox, portBox, baudBox] = await Promise.all(
    [address, port, baud].map((control) => control.boundingBox()),
  );
  expect(portBox!.x).toBe(addressBox!.x);
  expect(baudBox!.x).toBe(addressBox!.x);
  expect(portBox!.y).toBeGreaterThanOrEqual(addressBox!.y + addressBox!.height);
  expect(baudBox!.y).toBeGreaterThanOrEqual(portBox!.y + portBox!.height);
  await baud.press("Enter");
  const message = "波特率不一致。请求 57600 bit/s，对端回报 9600 bit/s。";
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText(message);
  await expect(page.getByText(message, { exact: true })).toHaveCount(1);
  const [errorBounds, buttonBounds] = await Promise.all([
    alert.boundingBox(),
    connect.boundingBox(),
  ]);
  expect(errorBounds!.y + errorBounds!.height).toBeLessThan(buttonBounds!.y);
  await expect(address).toHaveValue(host);
  await expect(port).toHaveValue("2217");
  await expect(baud).toHaveValue("57600");
  await expect(connect).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("rfc2217-narrow.png") });
  await baud.fill("9600");
  await expect(alert).toHaveCount(0);
  await expect(connect).toHaveAccessibleDescription(
    host + ":2217 · 9600 bit/s · 8N1",
  );
  await baud.fill("57600");
  await expect(alert).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 300 });
  await address.focus();
  const target = host + ":2217 · 57600 bit/s · 8N1";
  await expect(connect).toHaveAccessibleDescription(target);
  await expect(dialog.getByText(target, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(connect).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("rfc2217-short.png") });
  await auditAccessibility(page, info, "rfc2217-short");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toHaveLength(1);
  await connect.click();
  await expect(dialog.getByRole("alert")).toHaveText(message);
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(connect).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.connectRequests.length),
    )
    .toBe(2);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "放弃并继续", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});
