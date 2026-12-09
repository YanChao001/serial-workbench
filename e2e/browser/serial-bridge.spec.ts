/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import type { SerialBridgeState } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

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

    await page.evaluate(() => {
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
      native.invoke = async (command, args) => {
        if (command !== "host_manage_serial_bridge")
          return invoke(command, args);
        const params = args?.params;
        if (
          !params ||
          typeof params !== "object" ||
          !("kind" in params) ||
          !("target" in params)
        ) {
          throw new Error("Expected a target-bound bridge request");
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
    });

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
    await start.press("Enter");
    await expect(dialog.getByText("127.0.0.1:6101")).toBeVisible();
    await expect(dialog.getByText("internal-bridge-client")).toHaveCount(0);
    const stop = dialog.getByRole("button", { name: ui.stop });
    await expect(stop).toBeEnabled();
    expect(await dialog.boundingBox()).toEqual(initial);
    expect((await stop.boundingBox())?.y).toBe(initialButton?.y);
    await stop.press("Enter");
    await expect(start).toBeEnabled();
    expect(await dialog.boundingBox()).toEqual(initial);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
  });
}
