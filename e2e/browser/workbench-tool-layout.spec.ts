import { expect, test, type Page } from "@playwright/test";
import type {
  DeviceDescriptor,
  Operation,
  VirtualSerialPair,
} from "@serial-workbench/contracts";
import { withComposition } from "./keyboard";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import {
  operation,
  session,
  verification,
} from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";
import { auditAccessibility } from "./accessibility";
import { holdNextFile, seedWorkbenchFixture } from "./workbench.fixture";

for (const { width, language, theme, words } of [
  { width: 420, language: "zh", theme: "light", words: zhCN },
  { width: 1240, language: "en", theme: "dark", words: en },
] as const) {
  test(`virtual serial ports keep the device dialog anchored at ${width}px`, async ({
    page,
  }, info) => {
    const pair: VirtualSerialPair = {
      pairId: "internal-test-pair",
      endpoints: ["/dev/pts/14", "/dev/pts/15"],
      active: true,
    };
    const endpointDevice = (side: 0 | 1): DeviceDescriptor => ({
      deviceId: "fixture-pty-" + side,
      hostId: "workbench-gui-host",
      systemName: pair.endpoints[side],
      driver: "PTY",
      fingerprint: {
        transport: "pty",
        evidence: "topology",
        topologyPath: `swb-pty:${pair.pairId}:${side}`,
      },
      capabilities: session().capabilities,
    });
    const secondDevice = endpointDevice(1);
    await page.setViewportSize({ width, height: 640 });
    await seedWorkbenchFixture(page, {
      language,
      theme,
      // 主夹具提供会话关闭回执，把它接到要选用的第二端。
      device: secondDevice,
      secondDevice: endpointDevice(0),
      watchSessionChanges: true,
    });
    await page.goto("./#/");
    const workbench = page.locator(".workbench");
    await expect(workbench).toBeVisible();
    await page.evaluate(
      (serialized) => {
        const { pair: initialPair, receipt } = JSON.parse(serialized) as {
          pair: VirtualSerialPair;
          receipt: Operation;
        };
        const internals = Reflect.get(window, "__TAURI_INTERNALS__") as object;
        const invoke: unknown = Reflect.get(internals, "invoke");
        if (typeof invoke !== "function")
          throw new Error("Missing Native invoke");
        let pair = initialPair;
        let active = false;
        let busy = true;
        let pendingReadFailures = 0;
        let firstCreate = true;
        let extra: VirtualSerialPair[] = [];
        window.addEventListener("fixture-long-pair", () => {
          const path = "/dev/serial/by-id/" + "lab-controller-".repeat(5);
          extra = [
            { ...pair, pairId: "other", endpoints: [path + "A", path + "B"] },
          ];
        });
        window.addEventListener("fixture-reuse-virtual-ports", () => {
          // 另一窗口释放旧对，新对重用两个路径。保留界面的旧快照。
          pair = { ...pair, pairId: pair.pairId + "-new" };
        });
        Reflect.set(
          internals,
          "invoke",
          async (command: string, args: Record<string, unknown> = {}) => {
            if (command === "host_list_virtual_serial_pairs") {
              window.workbenchFixture.hostQueries.push(command);
              if (pendingReadFailures > 0) {
                pendingReadFailures--;
                throw {
                  code: "INTERNAL",
                  message: "fixture private device directory",
                };
              }
              return {
                canCreatePty: true,
                pairs: active ? [pair, ...extra] : [],
              };
            }
            if (command !== "host_change_virtual_serial_pair")
              return Reflect.apply(invoke, internals, [command, args]);
            window.workbenchFixture.hostQueries.push(command);
            const change = args.change;
            if (
              typeof change !== "object" ||
              change === null ||
              !("kind" in change)
            )
              throw new Error("Missing pair change");
            if (change.kind === "create" && !active) {
              active = true;
              if (firstCreate) {
                firstCreate = false;
                window.workbenchFixture.emitPeerOperations([
                  {
                    ...receipt,
                    revision: "2",
                    result: { kind: "virtual_serial_pair", value: pair },
                  },
                ]);
                return { ...receipt, state: "running" };
              }
            } else if (
              change.kind === "release" &&
              active &&
              "pairId" in change &&
              change.pairId === pair.pairId
            ) {
              if (busy) {
                busy = false;
                await new Promise<void>((resolve) =>
                  window.addEventListener(
                    "fixture-pair-busy",
                    () => resolve(),
                    { once: true },
                  ),
                );
                return {
                  ...receipt,
                  state: "failed",
                  error: {
                    code: "DEVICE_BUSY",
                    message: pair.pairId,
                    retryable: true,
                  },
                };
              }
              await new Promise<void>((resolve) =>
                window.addEventListener(
                  "fixture-release-done",
                  () => resolve(),
                  { once: true },
                ),
              );
              active = false;
              pendingReadFailures = 2;
            } else {
              throw new Error("Unexpected pair change");
            }
            return {
              ...receipt,
              result: {
                kind: "virtual_serial_pair",
                value: { ...pair, active },
              },
            };
          },
        );
      },
      JSON.stringify({
        pair,
        receipt: {
          ...operation("create-pair"),
          requestId: "00000000-0000-0000-0000-000000000002",
          executionHostId: "workbench-gui-host",
          actionId: "device.virtualPairCreate",
          target: {
            kind: "host",
            id: "workbench-gui-host",
            hostId: "workbench-gui-host",
          },
        } satisfies Operation,
      }),
    );
    const name = words["workbench.tools.devices"];
    const open = workbench.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog", { name, exact: true });
    async function openPairs() {
      if (width === 1240) await open.click();
      else {
        await workbench
          .getByRole("button", { name: words["workbench.tools.more"] })
          .press("ArrowDown");
        await page.getByRole("menuitem", { name, exact: true }).click();
      }
      await expect(dialog).toBeInViewport({ ratio: 1 });
      const bounds = await dialog.boundingBox();
      await dialog
        .getByRole("tab", { name: words["virtualPairs.title"] })
        .click();
      return bounds;
    }
    // 创建回执可先于设备目录事件抵达，第二端要等实际枚举才能选用。
    await page.evaluate(
      (first) => window.workbenchFixture.publishDeviceDirectory([first]),
      endpointDevice(0),
    );
    const selector = workbench.locator(".workbench-device-select");
    await selector.press("Enter");
    await page
      .getByRole("option", { name: pair.endpoints[0], exact: true })
      .press("Enter");
    await expect(selector).toBeFocused();
    await expect(selector).toHaveText(pair.endpoints[0]);
    const initial = await openPairs();
    await expect(dialog.getByText(words["virtualPairs.empty"])).toBeVisible();
    const create = dialog.getByRole("button", {
      name: words["virtualPairs.create"],
    });
    const changes = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (command) => command === "host_change_virtual_serial_pair",
          ).length,
      );
    await create.click();
    const refresh = dialog.getByRole("button", {
      name: words["virtualPairs.refresh"],
    });
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.pending"],
    );
    await expect(create).toBeDisabled();
    await expect(refresh).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await openPairs();
    // 即使列表已可见，终态仍以原操作的查询结果为准。
    await expect(
      dialog.getByText(pair.endpoints[0], { exact: true }),
    ).toBeVisible();
    await expect(create).toBeDisabled();
    await page.evaluate(
      (devices) => {
        window.workbenchFixture.nextDeviceRefresh = devices;
      },
      [secondDevice, endpointDevice(0)],
    );
    await refresh.press("Enter");
    expect(await changes()).toBe(1);
    for (const endpoint of pair.endpoints)
      await expect(dialog.getByText(endpoint, { exact: true })).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.created"],
    );
    await expect(dialog).not.toContainText(pair.pairId);
    expect(await dialog.boundingBox()).toEqual(initial);
    const copy = dialog.getByRole("button", {
      name: words["virtualPairs.copy"].replace("{port}", pair.endpoints[0]),
    });
    await copy.click();
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.copied"],
    );
    const clipboard = () =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo);
    const expected = [pair.endpoints.join("\n")];
    expect(await clipboard()).toEqual(expected);
    for (const endpoint of pair.endpoints) {
      const single = dialog.getByRole("button", {
        name: words["virtualPairs.copyEndpoint"].replace("{port}", endpoint),
        exact: true,
      });
      await single.press("Enter");
      await expect(dialog.getByRole("status")).toHaveText(
        words["virtualPairs.endpointCopied"].replace("{port}", endpoint),
      );
      await expect(single).toBeFocused();
      expected.push(endpoint);
      expect(await clipboard()).toEqual(expected);
    }
    await dialog.screenshot({
      path: info.outputPath("virtual-ports-endpoint.png"),
    });
    const choose = dialog.getByRole("button", {
      name: words["virtualPairs.chooseEndpoint"].replace(
        "{port}",
        pair.endpoints[1],
      ),
      exact: true,
    });
    await choose.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(selector).toBeFocused();
    await expect(selector).toHaveText(secondDevice.systemName);
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.connectCalls);
    expect(await calls()).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await workbench
      .getByRole("button", {
        name: words["workbench.open"] + " " + secondDevice.systemName,
        exact: true,
      })
      .press("Enter");
    await expect.poll(calls).toEqual([secondDevice.deviceId]);
    await page.evaluate(() => {
      window.workbenchFixture.holdOpenSessionClose = true;
    });
    const closeSession = workbench.getByRole("button", {
      name: words["workbench.closeSession"],
      exact: true,
    });
    // 打开请求已送达时，新会话的关闭按钮可能仍在等待操作终态。
    await expect(closeSession).toBeEnabled();
    await closeSession.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.finishSessionClose),
      )
      .toBe(true);
    await page.evaluate(() => window.workbenchFixture.finishSessionClose?.());
    await expect(
      workbench.getByRole("button", {
        name: words["workbench.open"] + " " + secondDevice.systemName,
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      page.getByText(words["errors.INTERNAL"], { exact: true }),
    ).toHaveCount(0);
    await openPairs();
    const reads = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (command) => command === "host_list_virtual_serial_pairs",
          ).length,
      );
    for (const action of [copy, choose]) {
      await expect(action).toBeEnabled();
      const before = await reads();
      await page.evaluate(() =>
        window.dispatchEvent(new Event("fixture-reuse-virtual-ports")),
      );
      await action.press("Enter");
      await expect.poll(reads).toBeGreaterThan(before);
      await expect(dialog.getByRole("status")).toHaveText(
        words["virtualPairs.changed"],
      );
      await expect(refresh).toBeFocused();
      expect(await clipboard()).toEqual(expected);
      expect(await calls()).toEqual([secondDevice.deviceId]);
      expect(await dialog.boundingBox()).toEqual(initial);
    }
    await dialog.screenshot({
      path: info.outputPath("virtual-ports-changed.png"),
    });
    // The active pair is current, but the device directory still has the old IDs.
    await choose.press("Enter");
    await expect(dialog).toContainText(
      words["virtualPairs.unavailableEndpoint"],
    );
    expect(await calls()).toEqual([secondDevice.deviceId]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    const release = dialog.getByRole("button", {
      name: words["virtualPairs.releaseNamed"].replace(
        "{port}",
        pair.endpoints[0],
      ),
    });
    const composing = await release.evaluate((button) =>
      button.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(composing).toBe(false);
    expect(await changes()).toBe(1);
    await release.press("Enter");
    await expect.poll(changes).toBe(2);
    await expect(release).toBeDisabled();
    await expect(release).toBeFocused();
    await page.keyboard.press("Enter");
    await page.evaluate(() =>
      window.dispatchEvent(new Event("fixture-pair-busy")),
    );
    await expect(dialog.getByRole("alert")).toHaveText(
      words["virtualPairs.portBusy"],
    );
    await expect(release).toBeEnabled();
    await expect(release).toBeFocused();
    expect(await dialog.boundingBox()).toEqual(initial);
    await dialog.screenshot({
      path: info.outputPath("virtual-ports-busy.png"),
    });
    await page.keyboard.press("Enter");
    await expect.poll(changes).toBe(3);
    const tab = dialog.getByRole("tab", { name: words["virtualPairs.title"] });
    if (width === 420) await tab.focus();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("fixture-release-done")),
    );
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.released"],
    );
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(release).toHaveCount(0);
    for (const endpoint of pair.endpoints)
      await expect(dialog.getByText(endpoint, { exact: true })).toHaveCount(0);
    await expect(create).toHaveCount(0);
    await expect(width === 420 ? tab : refresh).toBeFocused();
    await refresh.press("Enter");
    await expect(refresh).toBeFocused();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.released"],
    );
    await dialog.screenshot({
      path: info.outputPath("virtual-ports-retry.png"),
    });
    await page.keyboard.down("Enter");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByText(words["virtualPairs.empty"])).toBeVisible();
    await expect(create).toBeFocused();
    // 刷新后焦点回到创建，未松开的回车不能再创建串口对。
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await changes()).toBe(3);
    await expect(dialog.getByText(words["virtualPairs.empty"])).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(initial);
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("status")).toHaveText(
      words["virtualPairs.created"],
    );
    expect(await changes()).toBe(4);
    await expect(create).toBeFocused();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("fixture-long-pair")),
    );
    await refresh.press("Enter");
    const paths = dialog.locator("code");
    await expect(paths).toHaveCount(4);
    await dialog.screenshot({
      path: info.outputPath("virtual-ports-multiple.png"),
    });
    const longRelease = dialog.getByRole("button", {
      name: words["virtualPairs.releaseNamed"].replace(
        "{port}",
        await paths.nth(2).innerText(),
      ),
    });
    await expect(longRelease).toHaveAccessibleDescription(
      (await paths.allTextContents()).slice(2).join(" "),
    );
    await longRelease.focus();
    await expect(longRelease).toBeInViewport({ ratio: 1 });
    expect((await longRelease.boundingBox())?.x).toBe(
      (await release.boundingBox())?.x,
    );
    expect(
      await paths.last().evaluate((node) => {
        const panel = node.closest("section")!;
        return panel.scrollWidth - panel.clientWidth;
      }),
    ).toBeLessThanOrEqual(1);
    await dialog
      .getByRole("button", {
        name: words["virtualPairs.copyEndpoint"].replace(
          "{port}",
          await paths.last().innerText(),
        ),
        exact: true,
      })
      .press("Enter");
    await expect(dialog.getByRole("status")).toContainText(
      await paths.last().innerText(),
    );
    expect(
      await dialog
        .getByRole("status")
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(await changes()).toBe(4);
  });
}

for (const { width, language, words } of [
  { width: 420, language: "zh", words: zhCN },
  { width: 1240, language: "en", words: en },
] as const) {
  test(`port metadata keeps device and identity details usable at ${width}px`, async ({
    page,
  }, info) => {
    const topologyPath =
      "/sys/devices/pci0000:00/usb1/" +
      "port-with-a-long-path/".repeat(8) +
      "ttyUSB0";
    const device = {
      deviceId: "serial-north",
      hostId: "workbench-gui-host",
      systemName: "COM4",
      description: "USB Serial Adapter (COM4)",
      manufacturer: "Vendor example",
      driver: "Driver example 1.2",
      fingerprint: {
        transport: "serial",
        evidence: "topology",
        topologyPath,
        serialNumber: "shared",
      },
      capabilities: session().capabilities,
    } as const;
    await page.setViewportSize({ width, height: 760 });
    await seedWorkbenchFixture(page, {
      language,
      device,
      secondDevice: {
        ...device,
        deviceId: "serial-south",
        systemName: "COM5",
        description: "USB Serial Adapter (COM5)",
        manufacturer: undefined,
        driver: undefined,
        fingerprint: {
          transport: "serial",
          evidence: "unreliable",
          serialNumber: "shared",
        },
      },
    });
    await page.goto("./#/");
    const workbench = page.locator(".workbench");
    await expect(workbench).toBeVisible();
    const name = words["workbench.tools.devices"];
    const open = workbench.getByRole("button", { name, exact: true });
    if (await open.isVisible()) await open.click();
    else {
      await workbench
        .getByRole("button", { name: words["workbench.tools.more"] })
        .press("ArrowDown");
      await page.getByRole("menuitem", { name, exact: true }).click();
    }
    const panel = page.getByRole("dialog", { name, exact: true });
    await expect(panel).toBeInViewport({ ratio: 1 });
    const rectangle = await panel.boundingBox();
    expect(rectangle?.height).toBeLessThanOrEqual(448);
    await expect(panel).toContainText(device.description);
    await expect(panel).toContainText(device.manufacturer);
    await expect(panel).toContainText(device.driver);
    await expect(
      panel.getByText(words["workbench.tools.duplicatePortSerial"]),
    ).toBeVisible();
    await expect(
      panel.getByText(words["workbench.tools.deviceSource"], { exact: true }),
    ).toBeVisible();
    const source = panel.getByText(
      `${words["workbench.transport.serial"]} · ${device.hostId}`,
      { exact: true },
    );
    await expect(source).toBeVisible();
    const topology = panel.getByText(words["workbench.tools.serialTopology"], {
      exact: true,
    });
    await topology.click();
    const tree = topology.locator("xpath=parent::details");
    await expect(tree.getByRole("button", { name: "COM4" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(tree.getByText("usb1", { exact: true })).toBeVisible();
    expect(
      await tree.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    expect(await panel.boundingBox()).toEqual(rectangle);
    await topology.click();
    const identityName = words["workbench.tools.deviceIdentity"];
    const identity = panel.getByRole("button", { name: identityName });
    await identity.click();
    const details = page.getByRole("dialog", { name: identityName });
    await expect(details).toContainText(topologyPath);
    await expect(details).toBeInViewport({ ratio: 1 });
    await expect(details.getByRole("textbox")).toHaveCount(0);
    expect(await panel.boundingBox()).toEqual(rectangle);
    await page.keyboard.press("Escape");
    await expect(identity).toBeFocused();
    const port = panel.getByRole("button", { name: "COM5", exact: true });
    await port.click();
    await expect(panel).toContainText("USB Serial Adapter (COM5)");
    await expect(panel).not.toContainText(device.manufacturer);
    await expect(panel).not.toContainText(device.driver);
    expect(await panel.boundingBox()).toEqual(rectangle);
    await expect(source).toBeInViewport({ ratio: 1 });
    await panel.screenshot({ path: info.outputPath("device-summary.png") });
    const lines = await source.evaluate(
      (field) =>
        field.getBoundingClientRect().height /
        parseFloat(getComputedStyle(field).lineHeight),
    );
    expect(Math.round(lines)).toBeLessThanOrEqual(2);
    expect(
      await port.evaluate((button) => button.scrollWidth <= button.clientWidth),
    ).toBe(true);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}

for (const { width, language, words } of [
  { width: 420, language: "zh", words: zhCN },
  { width: 1240, language: "en", words: en },
] as const) {
  test(`saved device comparison fits and keeps its confirmation anchored at ${width}px`, async ({
    page,
  }, info) => {
    const stored = "PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(4)";
    const replacement = "PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(3)#USB(2)";
    const first: DeviceDescriptor = {
      hostId: "workbench-gui-host",
      deviceId: "ch340-first",
      systemName: "COM5",
      fingerprint: {
        transport: "serial",
        evidence: "topology",
        vid: 0x1a86,
        pid: 0x7523,
        topologyPath: stored,
      },
      capabilities: session().capabilities,
    };
    const second = {
      ...first,
      deviceId: "ch340-second",
      systemName: "COM4",
      fingerprint: { ...first.fingerprint, topologyPath: replacement },
    };
    const saved = {
      bindingId: "scope-a",
      hostId: first.hostId,
      deviceId: "old-instance",
      portName: first.systemName,
      fingerprint: first.fingerprint,
      configuration: session().configuration,
      reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
    };
    await page.setViewportSize({ width, height: 640 });
    await seedWorkbenchFixture(page, {
      language,
      theme: width === 420 ? "dark" : "light",
      device: first,
      secondDevice: second,
      watchDeviceDirectory: true,
      workspace: {
        ...defaults.workspace,
        bindings: [
          saved,
          {
            ...saved,
            bindingId: "scope-b",
            deviceId: second.deviceId,
            portName: second.systemName,
            fingerprint: second.fingerprint,
          },
        ],
      },
    });
    await page.goto("./#/");
    await expect(page.locator(".workbench")).toBeVisible();
    const name = words["workbench.tools.devices"];
    const open = page.getByRole("button", { name, exact: true });
    if (await open.isVisible()) await open.click();
    else {
      await page
        .getByRole("button", { name: words["workbench.tools.more"] })
        .press("ArrowDown");
      await page.getByRole("menuitem", { name, exact: true }).click();
    }
    const dialog = page.getByRole("dialog", { name, exact: true });
    await dialog
      .getByRole("tab", { name: words["workbench.tools.favorites"] })
      .click();
    const old = dialog.getByRole("region", {
      name: words["workbench.tools.originalBinding"],
    });
    const next = dialog.getByRole("region", {
      name: words["workbench.tools.replacementDevice"],
    });
    await expect(old.getByText(stored)).toBeVisible();
    await expect(old).toContainText(words["workbench.tools.portCandidate"]);
    const confirm = dialog.getByRole("button", {
      name: new RegExp(words["workbench.tools.rebind"]),
    });
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const before = {
      dialog: await dialog.boundingBox(),
      confirm: await confirm.boundingBox(),
    };
    const publish = async (devices: DeviceDescriptor[], stale = false) => {
      expect(
        await page.evaluate(
          ({ entries, stale }) =>
            window.workbenchFixture.publishDeviceDirectory(entries, stale),
          { entries: devices, stale },
        ),
      ).toBe(1);
    };
    const changed = {
      ...second,
      fingerprint: { ...second.fingerprint, serialNumber: "replacement" },
    };
    const picker = next.getByRole("combobox");
    await picker.press("ArrowDown");
    const menu = page.getByRole("listbox");
    const previousOption = menu.getByRole("option", {
      name: "COM4",
      exact: true,
    });
    await previousOption.focus();
    const previousBounds = await previousOption.boundingBox();
    await publish([first, changed]);
    const replaced = menu.getByRole("option", { name: /replacement/ });
    await expect(replaced).toBeVisible();
    await page.screenshot({
      path: info.outputPath("rebind-replaced.png"),
      animations: "disabled",
    });
    await expect(replaced).toBeDisabled();
    expect(await replaced.boundingBox()).toEqual(previousBounds);
    await auditAccessibility(page, info, "rebind-identity-changed");
    await expect(
      menu.getByRole("option", { name: "COM5", exact: true }),
    ).toBeEnabled();
    await expect(menu).toHaveAccessibleDescription(
      words["workbench.deviceChanged"],
    );
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await publish([first, changed], true);
    await expect(menu).toBeHidden();
    await expect(next).toBeFocused();
    await expect(picker).toBeDisabled();
    await expect(confirm).toBeDisabled();
    await publish([{ ...first, systemName: "COM4" }, second]);
    await expect(picker).toBeEnabled();
    await picker.press("ArrowDown");
    await expect(
      menu.getByRole("option", { name: /ch340-first/ }),
    ).toBeVisible();
    await expect(
      menu.getByRole("option", { name: /ch340-second/ }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();
    await expect(confirm).toBeDisabled();
    await publish([first, second]);
    await picker.press("ArrowDown");
    await page
      .getByRole("option", { name: "COM4", exact: true })
      .press("Enter");
    await expect(next.getByText(replacement)).toBeVisible();
    await expect(old.getByText(stored)).toBeVisible();
    await expect(confirm).toBeEnabled();
    expect(await dialog.boundingBox()).toEqual(before.dialog);
    expect(await confirm.boundingBox()).toEqual(before.confirm);
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    await dialog.screenshot({
      path: info.outputPath("compare-device-binding.png"),
    });

    const bindings = dialog.getByRole("combobox", {
      name: words["workbench.tools.binding"],
      exact: true,
    });
    const firstName = words["workbench.tools.binding"] + " 1";
    const secondName = words["workbench.tools.binding"] + " 2";
    const switchTo = async (name: string) => {
      await bindings.press("ArrowDown");
      await page.getByRole("option", { name, exact: true }).press("Enter");
    };
    const review = page.getByRole("dialog", {
      name: words["lifecycle.title"],
      exact: true,
    });
    await switchTo(secondName);
    await expect(review).toContainText(firstName);
    await expect(review).toContainText("COM4");
    const cancel = review.getByRole("button", {
      name: words["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    await review.screenshot({
      path: info.outputPath("switch-device-binding.png"),
    });
    await cancel.press("Enter");
    await expect(bindings).toBeFocused();
    await expect(bindings).toHaveText(firstName);
    await expect(picker).toContainText("COM4");
    await switchTo(secondName);
    await review
      .getByRole("button", { name: words["lifecycle.discard"], exact: true })
      .press("Enter");
    await expect(bindings).toHaveText(secondName);
    await expect(bindings).toBeFocused();
    await expect(confirm).toBeDisabled();
    // 鼠标仍按在收藏上时，以键盘切换绑定，旧按压不能收藏新的目标。
    const otherFavorite = dialog.getByRole("button", {
      name: words["workbench.tools.addFavorite"] + " " + secondName,
      exact: true,
    });
    await otherFavorite.hover();
    await page.mouse.down();
    await switchTo(firstName);
    await expect(bindings).toHaveText(firstName);
    await page.mouse.up();
    await expect(confirm).toBeDisabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await picker.press("ArrowDown");
    await page
      .getByRole("option", { name: "COM4", exact: true })
      .press("Enter");
    await expect(confirm).toBeEnabled();
    await confirm.hover();
    await page.mouse.down();
    await expect(confirm).toBeFocused();
    await publish(width === 420 ? [first] : [first, changed]);
    const warning = next.getByRole("status");
    await expect(warning).toHaveText(
      words["workbench.tools.rebindTargetChanged"],
    );
    await expect(confirm).toBeDisabled();
    await expect(next).toBeFocused();
    await page.mouse.up();
    await publish([first, second]);

    // 等待原选项确实回到目录，再检查旧的确认没有自动恢复。
    await picker.press("ArrowDown");
    const restored = page.getByRole("option", { name: "COM4", exact: true });
    await expect(restored).toBeVisible();
    await restored.press("Escape");
    await expect(picker).toBeFocused();
    await expect(warning).toBeVisible();
    await expect(confirm).toBeDisabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await picker.press("ArrowDown");
    await restored.focus();
    await page.keyboard.down("Enter");
    await expect(picker).toBeFocused();
    await expect(warning).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    await page.keyboard.down("Enter");
    const favorite = dialog.getByRole("button", {
      name: words["workbench.tools.addFavorite"] + " " + firstName,
      exact: true,
    });
    await favorite.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    for (const action of [favorite, confirm]) {
      expect(
        await action.evaluate((el) =>
          [{ isComposing: true }, { keyCode: 229 }, { repeat: true }].every(
            (mark) =>
              !el.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Enter",
                  cancelable: true,
                  bubbles: true,
                  ...mark,
                }),
              ),
          ),
        ),
      ).toBe(true);
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await expect(confirm).toBeEnabled();
    if (width === 420) {
      await switchTo(secondName);
      await review
        .getByRole("button", { name: words["lifecycle.save"], exact: true })
        .press("Enter");
      await expect(bindings).toHaveText(secondName);
      await expect(bindings).toBeFocused();
    } else await confirm.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
      )
      .toBe(1);
    expect(
      await page.evaluate(
        () => window.workbenchFixture.workspaceWrites[0]?.bindings[0],
      ),
    ).toMatchObject({
      bindingId: saved.bindingId,
      deviceId: second.deviceId,
      fingerprint: second.fingerprint,
    });
    expect(
      await page.evaluate(() => {
        const f = window.workbenchFixture;
        return [
          f.connectCalls,
          f.sentBytes,
          f.workspaceWrites[0]?.bindings[1]?.bindingId,
          f.workspaceWrites[0]?.bindings[1]?.deviceId,
        ];
      }),
    ).toEqual([[], [], "scope-b", second.deviceId]);
  });
}

async function openDeviceDirectory(page: Page) {
  const first: DeviceDescriptor = {
    deviceId: "serial-first",
    hostId: "workbench-gui-host",
    systemName: "COM4",
    manufacturer: "串口",
    fingerprint: { transport: "serial", evidence: "unreliable" },
    capabilities: session().capabilities,
  };
  const second = {
    ...first,
    deviceId: "serial-second",
    systemName: "COM5",
    manufacturer: "ACME",
  };
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, {
    device: first,
    secondDevice: second,
    watchDeviceDirectory: true,
  });
  await page.goto("./#/");
  const name = en["workbench.tools.devices"];
  await page.getByRole("button", { name, exact: true }).click();
  const panel = page.getByRole("dialog", { name, exact: true });
  const kept = panel.getByRole("button", { name: "COM5", exact: true });
  const unplugged = panel.getByRole("button", { name: "COM4", exact: true });
  await kept.click();
  const search = panel.getByRole("searchbox", {
    name: en["workbench.tools.filterDevices"],
  });
  return { first, second, panel, kept, unplugged, search };
}

test("serial topology keeps duplicate ports distinct across filtering and replacement", async ({
  page,
}, info) => {
  const { first, second, panel, search } = await openDeviceDirectory(page);
  await page.setViewportSize({ width: 420, height: 600 });
  const common = "serial-" + "a".repeat(51);
  const port = (suffix: string): DeviceDescriptor => ({
    ...first,
    systemName: second.systemName,
    deviceId: common + suffix,
    manufacturer: "Adapter " + suffix,
    fingerprint: {
      transport: "serial",
      evidence: "topology",
      topologyPath:
        "/sys/devices/pci0000:00/usb1/" +
        "bridge/".repeat(7) +
        "port-" +
        suffix,
    },
  });
  const a = port("A");
  const b = port("B");
  const publish = (devices: DeviceDescriptor[]) =>
    page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      devices,
    );
  await publish([a, b]);
  const summary = panel.getByText(en["workbench.tools.serialTopology"], {
    exact: true,
  });
  await summary.press("Enter");
  const tree = summary.locator("xpath=parent::details");
  const ports = tree.getByRole("button");
  await expect(ports).toHaveCount(2);
  await ports.last().focus();
  await panel.screenshot({ path: info.outputPath("topology-ports.png") });
  await expect(ports.first()).toHaveAccessibleName("COM5 " + a.deviceId);
  await expect(ports.last()).toHaveAccessibleName("COM5 " + b.deviceId);
  await expect(ports.last()).toBeInViewport({ ratio: 1 });
  for (const element of [tree, ports.first(), ports.last()]) {
    expect(
      await element.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await ports.last().press("Enter");
  await expect(ports.last()).toHaveAttribute("aria-current", "true");
  await expect(panel).toContainText("Adapter B");
  await expect(ports.last()).toBeFocused();
  await auditAccessibility(page, info, "device-topology");
  await publish([b, a]);
  await expect(ports.first()).toHaveAttribute("aria-current", "true");
  await search.fill("port-B");
  await expect(ports).toHaveCount(1);
  await expect(ports.first()).toHaveAccessibleName("COM5 " + b.deviceId);
  await search.fill("");
  await expect(ports).toHaveCount(2);
  await ports.first().focus();
  await publish([a]);
  await expect(ports).toHaveCount(1);
  await expect(search).toBeFocused();
  await expect(ports.first()).toHaveAccessibleName("COM5");
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.connectCalls,
      window.workbenchFixture.connectRequests,
      window.workbenchFixture.workspaceWrites,
    ]),
  ).toEqual([[], [], []]);
});

test("device filter waits for confirmed input before replacing the visible device", async ({
  page,
}, info) => {
  const { panel, kept, search, unplugged } = await openDeviceDirectory(page);
  await search.focus();
  // 部分输入法先打开候选，再产生首个预编辑字符。
  await search.dispatchEvent("compositionstart");
  await search.dispatchEvent("keydown", { key: "Escape" });
  await expect(search).toBeFocused();
  await search.dispatchEvent("compositionend");
  await withComposition(page, async (compose, commit) => {
    await compose("chuan");
    await expect(search).toHaveValue("chuan");
    await expect(kept).toHaveAttribute("aria-pressed", "true");
    await panel.screenshot({
      path: info.outputPath("device-filter-composition.png"),
    });
    await search.dispatchEvent("keydown", { key: "ArrowDown" });
    await expect(search).toBeFocused();
    await compose("");
    await expect(search).toHaveValue("");
    await expect(kept).toHaveAttribute("aria-pressed", "true");
    await compose("chuan");
    await commit("串");
    await expect(search).toHaveValue("串");
    await expect(kept).toHaveCount(0);
    await search.dispatchEvent("keydown", { key: "ArrowDown", keyCode: 229 });
    await expect(search).toBeFocused();
    await search.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
    await search.dispatchEvent("keydown", { key: "Escape", repeat: true });
    await expect(search).toHaveValue("串");
    await search.press("ArrowDown");
    await expect(unplugged).toBeFocused();
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(kept).toHaveAttribute("aria-pressed", "true");
    await search.press("Escape");
    await expect(panel).toHaveCount(0);
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.connectCalls,
        window.workbenchFixture.connectRequests,
        window.workbenchFixture.workspaceWrites,
      ]),
    ).toEqual([[], [], []]);
  });
});

test("stale catalog stays visible across device tabs and supports a focused refresh", async ({
  page,
}, info) => {
  const { first, second, panel, kept, search } =
    await openDeviceDirectory(page);
  await page.setViewportSize({ width: 420, height: 660 });
  await search.fill("COM5");
  await page.evaluate(() =>
    window.workbenchFixture.publishDeviceDirectory([], true),
  );
  await expect(kept).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("directory-empty.png"),
    animations: "disabled",
  });
  await expect(
    panel.getByText(en["workbench.noDevices"], { exact: true }),
  ).toHaveCount(0);
  const warning = panel.getByText(en["workbench.tools.deviceListStale"]);
  await expect(warning).toBeInViewport();
  await expect(search).toBeFocused();
  await page.evaluate(
    (devices) => window.workbenchFixture.publishDeviceDirectory(devices, true),
    [first, second],
  );
  await expect(kept).toBeVisible();
  await expect(search).toHaveValue("COM5");
  const recent = panel.getByRole("tab", {
    name: en["workbench.tools.recentConnections"],
  });
  await recent.click();
  await expect(warning).toBeVisible();
  await expect(panel).not.toContainText(en["workbench.bindingUnmatched"]);
  const online = panel.getByRole("tab", {
    name: en["workbench.tools.onlineDevices"],
  });
  await online.click();
  await expect(search).toHaveValue("COM5");
  const refresh = panel.getByRole("button", {
    name: en["workbench.tools.recheckPorts"],
    exact: true,
  });
  await page.evaluate(() => {
    window.workbenchFixture.deviceRefreshError = {
      code: "HOST_BUSY",
      message: "PRIVATE_REFRESH_REASON",
      retryable: true,
    };
  });
  await refresh.press("Enter");
  await expect(
    panel.getByText(en["nativeError.hostBusy"], { exact: true }),
  ).toBeInViewport();
  await expect(page.locator("body")).not.toContainText(
    "PRIVATE_REFRESH_REASON",
  );
  await expect(page.locator("[data-sonner-toast] [role=alert]")).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await page.screenshot({
    path: info.outputPath("directory-retry.png"),
    animations: "disabled",
  });
  await auditAccessibility(page, info, "device-directory-retry");
  await page.evaluate((device) => {
    const fixture = window.workbenchFixture;
    delete fixture.deviceRefreshError;
    fixture.nextDeviceRefresh = [device];
    fixture.deviceRefreshGate = new Promise<void>((resolve) => {
      fixture.releaseDeviceRefresh = resolve;
    });
  }, second);
  await refresh.press("Enter");
  const pending = panel.getByRole("button", {
    name: en["workbench.tools.checkingPorts"],
    exact: true,
  });
  await expect(pending).toHaveAttribute("aria-busy", "true");
  await expect(pending).toBeFocused();
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.workbenchFixture.releaseDeviceRefresh?.());
  await expect(warning).toHaveCount(0);
  await expect(online).toBeFocused();
  await expect(search).toHaveValue("COM5");
  await expect(kept).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(
    (device) => window.workbenchFixture.publishDeviceDirectory([device], true),
    second,
  );
  await expect(warning).toBeVisible();
  await page.evaluate((device) => {
    const fixture = window.workbenchFixture;
    fixture.nextDeviceRefresh = [device];
    fixture.deviceRefreshGate = new Promise<void>((resolve) => {
      fixture.releaseDeviceRefresh = resolve;
    });
  }, second);
  await refresh.press("Enter");
  await expect(pending).toBeFocused();
  await search.focus();
  await page.evaluate(() => window.workbenchFixture.releaseDeviceRefresh?.());
  await expect(warning).toHaveCount(0);
  await expect(search).toBeFocused();
  const state = await page.evaluate(() => ({
    enumerations: window.workbenchFixture.hostQueries.filter(
      (id) => id === "device.refresh",
    ).length,
    written: window.workbenchFixture.sentBytes,
    opened: window.workbenchFixture.connectCalls,
    writes: window.workbenchFixture.workspaceWrites,
  }));
  expect(state).toEqual({
    enumerations: 3,
    written: [],
    opened: [],
    writes: [],
  });
});

test("filtered device focus and details follow the same adapter through reordering and empty recovery", async ({
  page,
}, info) => {
  const { first, second, panel, kept, unplugged, search } =
    await openDeviceDirectory(page);
  const publish = (items: DeviceDescriptor[]) =>
    page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      items,
    );
  const other = {
    ...second,
    deviceId: "new-adapter",
    systemName: "COM8",
    manufacturer: "串口 B",
  };
  const added = panel.getByRole("button", { name: "COM8", exact: true });
  await page.setViewportSize({ width: 460, height: 600 });
  await search.fill("串口");
  await search.press("ArrowDown");
  await expect(unplugged).toBeFocused();
  await publish([other, first, second]);
  await expect(added).toBeVisible();
  await panel.screenshot({ path: info.outputPath("filtered-station.png") });
  await expect(unplugged).toBeFocused();
  await expect(unplugged).toHaveAttribute("aria-pressed", "true");
  await expect(
    panel.getByRole("heading", { name: "COM4", exact: true }),
  ).toBeVisible();
  await search.press("Escape");
  await expect(kept).toHaveAttribute("aria-pressed", "true");
  await search.fill("串口");
  await search.press("ArrowDown");
  await expect(added).toBeFocused();
  await added.press("End");
  await unplugged.press("ArrowUp");
  await expect(added).toBeFocused();
  await publish([first, other, second]);
  await expect(
    panel.getByRole("toolbar").getByRole("button").first(),
  ).toHaveAccessibleName("COM4");
  await expect(added).toBeFocused();
  await expect(
    panel.getByRole("heading", { name: "COM8", exact: true }),
  ).toBeVisible();
  await publish([]);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("串口");
  await expect(added).toHaveCount(0);
  await publish([other, first]);
  await expect(added).toHaveAttribute("aria-pressed", "true");
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await expect(added).toBeFocused();
  expect(
    await page.evaluate(() => ({
      connected: window.workbenchFixture.connectCalls,
      written: window.workbenchFixture.sentBytes,
      saved: window.workbenchFixture.workspaceWrites,
    })),
  ).toEqual({ connected: [], written: [], saved: [] });
});

test("the open device library follows unplug, recovery and replug in place", async ({
  page,
}) => {
  const { first, second, panel, kept, unplugged, search } =
    await openDeviceDirectory(page);
  await search.press("ArrowDown");
  await expect(kept).toBeFocused();
  await kept.press("ArrowUp");
  await expect(unplugged).toBeFocused();
  await expect(unplugged).toHaveAttribute("aria-pressed", "true");
  await unplugged.press("Shift+ArrowDown");
  await expect(unplugged).toBeFocused();
  await unplugged.press("Tab");
  await expect(kept).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(unplugged).toBeFocused();
  await unplugged.press("End");
  await expect(kept).toBeFocused();
  await kept.press("Home");
  await expect(unplugged).toBeFocused();
  await unplugged.press("ArrowDown");
  await expect(kept).toBeFocused();
  await search.fill("com4");
  await expect(kept).toHaveCount(0);
  await expect(unplugged).toHaveAttribute("aria-pressed", "true");
  await search.fill("COM404");
  await search.press("ArrowDown");
  await expect(search).toBeFocused();
  await expect(
    panel.getByText(en["workbench.tools.noMatchingDevices"]),
  ).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(kept).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (action) => action === "device.list",
          ).length,
      ),
    )
    .toBeGreaterThanOrEqual(2);
  const before = await panel.boundingBox();
  const reads = await page.evaluate(
    () =>
      window.workbenchFixture.hostQueries.filter(
        (action) => action === "device.refresh",
      ).length,
  );

  expect(
    await page.evaluate(
      (devices) =>
        window.workbenchFixture.publishDeviceDirectory(devices, true),
      [first, second],
    ),
  ).toBe(1);
  await expect(
    page.getByText(en["workbench.tools.deviceListStale"]),
  ).toBeVisible();
  await expect(unplugged).toBeVisible();

  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [second],
    ),
  ).toBe(1);
  await expect(unplugged).toHaveCount(0);
  await expect(
    page.getByText(en["workbench.tools.deviceListStale"]),
  ).toHaveCount(0);
  await expect(kept).toHaveAttribute("aria-pressed", "true");
  expect(await panel.boundingBox()).toEqual(before);

  const duplicate = {
    ...first,
    systemName: second.systemName,
    deviceId: "serial-" + "a".repeat(64),
    driver: "Other adapter",
  };
  await page.evaluate(
    (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
    [duplicate, second],
  );
  const samePort = panel.getByRole("button", { name: "COM5 serial-second" });
  await expect(samePort).toHaveAttribute("aria-pressed", "true");
  const other = panel.getByRole("button", {
    name: "COM5 " + duplicate.deviceId,
    exact: true,
  });
  await samePort.press("Home");
  await expect(other).toBeFocused();
  await expect(panel).toContainText("Other adapter");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  await other.press("Enter");
  await expect(other).toBeFocused();
  expect(
    await other.evaluate(
      (button) =>
        button.scrollWidth <= button.clientWidth &&
        button.scrollHeight <= button.clientHeight,
    ),
  ).toBe(true);
  await expect(panel).toContainText("Other adapter");
  await samePort.press("Space");
  await expect(panel).not.toContainText("Other adapter");
  expect(await panel.boundingBox()).toEqual(before);

  const replugged = { ...first, deviceId: "serial-replugged" };
  expect(
    await page.evaluate(
      (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
      [replugged, second],
    ),
  ).toBe(1);
  await expect(unplugged).toBeVisible();
  await expect(kept).toHaveAttribute("aria-pressed", "true");
  expect(await panel.boundingBox()).toEqual(before);
  await kept.press("ArrowUp");
  await expect(unplugged).toBeFocused();
  await unplugged.press("ArrowDown");
  await expect(kept).toBeFocused();
  await page.evaluate(
    (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
    [replugged],
  );
  await expect(kept).toHaveCount(0);
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await expect(unplugged).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.publishDeviceDirectory([]));
  await expect(unplugged).toHaveCount(0);
  await expect(search).toBeFocused();
  await page.evaluate(
    (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
    [second, replugged],
  );
  await expect(kept).toBeVisible();
  await expect(search).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  const observed = await page.evaluate(() => ({
    enumerations: window.workbenchFixture.hostQueries.filter(
      (action) => action === "device.refresh",
    ).length,
    invocations: window.workbenchFixture.invocations.map(
      ({ actionId }) => actionId,
    ),
  }));
  expect(observed.enumerations).toBe(reads);
  expect(observed.invocations).not.toContain("session.open");
  expect(observed.invocations).not.toContain("device.open");
});

for (const viewport of [
  { width: 480, height: 540, columns: 2 },
  { width: 1240, height: 760, columns: 2 },
]) {
  test(`transfer dialog shares field sizing and fits at ${viewport.width}px`, async ({
    page,
  }, testInfo) => {
    const { width, height, columns } = viewport;
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {});
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: "File transfer", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "File transfer",
      exact: true,
    });
    await expect(dialog).toBeVisible();

    const basic = dialog.getByRole("tabpanel");
    const firstRow = basic.locator(".workbench-form-row").first();
    const countColumns = (row: Element) =>
      getComputedStyle(row).gridTemplateColumns.split(" ").length;
    expect(await firstRow.evaluate(countColumns)).toBe(columns);
    const sourceControl = firstRow.locator(".workbench-file-selection");
    const sourceButton = sourceControl.getByRole("button");
    const [sourceBox, sourceButtonBox] = await Promise.all([
      sourceControl.boundingBox(),
      sourceButton.boundingBox(),
    ]);
    if (!sourceBox || !sourceButtonBox) throw new Error("Missing file field");
    expect(
      sourceBox.x + sourceBox.width - sourceButtonBox.x - sourceButtonBox.width,
    ).toBeLessThanOrEqual(1.5);
    await expect(sourceButton).toHaveAttribute("data-variant", "ghost");
    await sourceButton.focus();
    await dialog.screenshot({ path: testInfo.outputPath("transfer-file.png") });

    await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
    const advanced = dialog.getByRole("tabpanel", {
      name: "Advanced",
      exact: true,
    });
    const fields = advanced.getByRole("textbox");
    await expect(fields).toHaveCount(6);
    await expect(
      advanced.getByRole("textbox", {
        name: en["workbench.tools.offset"],
        exact: true,
      }),
    ).toHaveCSS("height", "28px");
    // 高级参数按可用宽度重排，直接检查渲染列数和六个输入框的边界。
    const layout = () =>
      fields.evaluateAll((nodes) => {
        const panel = nodes[0]!
          .closest('[role="tabpanel"]')!
          .getBoundingClientRect();
        const boxes = nodes.map((node) => node.getBoundingClientRect());
        return {
          columns: new Set(boxes.map((box) => Math.round(box.left))).size,
          fits: boxes.every(
            (box) =>
              box.height === 28 &&
              box.left >= panel.left &&
              box.right <= panel.right + 1,
          ),
        };
      });
    await expect
      .poll(layout)
      .toEqual({ columns: width === 480 ? 2 : 3, fits: true });
    expect(
      await dialog.evaluate((element) => {
        const body = element.querySelector(".workbench-dialog-body");
        const bounds = element.getBoundingClientRect();
        return (
          bounds.left >= 0 &&
          bounds.right <= window.innerWidth &&
          bounds.top >= 0 &&
          bounds.bottom <= window.innerHeight &&
          !!body &&
          body.scrollWidth <= body.clientWidth + 1
        );
      }),
    ).toBe(true);
    await expect(
      dialog.getByRole("button", { name: "Send file", exact: true }),
    ).toBeVisible();
    await dialog.screenshot({
      path: testInfo.outputPath("transfer-dialog.png"),
    });
    if (width === 480) {
      await page.setViewportSize({ width: 320, height });
      await expect.poll(layout).toEqual({ columns: 1, fits: true });
      await expect(
        dialog.getByRole("button", { name: "Send file", exact: true }),
      ).toBeVisible();
    }
  });
}

for (const { width, height, language, theme, t } of [
  { width: 410, height: 460, language: "zh", theme: "dark", t: zhCN },
  { width: 520, height: 560, language: "zh", theme: "light", t: zhCN },
  { width: 1240, height: 760, language: "en", theme: "light", t: en },
] as const) {
  test(`capture tools keep long filenames selectable and task details reachable at ${width}px`, async ({
    page,
  }, info) => {
    const name = `热循环设备-${"TemperatureCalibration-".repeat(7)}Pass3.swbc`;
    await page.setViewportSize({ width, height });
    const reference = {
      hostId: "workbench-gui-host",
      kind: "file",
      id: "capture-target",
      revision: "1",
    } as const;
    await seedWorkbenchFixture(page, {
      language,
      theme,
      // 末段恢复系统动画时，应用自身也必须允许菜单退场。
      motion: "full",
      captureTarget: {
        reference,
        name,
        length: "0",
        mime: "application/octet-stream",
      },
      captureRedactionPreview: { text: "token=[masked]\n", replacements: "1" },
      fileMetadata: {
        fileRef: reference,
        purpose: "capture_target",
        length: "0",
        fingerprint: "a".repeat(64),
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${t["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("button", {
        name: t["workbench.closeSession"],
        exact: true,
      }),
    ).toBeEnabled();
    const menu = page.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    const title = t["workbench.tools.captureTools"];
    const direct = page.getByRole("button", { name: title, exact: true });
    const opener = (await direct.isVisible()) ? direct : menu;
    if (opener === direct) await direct.click();
    else {
      await menu.press("ArrowDown");
      await page.getByRole("menuitem", { name: title, exact: true }).click();
    }
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    const browse = dialog.getByRole("button", {
      name: t["workbench.tools.selectTarget"],
      exact: true,
    });
    const filename = dialog.getByRole("textbox", {
      name: t["workbench.tools.recordingFile"],
      exact: true,
    });
    await expect(filename).toHaveAttribute(
      "placeholder",
      t["workbench.tools.selectTarget"],
    );
    await browse.click();
    await expect(filename).toHaveValue(name);
    await expect(browse).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(filename).toBeFocused();
    await filename.press("ControlOrMeta+a");
    expect(
      await filename.evaluate((node) => {
        if (!(node instanceof HTMLInputElement))
          throw new Error("Missing filename field");
        return node.value.slice(
          node.selectionStart ?? 0,
          node.selectionEnd ?? 0,
        );
      }),
    ).toBe(name);
    const writeMode = dialog.getByRole("combobox", {
      name: t["workbench.tools.writeMode"],
      exact: true,
    });
    expect(
      await filename.evaluate(
        (node) => node.parentElement?.getBoundingClientRect().height,
      ),
    ).toBe((await writeMode.boundingBox())?.height);
    const start = dialog.getByRole("button", {
      name: t["workbench.tools.startCapture"],
      exact: true,
    });
    await expect(start).toBeInViewport();
    expect(
      await dialog
        .locator(".workbench-dialog-body")
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await writeMode.focus();
    await dialog.screenshot({ path: info.outputPath("capture-file.png") });
    const playbackTab = dialog.getByRole("tab", {
      name: t["workbench.tools.playback"],
      exact: true,
    });
    await playbackTab.click();
    const playback = dialog.getByRole("tabpanel");
    await page.evaluate(
      ({ reference, name, verification }) => {
        window.workbenchFixture.captureVerification = verification;
        const file = (id: string, filename: string) => ({
          reference: { ...reference, id },
          name: filename,
          length: "0",
          mime: "application/octet-stream",
        });
        window.workbenchFixture.captureSources = [
          file("source-A", "first.swbc"),
          file("source-B", name),
        ];
        window.workbenchFixture.exportJsonlDestination = file(
          "output-A",
          "first.jsonl",
        );
      },
      { reference, name, verification },
    );
    const chooseSource = playback.getByRole("button", {
      name: t["workbench.tools.selectCapture"],
      exact: true,
    });
    const output = playback.getByRole("textbox", {
      name: t["workbench.tools.destinationFile"],
      exact: true,
    });
    const recover = playback.getByRole("button", {
      name: t["workbench.tools.recoverPrefix"],
      exact: true,
    });
    await expect(recover).toHaveCount(0);
    await chooseSource.click();
    await playback
      .getByRole("button", { name: t["workbench.tools.verify"], exact: true })
      .click();
    await expect(
      playback.getByText(t["workbench.tools.recoveryVolumeCorrupt"], {
        exact: false,
      }),
    ).toBeVisible();
    const verifyRow = playback.getByRole("group", {
      name: t["workbench.tools.verify"],
      exact: true,
    });
    const verdict = verifyRow.getByRole("status");
    await expect(verdict).toBeInViewport();
    await dialog.screenshot({ path: info.outputPath("capture-verdict.png") });
    await expect(verdict).toHaveText(
      [
        t["workbench.tools.containerIncomplete"],
        t["workbench.tools.sourceDiscontinuous"],
        t["workbench.tools.recoverable"],
      ].join(" · "),
    );
    await expect(recover).toBeDisabled();
    const selectRecovery = playback.getByRole("button", {
      name: t["workbench.tools.selectRecoveryTarget"],
      exact: true,
    });
    await selectRecovery.click();
    await expect(recover).toBeEnabled();
    await recover.focus();
    for (const key of [
      "workbench.tools.verifiedPrefix",
      "workbench.tools.recoveryFailedVolume",
    ] as const)
      await expect(
        playback.getByText(t[key], { exact: true }),
      ).toBeInViewport();
    await dialog.screenshot({
      path: info.outputPath("capture-recover-prefix.png"),
    });
    await playback
      .getByRole("button", {
        name: t["workbench.tools.selectJsonlTarget"],
        exact: true,
      })
      .click();
    await expect(output).toHaveValue("first.jsonl");
    const chooseOutput = playback.getByRole("button", {
      name: t["workbench.tools.selectJsonlTarget"],
      exact: true,
    });
    const recoveryPath = playback.getByRole("textbox", {
      name: t["workbench.tools.recoveryDestinationFile"],
      exact: true,
    });
    const pendingPicker =
      width === 410
        ? chooseSource
        : width === 520
          ? selectRecovery
          : chooseOutput;
    const hold = await holdNextFile(page, {
      reference: { ...reference, id: "obsolete" },
      name: "obsolete.swbc",
      length: "0",
      mime: "application/octet-stream",
    });
    await pendingPicker.press("Enter");
    await hold.started();
    await expect(pendingPicker).toBeFocused();
    await pendingPicker.press("Enter");
    await expect(recover).toBeDisabled();
    await dialog.screenshot({ path: info.outputPath("capture-picking.png") });
    if (width === 520) {
      const advanced = dialog.getByRole("tab", {
        name: t["workbench.tools.advanced"],
        exact: true,
      });
      await advanced.click();
      await expect(advanced).toBeFocused();
      await expect(
        dialog.getByRole("button", {
          name: t["workbench.tools.startCapture"],
          exact: true,
        }),
      ).toBeEnabled({ timeout: 2000 });
      await playbackTab.click();
    } else {
      const stop = dialog.getByRole("button", {
        name: t["workbench.stopWaiting"],
        exact: true,
      });
      await expect(stop).toBeInViewport({ ratio: 1, timeout: 2000 });
      await expect(stop).toHaveAccessibleDescription(
        (width === 410
          ? t["workbench.tools.selectCapture"]
          : t["workbench.tools.selectJsonlTarget"]) + "…",
      );
      await stop.press("Space");
      await expect(pendingPicker).toBeFocused();
    }
    await expect(recover).toBeEnabled();
    await hold.release();
    await expect(
      playback.getByRole("textbox", {
        name: t["workbench.tools.playbackFile"],
        exact: true,
      }),
    ).toHaveValue("first.swbc");
    await expect(recoveryPath).toHaveValue(name);
    await expect(output).toHaveValue("first.jsonl");
    await expect(recover).toBeEnabled();
    await dialog.screenshot({
      path: info.outputPath("capture-picked-stopped.png"),
    });
    await chooseSource.press("Enter");
    await expect(chooseSource).toBeFocused();
    await expect(verdict).toHaveCount(0);
    await expect(recover).toHaveCount(0);
    await expect(output).toHaveValue("");
    await expect(
      dialog.getByRole("button", {
        name: t["workbench.tools.exportText"],
        exact: true,
      }),
    ).toBeDisabled();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(({ actionId }) =>
          ["capture.export", "capture.recover", "replay.open"].includes(
            actionId,
          ),
        ),
      ),
    ).toHaveLength(0);
    const selectJsonl = playback.getByRole("button", {
      name: t["workbench.tools.selectJsonlTarget"],
      exact: true,
    });
    const submitExport = dialog.getByRole("button", {
      name: t["workbench.tools.exportText"],
      exact: true,
    });
    const completed = dialog.getByText(t["workbench.operation.succeeded"], {
      exact: true,
    });
    await selectJsonl.click();
    await expect(output).toHaveValue("first.jsonl");
    await submitExport.press("Enter");
    await expect(completed).toBeVisible();
    await page.evaluate(() => {
      const file = window.workbenchFixture.exportJsonlDestination;
      if (!file) throw new Error("Missing export target");
      window.workbenchFixture.exportJsonlDestination = {
        ...file,
        name: "second.jsonl",
        reference: { ...file.reference, id: "output-B" },
      };
    });
    await selectJsonl.click();
    await expect(output).toHaveValue("second.jsonl");
    await expect(completed).toHaveCount(0);
    await submitExport.click();
    await expect(completed).toBeInViewport();
    const exportReceipt = playback
      .getByRole("status")
      .filter({ hasText: "second.jsonl" });
    await expect(exportReceipt).toContainText(
      t["workbench.operation.succeeded"],
    );
    await expect(
      playback.getByText("first.jsonl", { exact: true }),
    ).toHaveCount(0);
    await dialog.screenshot({
      path: info.outputPath("capture-export-result.png"),
    });
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "capture.export")
          .map(({ params }) => params),
      ),
    ).toEqual(
      ["output-A", "output-B"].map((id) => ({
        captureRef: { ...reference, id: "source-B" },
        targetRef: { ...reference, id },
      })),
    );
    const format = playback.getByRole("combobox", {
      name: t["workbench.tools.exportFormat"],
      exact: true,
    });
    await format.press("ArrowDown");
    await page
      .getByRole("option", {
        name: t["workbench.tools.textLogFormat"],
        exact: true,
      })
      .click();
    await expect(completed).toHaveCount(0);
    const fileControl = playback.locator(".workbench-file-selection").first();
    const folder = fileControl.getByRole("button");
    const fileText = fileControl.getByRole("textbox");
    await expect(fileText).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(fileText).toHaveCSS("backdrop-filter", "none");
    const label = playback.getByText(t["workbench.tools.playbackFile"], {
      exact: true,
    });
    const encoding = playback.getByRole("combobox", {
      name: t["workbench.tools.textLogEncoding"],
    });
    const timestamp = playback.getByRole("combobox", {
      name: t["workbench.tools.textLogTimestamp"],
    });
    const direction = playback.getByRole("combobox", {
      name: t["workbench.tools.textLogDirection"],
    });
    for (const [select, optionName] of [
      [encoding, "ISO-8859-1"],
      [timestamp, t["workbench.tools.textLogSource"]],
      [direction, "RX"],
    ] as const) {
      await select.press("ArrowDown");
      await page.getByRole("option", { name: optionName, exact: true }).click();
    }
    const fields = await Promise.all(
      [fileControl, format, encoding, timestamp, direction].map((locator) =>
        locator.boundingBox(),
      ),
    );
    const [referenceBox, ...otherBoxes] = fields;
    const [labelBox, folderBox, folderGlyph, arrowGlyph] = await Promise.all([
      label.boundingBox(),
      folder.boundingBox(),
      folder.locator("svg").boundingBox(),
      format.locator("svg").boundingBox(),
    ]);
    if (!referenceBox || !labelBox || !folderBox || !folderGlyph || !arrowGlyph)
      throw new Error("Missing playback field bounds");
    expect(labelBox.x + labelBox.width).toBeLessThan(referenceBox.x);
    expect(
      Math.abs(
        labelBox.y +
          labelBox.height / 2 -
          (referenceBox.y + referenceBox.height / 2),
      ),
    ).toBeLessThan(2);
    for (const box of otherBoxes) {
      if (!box) throw new Error("Missing TXT option bounds");
      expect(box.x).toBe(referenceBox.x);
      expect(box.width).toBe(referenceBox.width);
      expect(box.height).toBe(referenceBox.height);
    }
    expect(
      referenceBox.x + referenceBox.width - folderBox.x - folderBox.width,
    ).toBeLessThanOrEqual(1.5);
    expect(
      Math.abs(
        folderGlyph.x +
          folderGlyph.width / 2 -
          arrowGlyph.x -
          arrowGlyph.width / 2,
      ),
    ).toBeLessThanOrEqual(0.5);
    await expect(folder).toHaveAttribute("data-variant", "ghost");
    await format.focus();
    await expect(
      dialog.getByRole("button", {
        name: t["workbench.tools.exportText"],
        exact: true,
      }),
    ).toBeInViewport();
    await dialog.screenshot({
      path: info.outputPath("capture-playback-txt.png"),
    });
    if (width === 520) {
      await page.setViewportSize({ width: 320, height });
      for (const field of [
        fileControl,
        format,
        encoding,
        timestamp,
        direction,
      ]) {
        await expect(field.locator("..")).toHaveCSS(
          "grid-template-columns",
          /^\d+(\.\d+)?px$/,
        );
      }
      await expect(folder).toBeInViewport();
      await dialog.screenshot({
        path: info.outputPath("capture-playback-txt-320.png"),
      });
      await page.setViewportSize({ width, height });
    }
    const verify = playback.getByRole("button", {
      name: t["workbench.tools.verify"],
      exact: true,
    });
    await verify.click();
    await selectRecovery.click();
    await expect(recover).toBeEnabled();
    await recover.focus();
    await expect(recover).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(selectRecovery).toBeDisabled();
    const retry = playback.getByRole("button", {
      name: t["workbench.tools.reverify"],
      exact: true,
    });
    await expect(retry).toBeEnabled();
    await expect(
      playback.getByRole("group", {
        name: t["workbench.tools.recoverPrefix"],
        exact: true,
      }),
    ).toBeFocused();
    await expect(playback.getByRole("alert")).toHaveText(
      t["nativeError.targetExists"],
    );
    await retry.focus();
    await expect(retry).toBeInViewport();
    await dialog.screenshot({
      path: info.outputPath("capture-recovery-retry.png"),
    });
    await page.evaluate(() => {
      const report = window.workbenchFixture.captureVerification;
      if (!report) throw new Error("Missing verification");
      window.workbenchFixture.captureVerification = {
        ...report,
        verificationId: "fresh-proof",
        containerComplete: true,
        volumeResults: [],
        unsettledOperations: [],
      };
    });
    await retry.press("Enter");
    await expect(retry).toHaveCount(0);
    await expect(verifyRow).toBeFocused();
    await expect(verdict).toHaveText(
      [
        t["workbench.tools.containerComplete"],
        t["workbench.tools.sourceDiscontinuous"],
        t["workbench.tools.recoverable"],
      ].join(" · "),
    );
    await expect(
      playback.getByText(t["workbench.tools.recoveryFailedVolume"]),
    ).toHaveCount(0);
    await dialog.screenshot({
      path: info.outputPath("capture-verdict-fresh.png"),
    });
    await expect(selectRecovery).toBeEnabled();
    await expect(
      playback.getByRole("textbox", {
        name: t["workbench.tools.recoveryDestinationFile"],
      }),
    ).toHaveValue("");
    await expect(recover).toBeDisabled();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "capture.recover")
          .map(({ params }) => params),
      ),
    ).toEqual([
      {
        verificationId: verification.verificationId,
        sourceFingerprint: verification.sourceFingerprint,
        targetRef: reference,
      },
    ]);
    await dialog
      .getByRole("tab", {
        name: t["workbench.tools.recording"],
        exact: true,
      })
      .click();
    const contentType = dialog.getByRole("combobox", {
      name: t["workbench.tools.captureContentType"],
    });
    await contentType.press("ArrowDown");
    await page
      .getByRole("option", {
        name: t["workbench.captureRedacted"],
        exact: true,
      })
      .click();
    await expect(start).toBeDisabled();
    await writeMode.press("ArrowDown");
    await page
      .getByRole("option", { name: t["workbench.tools.append"], exact: true })
      .click();
    await expect(filename).toHaveValue("");
    await expect(start).toBeDisabled();
    await browse.click();
    await expect(filename).toHaveValue(name);
    await expect
      .poll(() =>
        page.evaluate(
          () => window.workbenchFixture.filePickerCalls.at(-1)?.role,
        ),
      )
      .toBe("captureExistingTarget");
    const appendHint = dialog.getByText(
      t["workbench.tools.captureRedactedAppendHint"],
      { exact: true },
    );
    await expect(appendHint).toBeVisible();
    await appendHint.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("capture-append.png") });
    await expect(start).toBeDisabled();
    const expression = dialog.getByRole("textbox", {
      name: t["workbench.tools.redaction.pattern"],
      exact: true,
    });
    const replacement = dialog.getByRole("textbox", {
      name: t["workbench.tools.redaction.replacement"],
      exact: true,
    });
    const longPattern = "A".repeat(256) + "$";
    await expression.focus();
    await page.keyboard.insertText(longPattern);
    await expect(expression).toHaveValue(longPattern);
    await expect(expression).toHaveAccessibleDescription(/256/);
    await expect(start).toBeDisabled();
    await expression.fill("token=[^\\s]+");
    await replacement.focus();
    const longValue = "X".repeat(129);
    await page.keyboard.insertText(longValue);
    await expect(replacement).toHaveValue(longValue);
    await expect(replacement).toHaveAccessibleDescription(/128/);
    await expect(start).toBeDisabled();
    await replacement.fill("a\nb");
    await expect(replacement).toHaveValue("a\nb");
    await expect(start).toBeDisabled();
    await replacement.fill("隐".repeat(43));
    await expect(replacement).toHaveAccessibleDescription(/128/);
    await dialog.screenshot({
      path: info.outputPath("capture-rule-limit.png"),
    });
    await replacement.fill("token=[masked]");
    expect((await expression.boundingBox())?.height).toBe(
      (await contentType.boundingBox())?.height,
    );
    await dialog
      .getByRole("tab", {
        name: t["workbench.tools.redaction.preview"],
        exact: true,
      })
      .click();
    const sampleText = dialog.getByRole("textbox", {
      name: t["workbench.tools.redaction.sample"],
      exact: true,
    });
    const runPreview = dialog.getByRole("button", {
      name: t["workbench.tools.redaction.run"],
    });
    const original = await sampleText.inputValue();
    await sampleText.fill("中".repeat(2731));
    await expect(sampleText).toHaveAccessibleDescription(/8192/);
    await expect(runPreview).toBeDisabled();
    await expect(start).toBeEnabled();
    await sampleText.fill("s\n".repeat(64) + "z");
    await expect(sampleText).toHaveAccessibleDescription(/64/);
    await expect(runPreview).toBeDisabled();
    await sampleText.fill(original);
    await runPreview.click();
    await expect(dialog.locator(".workbench-redaction-output")).toHaveText(
      "token=[masked]",
    );
    expect(
      await dialog
        .locator(".workbench-redaction-layout")
        .evaluate(
          (node) =>
            getComputedStyle(node).gridTemplateColumns.split(" ").length,
        ),
    ).toBe(width === 1240 ? 2 : 1);
    if (width === 1240) {
      const sample = dialog.locator(".workbench-redaction-sample textarea");
      const output = dialog.locator(".workbench-redaction-output");
      const [sampleBox, outputBox] = await Promise.all([
        sample.boundingBox(),
        output.boundingBox(),
      ]);
      if (!sampleBox || !outputBox)
        throw new Error("Missing preview input or output");
      expect(Math.abs(sampleBox.y - outputBox.y)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(sampleBox.width - outputBox.width)).toBeLessThanOrEqual(
        0.5,
      );
    }
    await expect(start).toBeInViewport();
    await dialog.screenshot({ path: info.outputPath("capture-redaction.png") });
    const sampledAt = "2026-11-08T00:00:00Z";
    if (language === "en") {
      await page.evaluate((sampledAt) => {
        const native = Reflect.get(window, "__TAURI_INTERNALS__") as object;
        const invoke: unknown = Reflect.get(native, "invoke");
        if (typeof invoke !== "function")
          throw new Error("Missing native invoke");
        Reflect.set(
          native,
          "invoke",
          async (command: string, args: unknown) => {
            const reply = await Reflect.apply(invoke, native, [command, args]);
            if (command === "host_request" || command === "host_raw_request") {
              const task = (reply as { result?: { operation?: Operation } })
                ?.result?.operation;
              if (task?.operationId === "fixture-capture-start") {
                task.workerObservation = {
                  liveWorkers: "0",
                  peakWorkers: "3",
                  lastMemory: {
                    measuredWorkers: "2",
                    sampledAt,
                    v8HeapUsedBytes: "12500000",
                  },
                };
              }
            }
            return reply;
          },
        );
      }, sampledAt);
    }
    await start.click();
    await expect(
      dialog.getByText(t["workbench.operation.succeeded"], { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          window.workbenchFixture.invocations.find(
            ({ actionId }) => actionId === "capture.start",
          )?.params,
      ),
    ).toMatchObject({
      mode: "redacted",
      writeMode: "append",
      redactionRules: [
        { pattern: "token=[^\\s]+", replacement: "token=[masked]" },
      ],
    });
    await page.keyboard.press("Escape");
    const unsaved = page.getByRole("dialog", { name: t["lifecycle.title"] });
    await expect(
      unsaved.getByText(t["workbench.tools.captureDraft"], { exact: true }),
    ).toBeVisible();
    await expect(
      unsaved.getByRole("button", { name: t["lifecycle.save"], exact: true }),
    ).toHaveCount(0);
    await expect(
      unsaved.getByRole("button", { name: t["common.cancel"], exact: true }),
    ).toBeFocused();
    await unsaved.screenshot({
      path: info.outputPath("recording-options-close.png"),
    });
    await unsaved
      .getByRole("button", { name: t["lifecycle.discard"], exact: true })
      .click();
    await expect(opener).toBeFocused();

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.addStyleTag({
      content: `@keyframes test-workspace-menu-exit {
        from { opacity: 0.9; } to { opacity: 0; }
      }
      [data-slot="dropdown-menu-content"][data-state="closed"] {
        animation: test-workspace-menu-exit 700ms paused !important;
      }`,
    });
    const closingMenu = page.locator(
      '[data-slot="dropdown-menu-content"][data-state="closed"]',
    );
    await menu.press("ArrowDown");
    const taskTitle = t["workbench.tasks"];
    await page.getByRole("menuitem", { name: taskTitle, exact: true }).click();
    const tasks = page.getByRole("dialog", { name: taskTitle, exact: true });
    const header = tasks.locator(".workbench-operation-heading").filter({
      hasText: t["workbench.tools.startCapture"],
    });
    await expect(header).toBeVisible();
    const details = header.getByRole("button", {
      name: t["common.details"],
      exact: true,
    });
    const [taskName, state, evidence] = await Promise.all([
      header
        .getByText(t["workbench.tools.startCapture"], { exact: true })
        .boundingBox(),
      header
        .getByText(t["workbench.operation.succeeded"], { exact: true })
        .boundingBox(),
      details.boundingBox(),
    ]);
    if (!taskName || !state || !evidence)
      throw new Error("Missing task geometry");
    expect(evidence.x).toBeGreaterThan(taskName.x + taskName.width);
    expect(Math.abs(state.y - taskName.y)).toBeLessThan(2);
    expect(state.x).toBeGreaterThanOrEqual(taskName.x + taskName.width);
    expect(evidence.x).toBeGreaterThanOrEqual(state.x + state.width);
    await details.focus();
    await page.keyboard.press("Enter");
    const receipt = page.getByRole("dialog", {
      name: t["common.details"],
      exact: true,
    });
    await expect(closingMenu).toHaveCount(1);
    await expect(receipt).toContainText(t["workbench.operation.succeeded"]);
    await expect(receipt).not.toContainText("fixture-capture-start");
    await expect(receipt.locator("time").first()).toBeVisible();
    await expect(receipt).toBeFocused();
    await closingMenu.evaluate((node) => {
      const animation = node
        .getAnimations()
        .find(
          (item) =>
            item instanceof CSSAnimation &&
            item.animationName === "test-workspace-menu-exit",
        );
      if (!animation) throw new Error("Expected a paused menu exit animation");
      animation.finish();
    });
    await expect(closingMenu).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const workerFields = [
      [t["workbench.operation.liveWorkers"], "0"],
      [t["workbench.operation.peakWorkers"], "3"],
      [t["workbench.operation.heapSample"], "12.50 MB"],
      [t["workbench.operation.measuredWorkers"], "2"],
      [t["workbench.operation.sampledAt"], sampledAt],
    ] as const;
    for (const [label, value] of workerFields) {
      const term = receipt.getByText(label, { exact: true });
      if (language !== "en") {
        await expect(term).toHaveCount(0);
        continue;
      }
      await expect(term).toBeVisible();
      const detail = term.locator("xpath=following-sibling::dd");
      if (value === sampledAt)
        await expect(detail.locator("time")).toHaveAttribute(
          "datetime",
          sampledAt,
        );
      else await expect(detail).toHaveText(value);
    }
    if (language === "en")
      await receipt.screenshot({ path: info.outputPath("worker-details.png") });
    await expect(receipt).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(receipt).toBeHidden();
    await expect(details).toBeFocused();
    await tasks.screenshot({ path: info.outputPath("capture-task.png") });
    await page.keyboard.press("Escape");
    await expect(tasks).toBeHidden();
    await expect(menu).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
  });
}
