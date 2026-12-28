/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import type { SerialBridgeState, Target } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { releaseAfterChange, releaseAfterEdit } from "./schedule-activation";
import { networkCapabilities } from "./transport.fixture";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { auditAccessibility } from "./accessibility";
import { zhCN } from "../../src/i18n/zh-CN";

function interceptBridge(page: Page, messagePeer?: Target) {
  return page.evaluateHandle((peer) => {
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
    if (!native) throw new Error("Expected the native workbench fixture");
    const invoke = native.invoke.bind(native);
    let serialBridge: SerialBridgeState = { kind: "stopped" };
    const actions: unknown[] = [];
    const checks = {
      fail: false,
      actions,
      publish(next: SerialBridgeState) {
        serialBridge = next;
      },
    };
    native.invoke = async (command, args) => {
      if (command !== "host_manage_serial_bridge") return invoke(command, args);
      const params = args?.params;
      if (
        !params ||
        typeof params !== "object" ||
        !("kind" in params) ||
        !("target" in params)
      ) {
        throw new Error("Expected a target-bound bridge request");
      }
      if (params.kind === "status" && checks.fail) {
        throw { code: "HOST_BUSY", message: "Busy", retryable: true };
      }
      if (params.kind !== "status") actions.push(params);
      if (params.kind === "link" && peer) {
        serialBridge = { kind: "linked", peer, stopping: false };
      }
      if (params.kind === "start") {
        serialBridge = {
          kind: "listening",
          address: "127.0.0.1:7000",
          allowedPeers: [],
          allowWrite: false,
          peers: [
            {
              actorId: "internal-bridge-client",
              address: "127.0.0.1:6101",
              canWrite: false,
            },
          ],
        };
      }
      if (params.kind === "stop") serialBridge = { kind: "stopped" };
      return { target: params.target, serialBridge };
    };
    return checks;
  }, messagePeer);
}

async function openBridge(page: Page) {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "Test port",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  const bridge = await interceptBridge(page);
  await page
    .getByRole("button", { name: "Open Test port", exact: true })
    .click();
  await expect(page.locator(".workbench-device-action")).toBeEnabled();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Serial bridge" }).click();
  const dialog = page.getByRole("dialog", { name: "Serial bridge" });
  const toggle = dialog.getByRole("button", { name: /^(Start|Stop) bridge$/ });
  await expect(toggle).toBeEnabled();
  const change = (state: SerialBridgeState) =>
    bridge.evaluate((checks, next) => checks.publish(next), state);
  const actions = () => bridge.evaluate((checks) => checks.actions);
  return { dialog, toggle, change, actions };
}

const listening: SerialBridgeState = {
  kind: "listening",
  address: "127.0.0.1:7100",
  allowedPeers: [],
  allowWrite: false,
  peers: [],
};

for (const input of ["pointer", "Space"] as const) {
  test(`bridge never reverses a held ${input} action on a status refresh`, async ({
    page,
  }, info) => {
    const { dialog, toggle, change, actions } = await openBridge(page);
    await toggle.press("Enter");
    await expect(toggle).toHaveText("Stop bridge");
    await releaseAfterChange(page, toggle, input, async () => {
      await change({ kind: "stopped" });
      await expect(toggle).toHaveText("Start bridge");
    });
    await expect(
      dialog.getByText(
        "Bridge changed. Check the current action and try again.",
      ),
    ).toBeVisible();
    await dialog.screenshot({ path: info.outputPath("external-stop.png") });
    expect(await actions()).toHaveLength(1);
    await expect(toggle).toBeFocused();
    await releaseAfterChange(page, toggle, input, async () => {
      await change(listening);
      await expect(toggle).toHaveText("Stop bridge");
    });
    expect(await actions()).toHaveLength(1);
    await expect(toggle).toBeFocused();
    const address = dialog.getByRole("textbox", { name: "Listen address" });
    await releaseAfterChange(page, toggle, input, async () => {
      await change({ ...listening, address: "127.0.0.1:7200" });
      await expect(address).toHaveValue("127.0.0.1:7200");
    });
    expect(await actions()).toHaveLength(1);
    await releaseAfterChange(page, toggle, input, async () => {
      await change({
        ...listening,
        address: "127.0.0.1:7200",
        peers: [
          { actorId: "new-client", address: "127.0.0.1:6001", canWrite: false },
        ],
      });
      await expect(dialog.getByText("127.0.0.1:6001")).toBeVisible();
    });
    await expect(toggle).toHaveText("Start bridge");
    await expect(dialog.getByText(/Bridge changed/)).toHaveCount(0);
    expect(await actions()).toEqual([
      expect.objectContaining({ kind: "start" }),
      expect.objectContaining({ kind: "stop" }),
    ]);
  });
}

test("bridge write consent cannot follow a different allowlist during a press", async ({
  page,
}) => {
  const { dialog, actions } = await openBridge(page);
  const allowed = dialog.getByRole("textbox", { name: "Allowed IPs" });
  const grant = dialog.getByRole("checkbox", { name: "Allow clients to send" });
  await releaseAfterEdit(page, grant, allowed, "127.0.0.1");
  await expect(grant).not.toBeChecked({ timeout: 1500 });
  await expect(allowed).toBeFocused();
  expect(await actions()).toEqual([]);
  await grant.press("Space");
  await expect(grant).toBeChecked();
});

test("bridge never starts with an address, allowlist or write grant changed after pressing", async ({
  page,
}) => {
  const { dialog, toggle, actions } = await openBridge(page);
  const address = dialog.getByRole("textbox", { name: "Listen address" });
  const allowed = dialog.getByRole("textbox", { name: "Allowed IPs" });
  const grant = dialog.getByRole("checkbox", { name: "Allow clients to send" });
  await releaseAfterEdit(page, toggle, address, "127.0.0.1:7200");
  await expect(dialog.getByRole("status")).toHaveText("Stopped", {
    timeout: 1500,
  });
  expect(await actions()).toEqual([]);
  await expect(address).toBeFocused();
  await releaseAfterEdit(page, toggle, allowed, "127.0.0.1");
  expect(await actions()).toEqual([]);
  await releaseAfterChange(page, toggle, "pointer", async () => {
    await page.keyboard.press("Shift+Tab");
    await expect(grant).toBeFocused();
    await page.keyboard.press("Space");
    await expect(grant).toBeChecked();
  });
  expect(await actions()).toEqual([]);
  await expect(grant).toBeFocused();
  await toggle.press("Enter");
  await expect(toggle).toHaveText("Stop bridge");
  expect(await actions()).toEqual([
    expect.objectContaining({
      kind: "start",
      address: "127.0.0.1:7200",
      allowedPeers: ["127.0.0.1"],
      allowWrite: true,
    }),
  ]);
});

for (const ui of [
  {
    language: "en",
    theme: "dark",
    width: 1100,
    open: "Open COM7",
    menu: "Workspace menu",
    title: "Serial bridge",
    start: "Start bridge",
    stop: "Stop bridge",
    stopped: "Stopped",
    unknown: "Status unknown",
    failed: "Earlier status check failed",
    dismiss: "Dismiss notice",
  },
  {
    language: "zh",
    theme: "light",
    width: 420,
    open: "打开 COM7",
    menu: "工作区菜单",
    title: "串口网络桥",
    start: "启动",
    stop: "停止",
    stopped: "已停止",
    unknown: "状态待核实",
    failed: "此前查询失败",
    dismiss: "关闭提示",
  },
] as const) {
  test(`serial bridge keeps its dialog and controls fixed in ${ui.language} at ${ui.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: ui.width, height: 620 });
    await seedWorkbenchFixture(page, {
      language: ui.language,
      theme: ui.theme,
      device: {
        deviceId: "device",
        hostId: "workbench-gui-host",
        systemName: "COM7",
        fingerprint: { transport: "serial", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    });
    await page.goto("./#/");

    const statusChecks = await interceptBridge(page);
    const failStatus = (fail: boolean) =>
      statusChecks.evaluate((checks, value) => {
        checks.fail = value;
      }, fail);

    const menu = page.getByRole("button", { name: ui.menu, exact: true });
    await menu.click();
    await expect(page.getByRole("menuitem", { name: ui.title })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: ui.open, exact: true }).click();
    await expect(page.locator(".workbench-device-action")).toBeEnabled();
    await menu.click();
    await page.getByRole("menuitem", { name: ui.title }).click();

    const dialog = page.getByRole("dialog", { name: ui.title });
    const start = dialog.getByRole("button", { name: ui.start });
    await expect(start).toBeEnabled();
    const initial = await dialog.boundingBox();
    const initialButton = await start.boundingBox();
    await start.focus();
    await page.keyboard.down("Enter");
    await expect(dialog.getByText("127.0.0.1:6101")).toBeVisible();
    await expect(dialog.getByText("internal-bridge-client")).toHaveCount(0);
    const stop = dialog.getByRole("button", { name: ui.stop });
    await expect(stop).toBeEnabled();
    await expect(stop).toBeFocused();
    await expect(
      dialog.getByText(ui.language === "en" ? "Loopback only" : "仅本机回环"),
    ).toBeInViewport();
    await expect(dialog.getByPlaceholder(/192\.168/)).toHaveCount(0);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(
      await statusChecks.evaluate((checks) => checks.actions),
    ).toHaveLength(1);
    await dialog.screenshot({
      path: test.info().outputPath("bridge-listening.png"),
    });
    expect(await dialog.boundingBox()).toEqual(initial);
    expect(await stop.boundingBox()).toEqual(initialButton);
    await page.keyboard.down("Enter");
    await expect(start).toBeEnabled();
    await expect(start).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(
      await statusChecks.evaluate((checks) => checks.actions),
    ).toHaveLength(2);
    await expect(start).toBeEnabled();
    expect(await dialog.boundingBox()).toEqual(initial);

    const status = dialog.getByRole("status");
    const notice = dialog.getByRole("alert");
    await failStatus(true);
    await expect(status).toHaveText(ui.unknown);
    await expect(start).toBeDisabled();
    await failStatus(false);
    await expect(start).toBeEnabled();
    await expect(status).toHaveText(ui.stopped);
    await expect(notice).toContainText(ui.failed);
    await expect(
      dialog.getByText(/Read-only by default|默认只读/),
    ).toBeInViewport({ ratio: 1 });
    await expect(notice).toBeInViewport({ ratio: 1 });
    const dismiss = dialog.getByRole("button", { name: ui.dismiss });
    await expect(dismiss).toBeInViewport({ ratio: 1 });
    expect(await start.boundingBox()).toEqual(initialButton);
    await dialog.screenshot({
      path: test.info().outputPath("bridge-status.png"),
    });
    await dismiss.click();
    await expect(status).toBeFocused();
    await expect(notice).toHaveCount(0);

    await start.press("Enter");
    await expect(dialog.getByText("127.0.0.1:6101")).toBeVisible();
    await failStatus(true);
    await expect(status).toHaveText(ui.unknown);
    await expect(stop).toBeEnabled();
    await expect(dialog.getByText("127.0.0.1:6101")).toHaveCount(0);
    await expect(
      dialog.getByText(/Last known target|上次确认的目标/),
    ).toBeInViewport();
    await dialog.screenshot({
      path: test.info().outputPath("bridge-unknown.png"),
    });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await stop.press("Enter");
    await expect(start).toBeVisible();
    await failStatus(false);
    await expect(start).toBeEnabled();
    await expect(status).toHaveText(ui.stopped);
    await statusChecks.dispose();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
  });
}

test("message bridge explains a restricted source separately from missing destinations", async ({
  page,
}, info) => {
  const capabilities = {
    ...networkCapabilities,
    semantics: "message",
  } as const;
  await page.setViewportSize({ width: 420, height: 620 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "light",
    watchSessionChanges: true,
    device: {
      deviceId: "device",
      hostId: "workbench-gui-host",
      systemName: "Message peer",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities,
    },
    openedCapabilities: capabilities,
  });
  await page.goto("./#/");
  const bridge = await interceptBridge(page);
  await page
    .getByRole("button", { name: "打开 Message peer", exact: true })
    .click();
  await expect(page.locator(".workbench-device-action")).toBeEnabled();
  await page.getByRole("button", { name: "工作区菜单", exact: true }).click();
  await page.getByRole("menuitem", { name: "串口网络桥" }).click();
  const dialog = page.getByRole("dialog", { name: "串口网络桥" });
  const destination = dialog.getByRole("combobox", { name: "桥接到" });
  const start = dialog.getByRole("button", { name: "启动", exact: true });
  await expect(destination).toBeDisabled();
  await expect(dialog.getByText(zhCN["serialBridge.needStream"])).toBeVisible();
  await publishSessionChange(page, 2, { capabilities, readOnly: true });
  await expect(dialog.getByText(zhCN["serialBridge.needStream"])).toHaveCount(
    0,
  );
  await dialog.screenshot({ path: info.outputPath("bridge-restricted.png") });
  await expect(destination).toHaveAccessibleDescription(/当前会话.*只读/);
  await destination.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(destination).toBeFocused();
  await expect(start).toBeDisabled();
  await auditAccessibility(page, info, "bridge-readonly");
  await publishSessionChange(page, 3, { capabilities });
  await expect(destination).toHaveAccessibleDescription(
    zhCN["serialBridge.needStream"],
  );
  await expect(start).toBeDisabled();
  expect(await bridge.evaluate((checks) => checks.actions)).toEqual([]);
  await bridge.dispose();
});

test("linking a serial port to a message session requires fresh confirmation", async ({
  page,
}, info) => {
  const hostId = "workbench-gui-host";
  const message = { ...networkCapabilities, semantics: "message" } as const;
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    device: {
      deviceId: "device",
      hostId,
      systemName: "Message peer",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: message,
    },
    openedCapabilities: message,
    secondDevice: {
      deviceId: "serial-device",
      hostId,
      systemName: "COM7",
      fingerprint: { transport: "serial", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  const endpoint = (id: string) => ({
    hostId,
    kind: "session",
    id,
    sessionId: id,
    sessionEpoch: "1",
  });
  const bridge = await interceptBridge(page, endpoint("session"));
  const actions = () => bridge.evaluate((checks) => checks.actions);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Open Message peer").click();
  await page.getByRole("combobox", { name: "Choose device" }).click();
  await page.getByRole("option", { name: "COM7" }).click();
  await button("Open COM7").click();
  await expect(page.locator(".workbench-device-action")).toBeEnabled();
  await button("Workspace menu").click();
  await page.getByRole("menuitem", { name: "Serial bridge" }).click();

  const dialog = page.getByRole("dialog", { name: "Serial bridge" });
  const serial = "COM7 · second-session · 115200 / 8N1";
  const destination = dialog.getByRole("combobox", { name: "Destination" });
  const peer = "Message peer · session";
  await destination.click();
  await page.getByRole("option", { name: peer, exact: true }).click();
  await expect(dialog.getByText(serial, { exact: true })).toBeVisible();
  await expect(destination).toHaveText(peer);
  const confirm = dialog.getByRole("checkbox", { name: /I confirm/ });
  const start = dialog.getByRole("button", { name: "Start bridge" });
  await expect(confirm).not.toBeChecked();
  await expect(start).toBeDisabled();
  await confirm.check();
  await expect(start).toBeEnabled();
  expect(await actions()).toEqual([]);
  await publishSessionChange(page, 2, {
    capabilities: message,
    readOnly: true,
  });
  await expect(start).toBeDisabled();
  await expect(confirm).toBeDisabled();
  await expect(confirm).not.toBeChecked();
  await dialog.screenshot({
    path: info.outputPath("bridge-peer-readonly.png"),
  });
  await expect(destination).toHaveText(peer);
  await expect(destination).toHaveAccessibleDescription(
    /Destination.*Read only/,
  );
  await destination.press("Enter");
  await expect(
    page.getByRole("option", { name: peer, exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(destination).toBeFocused();
  await publishSessionChange(page, 3, { capabilities: message });
  await expect(confirm).toBeEnabled();
  await expect(confirm).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(await actions()).toEqual([]);
  await confirm.check();
  await expect(start).toBeEnabled();
  await destination.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await publishSessionChange(page, 4, {
    capabilities: message,
    deviceId: "new-device",
  });
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(destination).toBeFocused();
  await expect(destination).toHaveAccessibleDescription(/destination changed/i);
  await expect(confirm).toBeDisabled();
  await publishSessionChange(page, 5, { capabilities: message });
  await expect(destination).toHaveText("Choose a session");
  await expect(start).toBeDisabled();
  await expect(confirm).toBeDisabled();
  expect(await actions()).toEqual([]);
  await destination.press("Enter");
  await page.getByRole("option", { name: peer, exact: true }).press("Enter");
  await expect(confirm).not.toBeChecked();
  await expect(start).toBeDisabled();
  await confirm.check();
  await expect(start).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("bridge-confirmation.png") });
  await start.click();
  const status = dialog.getByRole("status");
  await expect(status).toHaveText("Forwarding both ways");
  const target = endpoint("second-session");
  const link = { kind: "link", target, peer: endpoint("session") };
  expect(await actions()).toEqual([link]);
  await dialog.getByRole("button", { name: "Stop bridge" }).click();
  await expect(status).toHaveText("Stopped");
  await expect(confirm).toBeEnabled();
  await expect(confirm).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(await actions()).toEqual([link, { kind: "stop", target }]);
  await bridge.dispose();
});
