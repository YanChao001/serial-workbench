import { expect, test, type Page } from "@playwright/test";
import type {
  Operation,
  Target,
  UsbDfuFlashParams,
  UsbDfuProfileList,
  UsbDfuTarget,
} from "@serial-workbench/contracts";
import manifest from "../../packages/plugin-sdk/examples/reference-dfu-util/manifest.json" with { type: "json" };
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import {
  firmwareMetadata,
  rejectSplitAddress,
  checkReadbackReceipt,
} from "./firmware-receipt.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

const hostId = "workbench-gui-host";
const managedProbe = manifest.contributes.usbDfuProbes[0]!;
const profile = {
  probe: {
    packageId: manifest.id,
    expectedInstallRevision: "9",
    archiveSha256: "e".repeat(64),
    toolId: managedProbe.toolId,
    probeId: managedProbe.id,
  },
  profile: managedProbe.flash,
  displayName: manifest.displayName,
  toolVersion: "0.11",
  source: "dfu-fixture",
  licenses: ["GPL-2.0-or-later"],
};
const other = {
  ...profile,
  displayName: "Second DFU fixture",
  probe: {
    ...profile.probe,
    packageId: "swb.test.usb-dfu",
    probeId: "swb.test.usb-dfu.flash",
  },
};
const device: UsbDfuTarget = {
  vendorId: 1155,
  productId: 57105,
  deviceRelease: 8704,
  deviceAddress: 15,
  configuration: 1,
  interface: 0,
  path: "1-3.6",
  alternateSetting: 0,
  alternateName: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg",
  serialNumber: "306E2D5E3137",
};

async function openFirmware(
  page: Page,
  label: (zh: string, en: string) => string,
) {
  const menu = page.getByRole("button", {
    name: label("工作区菜单", "Workspace menu"),
  });
  await menu.press("ArrowDown");
  const title = label("文件传输", "File transfer");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  const tab = label("固件", "Firmware");
  await dialog.getByRole("tab", { name: tab }).click();
  return dialog.getByRole("tabpanel", { name: tab });
}

test("USB DFU preserves tool identity on reorder and requires reselection after removal", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  const tools = [profile, { ...other, displayName: profile.displayName }];
  const fixture = await page.evaluateHandle((tools) => {
    const api = Reflect.get(window, "__TAURI_INTERNALS__") as {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
    };
    const original = api.invoke.bind(api);
    const scans: unknown[] = [];
    const state = { tools, scans };
    api.invoke = async (command, args) => {
      if (command === "host_usb_dfu_profiles")
        return { profiles: [...state.tools] };
      if (command === "host_usb_dfu_targets") {
        scans.push(args?.params);
        return { installRevision: "9", targets: [], inaccessible: false };
      }
      return original(command, args);
    };
    return state;
  }, tools);
  const panel = await openFirmware(page, (_, english) => english);
  const tool = panel.getByRole("combobox", { name: "Flash tool" });
  const scan = panel.getByRole("button", { name: "Scan USB" });
  const refresh = panel.getByRole("button", { name: "Refresh", exact: true });
  const name = `${profile.displayName} ${profile.toolVersion}`;
  const prefix = name + " · ";
  const first = prefix + "swb.reference.dfu-util / stm32-rom";
  const second = prefix + "swb.test.usb-dfu / flash";
  async function reorder(expected: string[]) {
    await fixture.evaluate((state) => {
      state.tools.reverse();
    });
    await refresh.click();
    await tool.click();
    await expect(page.getByRole("option")).toHaveText(expected);
    await page.keyboard.press("Escape");
    await expect(tool).toBeFocused();
  }

  async function expectTool(label: string) {
    await expect(tool).toHaveText(name);
    await expect(tool).toHaveAttribute("title", label);
    await expect(tool).toHaveAccessibleDescription(label.slice(prefix.length));
    await expect(
      panel.getByText(label.slice(prefix.length), { exact: true }),
    ).toBeVisible();
  }
  await expectTool(first);
  await page.setViewportSize({ width: 375, height: 640 });
  const selected = tool.locator('[data-slot="select-value"]');
  expect(
    await selected.evaluate(
      (element) =>
        element.scrollWidth <= element.clientWidth + 1 &&
        element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
  await panel.screenshot({ path: info.outputPath("dfu-selected-tool.png") });
  await page.setViewportSize({ width: 1280, height: 720 });
  await reorder([second, first]);
  await expectTool(first);
  await tool.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.screenshot({ path: info.outputPath("dfu-matching-tools.png") });
  await page.getByRole("option", { name: second, exact: true }).click();
  await expectTool(second);
  await reorder([first, second]);
  await expectTool(second);

  await fixture.evaluate((state) => {
    state.tools.pop();
  });
  await refresh.click();
  const warning = panel.getByRole("status").filter({
    hasText: en["workbench.firmware.reselect"],
  });
  await expect(warning).toBeVisible();
  await expect(tool).toHaveText("—");
  await expect(scan).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("dfu-reselect.png") });
  await tool.click();
  await page.getByRole("option", { name: profile.displayName }).click();
  await expect(warning).toHaveCount(0);
  await expect(scan).toBeEnabled();
  expect(await fixture.evaluate((state) => state.scans)).toEqual([]);
  await scan.click();
  await expect
    .poll(() => fixture.evaluate((state) => state.scans))
    .toEqual([profile.probe]);
  await fixture.evaluate((state) => {
    const original = state.tools[0]!;
    state.tools[0] = {
      ...original,
      probe: { ...original.probe, archiveSha256: "a".repeat(64) },
    };
  });
  await refresh.press("Enter");
  await expect(warning).toBeVisible();
  await expect(refresh).toBeFocused();
  await expect(scan).toHaveCount(0);
  expect(await fixture.evaluate((state) => state.scans)).toEqual([
    profile.probe,
  ]);
  await tool.click();
  await page.getByRole("option", { name: profile.displayName }).click();
  await scan.click();
  await expect
    .poll(() => fixture.evaluate((state) => state.scans))
    .toEqual([
      profile.probe,
      { ...profile.probe, archiveSha256: "a".repeat(64) },
    ]);
  await fixture.dispose();
});

for (const terminal of [
  "succeeded",
  "cancelled",
  "unknown",
  "failed",
] as const) {
  const narrow = terminal === "cancelled";
  test(
    terminal === "failed"
      ? "USB DFU reports a readback mismatch despite two zero exit codes"
      : terminal === "unknown"
        ? "USB DFU keeps the USB device reserved when tool exit is unconfirmed"
        : narrow
          ? "USB DFU cancels on a narrow layout and discards late scans"
          : "USB DFU confirms a nonuniform erase range without opening a serial port",
    async ({ page }, info) => {
      const label = (zh: string, en: string) => (narrow ? zh : en);
      const file = {
        reference: {
          hostId,
          kind: "file" as const,
          id: "dfu-firmware",
          revision: "1",
        },
        name: label(
          "固件_长文件名验证工作台窄窗换行且确认范围完整显示.bin",
          "board-release.bin",
        ),
        mime: "application/octet-stream",
        length: "65537",
      };
      await page.setViewportSize(
        narrow ? { width: 420, height: 690 } : { width: 1160, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        language: narrow ? "zh" : "en",
        theme: narrow ? "dark" : "light",
        sidebarCollapsed: true,
        transferSource: file,
        fileMetadata: firmwareMetadata(file),
      });
      await page.goto("./#/");
      await page.evaluate(
        ({ profiles, device, narrow, terminal, initialJson, expectedHost }) => {
          const initial = JSON.parse(initialJson) as Operation;
          const api = Reflect.get(window, "__TAURI_INTERNALS__") as {
            invoke(
              command: string,
              args?: Record<string, unknown>,
            ): Promise<unknown>;
          };
          const original = api.invoke.bind(api);
          const check = (ok: boolean) => {
            if (!ok) throw new Error("Incorrect USB DFU Host scope");
          };
          const fixture = {
            scans: 0,
            starts: 0,
            cancels: 0,
            finish: false,
            submitted: undefined as Record<string, unknown> | undefined,
            releaseScan: undefined as (() => void) | undefined,
            holdPick: false,
            releasePick: undefined as (() => void) | undefined,
          };
          Reflect.set(window, "usbDfuFixture", fixture);
          let submitted: UsbDfuFlashParams | undefined;
          let admitted: Operation | undefined;
          function checkHost(args: Record<string, unknown>) {
            const target = args.target as Target;
            check(
              args.generation === "1" &&
                target.kind === "host" &&
                target.hostId === expectedHost &&
                target.id === target.hostId &&
                target.sessionEpoch === undefined,
            );
          }
          api.invoke = async (command, args = {}) => {
            if (command === "choose_file_resource" && fixture.holdPick) {
              fixture.holdPick = false;
              const result = await original(command, args);
              await new Promise<void>((resolve) => {
                fixture.releasePick = resolve;
              });
              return result;
            }
            if (command === "host_usb_dfu_profiles") {
              checkHost(args);
              return profiles;
            }
            if (command === "host_usb_dfu_targets") {
              checkHost(args);
              fixture.scans++;
              const request = fixture.scans;
              if (request === 1 && (narrow || terminal === "unknown"))
                await new Promise<void>((resolve) => {
                  fixture.releaseScan = resolve;
                });
              return {
                installRevision: "9",
                targets:
                  request === 1 && !narrow
                    ? []
                    : [
                        ...(request > 1 && terminal !== "unknown"
                          ? [{ ...device, path: "1-3.5", deviceAddress: 14 }]
                          : []),
                        request === 1
                          ? { ...device, serialNumber: "OLD-SCAN" }
                          : device,
                      ],
                inaccessible: request === 1 && !narrow,
              };
            }
            if (command === "host_start_usb_dfu") {
              checkHost(args);
              fixture.starts++;
              fixture.submitted = args;
              submitted = args.params as UsbDfuFlashParams;
              admitted = {
                ...initial,
                actionId: "usb.dfuFlash",
                target: args.target as Target,
                executionHostId: expectedHost,
                requestId: String(args.requestId),
                state: "queued",
              };
              if (!narrow)
                throw {
                  code: "IPC_DISCONNECTED",
                  message: "Reply dropped",
                  retryable: true,
                };
              return admitted;
            }
            if (command === "host_firmware_operation") {
              checkHost(args);
              if (!admitted || !submitted) return null;
              check(args.requestId === admitted.requestId);
              if (args.cancel === true) fixture.cancels++;
              if (!fixture.finish)
                return {
                  ...admitted,
                  state: fixture.cancels ? "cancel_requested" : "running",
                  progress: { completed: "83", total: "100", unit: "percent" },
                };
              return {
                ...admitted,
                state: terminal,
                ...(terminal === "failed" && {
                  error: {
                    code: "TOOL_WRITE_UNVERIFIED",
                    message: "The USB DFU readback does not match the firmware",
                    retryable: false,
                  },
                }),
                result: {
                  kind: "usb_dfu_flash",
                  value: {
                    ...submitted,
                    firmwareSha256: "a".repeat(64),
                    writeStarted: true,
                    ...(!narrow && {
                      writeExitCode: 0,
                      readbackExitCode: 0,
                      readbackSha256: (terminal === "failed"
                        ? "b"
                        : "a"
                      ).repeat(64),
                    }),
                    writeVerified:
                      terminal === "succeeded" || terminal === "unknown",
                    deviceRevalidated: terminal === "succeeded",
                    ownershipUnconfirmed: terminal === "unknown",
                  },
                },
              };
            }
            if (
              command === "host_firmware_recipes" ||
              command === "host_start_firmware"
            )
              throw new Error("USB DFU should not require an open session");
            return original(command, args);
          };
        },
        {
          profiles: { profiles: [profile, other] } satisfies UsbDfuProfileList,
          device,
          narrow,
          terminal,
          initialJson: JSON.stringify(operation("usb-dfu-receipt")),
          expectedHost: hostId,
        },
      );
      const panel = await openFirmware(page, label);
      const scan = panel.getByRole("button", {
        name: label("扫描 USB", "Scan USB"),
      });
      const target = panel.getByRole("combobox", {
        name: label("USB 目标", "USB target"),
      });
      const choose = panel.getByRole("button", {
        name: label("选择固件", "Choose firmware"),
      });
      const reviewName = label("确认烧录", "Review flash");
      const review = panel.getByRole("button", { name: reviewName });
      const startAddress = panel.getByRole("textbox", {
        name: label("起始地址", "Start address"),
      });
      const filename = panel.getByRole("textbox", {
        name: label("固件文件", "Firmware file"),
      });
      async function stageImage() {
        await choose.click();
        await expect(filename).toHaveValue(file.name);
        await startAddress.fill("0x08004000");
        await expect(review).toBeEnabled();
      }
      async function expectFreshTarget() {
        await expect(filename).toHaveValue("");
        await expect(startAddress).toHaveValue("0x08000000");
        await expect(review).toBeDisabled();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "usbDfuFixture").starts,
          ),
        ).toBe(0);
      }
      await expect(target).toBeDisabled();
      await scan.press("Enter");
      if (narrow) {
        await expect(panel.getByText("正在扫描 USB…")).toBeVisible();
        await expect(scan).toBeFocused({ timeout: 1500 });
        await expect(scan).toBeDisabled();
        await expect(scan).toHaveAttribute("aria-busy", "true");
        await page.keyboard.press("Enter");
        await expect(target).toBeDisabled();
        expect(
          await page.evaluate(() => Reflect.get(window, "usbDfuFixture").scans),
        ).toBe(1);
        await panel.screenshot({ path: info.outputPath("dfu-scanning.png") });
        await panel.getByRole("combobox", { name: "烧录工具" }).click();
        await page
          .getByRole("option", { name: "Second DFU fixture 0.11" })
          .click();
      } else if (terminal === "unknown") {
        const stop = panel.getByRole("button", {
          name: "Stop waiting",
          exact: true,
        });
        await expect(stop).toHaveAccessibleDescription(/Scanning USB/, {
          timeout: 2000,
        });
        await expect(scan).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(stop).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(scan).toBeFocused();
        await expect(scan).toBeEnabled();
        await expect(target).toBeDisabled();
        await expect(panel.getByText(/Stopped waiting/)).toBeVisible();
        await panel.screenshot({
          path: info.outputPath("dfu-wait-stopped.png"),
        });
        expect(
          await page.evaluate(() => Reflect.get(window, "usbDfuFixture").scans),
        ).toBe(1);
      } else {
        await expect(
          panel.getByText(/Some DFU devices could not be opened/),
        ).toBeVisible();
      }
      await scan.focus();
      await page.keyboard.down("Enter");
      await expect(target).toBeEnabled();
      await expect(scan).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      expect(
        await page.evaluate(() => Reflect.get(window, "usbDfuFixture").scans),
      ).toBe(2);
      if (narrow || terminal === "unknown")
        await page.evaluate(() =>
          Reflect.get(window, "usbDfuFixture").releaseScan(),
        );
      await expect(choose).toHaveCount(0);
      await target.click();
      const shared = terminal !== "unknown";
      const peer = page.getByRole("option", {
        name: "0483:DF11 · 1-3.5 · 306E2D5E3137",
      });
      await expect(page.getByRole("option")).toHaveCount(shared ? 2 : 1);
      if (shared) {
        await peer.click();
        await expect(
          panel.getByText(/1-3\.5 · (设备地址|Address) 14/),
        ).toBeVisible();
        if (terminal === "succeeded") await stageImage();
        await target.click();
      }
      const usbTarget = "0483:DF11 · 1-3.6 · 306E2D5E3137";
      const board = page.getByRole("option", { name: usbTarget });
      await board.click();
      if (terminal === "succeeded") {
        await expectFreshTarget();
        await stageImage();
        await scan.click();
        await expect(choose).toHaveCount(0);
        await target.click();
        await board.click();
        await expectFreshTarget();

        await page.evaluate(() => {
          Reflect.get(window, "usbDfuFixture").holdPick = true;
        });
        await choose.click();
        await expect(choose).toBeDisabled();
        await target.click();
        await peer.click();
        await expect(choose).toBeEnabled({ timeout: 2000 });
        await expectFreshTarget();
        await page.evaluate(() =>
          Reflect.get(window, "usbDfuFixture").releasePick(),
        );
        await expect(choose).toBeEnabled();
        await expectFreshTarget();
        await target.click();
        await board.click();
        await expectFreshTarget();
      }
      const location = /1-3\.6 · (设备地址|Address) 15.*Internal Flash/;
      const warning =
        /多台设备共用此序列号|Multiple devices share this serial number/;
      await expect(panel.getByText(location)).toBeVisible();
      await expect(panel.getByText(warning)).toHaveCount(shared ? 1 : 0);
      await panel
        .getByText(label("DFU 存储区描述符", "DFU memory descriptor"))
        .click();
      await expect(
        panel.locator("code").filter({ hasText: "@Internal Flash" }),
      ).toHaveText(device.alternateName);
      await choose.click();
      const range = "[0x08000000, 0x08020000)";
      await startAddress.fill("0x08000001");
      await expect(review).toBeDisabled();
      await rejectSplitAddress(startAddress, review, "0x08000000");
      await startAddress.fill("0x08000000");
      await expect(panel.getByText(range, { exact: true })).toBeVisible();
      await review.click();
      const confirm = page.getByRole("dialog", { name: reviewName });
      await expect(
        confirm.getByText(firmwareMetadata(file).fingerprint, { exact: true }),
      ).toBeHidden();
      await expect(confirm.locator("details code")).toHaveText(
        firmwareMetadata(file).fingerprint,
      );
      await expect(
        confirm.getByRole("button", {
          name: label("取消", "Cancel"),
          exact: true,
        }),
      ).toBeFocused();
      await expect(confirm.getByText(range, { exact: true })).toBeVisible();
      await expect(confirm).toHaveAccessibleDescription(location);
      await expect(confirm.getByText(warning)).toHaveCount(shared ? 1 : 0);
      await expect(confirm.getByText(/1-3\.5/)).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("dfu-confirmation.png") });
      await page.keyboard.press("Escape");
      await expect(review).toBeFocused();
      await expect
        .poll(() =>
          page.evaluate(() => Reflect.get(window, "usbDfuFixture").starts),
        )
        .toBe(0);
      const start = confirm.getByRole("button", {
        name: label("开始烧录", "Start flash"),
      });
      if (terminal === "succeeded" || narrow) {
        await page.keyboard.down("Enter");
        const cancel = confirm.getByRole("button", {
          name: label("取消", "Cancel"),
          exact: true,
        });
        await expect(cancel).toBeFocused();
        await page.keyboard.down("Enter");
        await expect(cancel).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(start).toBeFocused();
        // 打开确认框的回车仍未松开，不能代替新的烧录确认。
        await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
        await expect(start).toBeFocused();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "usbDfuFixture").starts,
          ),
        ).toBe(0);
        await page.keyboard.press("Enter");
      } else {
        await review.click();
        await start.click();
      }
      await expect(
        panel.getByText(label("正在烧录 83%", "Flashing 83%"), { exact: true }),
      ).toBeVisible();
      await expect(panel.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "83",
      );
      const submitted = await page.evaluate(
        () => Reflect.get(window, "usbDfuFixture").submitted,
      );
      expect(submitted).toMatchObject({
        generation: "1",
        target: { hostId, id: hostId, kind: "host" },
        params: {
          sourceRef: file.reference,
          selection: {
            probe: (narrow ? other : profile).probe,
            target: device,
            address: 0x08000000,
            confirmedByteLength: 65537,
            confirmedEraseEnd: 0x08020000,
          },
        },
      });
      if (narrow) {
        await panel.getByRole("button", { name: "取消烧录" }).click();
        await expect(panel.getByText("正在等待烧录停止…")).toBeVisible();
        await expect(panel.getByRole("progressbar")).toBeVisible();
      }
      await page.evaluate(() => {
        Reflect.get(window, "usbDfuFixture").finish = true;
      });
      const receipt = panel.getByRole("status").filter({
        hasText:
          terminal === "unknown"
            ? "Tool exit is unconfirmed. The USB device remains reserved."
            : terminal === "failed"
              ? en["workbench.firmware.failed"]
              : label("烧录已取消", "Write verified"),
      });
      await expect(receipt).toBeVisible();
      if (terminal === "failed") {
        await expect(receipt).not.toContainText("Write verified");
        await expect(receipt).toContainText("TOOL_WRITE_UNVERIFIED");
      }
      if (terminal === "unknown") {
        await expect(receipt).not.toContainText(
          en["workbench.firmware.dfuReturnFailed"],
        );
        await expect(receipt).not.toContainText("Write verified");
        await expect(
          panel.getByText("USB released. Device remains in DFU mode."),
        ).toHaveCount(0);
      }
      const checkReceipt = () =>
        checkReadbackReceipt(panel, "usb-dfu-receipt", terminal, { usbTarget });
      await checkReceipt();
      if (terminal === "succeeded")
        await expect(
          panel.getByText("USB released. Device remains in DFU mode."),
        ).toBeVisible();
      await expect(
        panel.getByRole("combobox", { name: label("烧录工具", "Flash tool") }),
      ).toContainText(
        `${(narrow ? other : profile).displayName} ${profile.toolVersion}`,
      );
      await expect(target).toBeDisabled();
      await expect(choose).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("dfu-receipt.png") });
      if (terminal === "succeeded") {
        await scan.click();
        await target.click();
        await peer.click();
        await expect(target).toContainText("1-3.5");
        await expect(target).toBeFocused();
        await checkReceipt();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "usbDfuFixture").starts,
          ),
        ).toBe(1);
      }
    },
  );
}
