import { expect, test } from "@playwright/test";
import type {
  OpenOcdAdapter,
  OpenOcdFlashParams,
  OpenOcdProfileList,
  OpenOcdTargetResult,
  Operation,
  Target,
} from "@serial-workbench/contracts";
import { en } from "../../src/i18n/en";
import { operation } from "../../src/features/workbench/test-fixtures";
import {
  firmwareMetadata,
  rejectSplitAddress,
  checkReadbackReceipt,
} from "./firmware-receipt.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

const hostId = "workbench-gui-host";
const probe = {
  packageId: "swb.reference.openocd",
  expectedInstallRevision: "9",
  archiveSha256: "e".repeat(64),
  toolId: "openocd",
  probeId: "swb.reference.openocd.stlink-v2-1",
};
const otherProbe = { ...probe, probeId: probe.probeId + ".second" };
const profiles: OpenOcdProfileList = {
  profiles: [
    {
      probe,
      profile: { family: "stm32f40x", flashSizeKib: 1024, enableFlash: true },
      displayName: "OpenOCD · ST-LINK/V2.1",
      toolVersion: "0.12.0",
      source: "openocd-fixture",
      licenses: ["GPL-2.0-or-later"],
    },
    {
      probe: otherProbe,
      profile: { family: "stm32f40x", flashSizeKib: 1024, enableFlash: true },
      displayName: "Second OpenOCD fixture",
      toolVersion: "0.12.0",
      source: "openocd-fixture",
      licenses: ["GPL-2.0-or-later"],
    },
  ],
};
const adapter: OpenOcdAdapter = {
  vendorId: 0x0483,
  productId: 0x374b,
  instanceId: "USB\\VID_0483&PID_374B\\306E2D5E3137",
  serialNumber: "306E2D5E3137",
  locationPaths: ["PCIROOT(0)#USBROOT(1)#USB(4)"],
};
let address = 0x0800_0000;
const sectors = [16, 16, 16, 16, 64, 128, 128, 128, 128, 128, 128, 128].map(
  (kib, index) => {
    const sector = {
      address,
      byteLength: kib * 1024,
      writeProtected: index === 5,
    };
    address += sector.byteLength;
    return sector;
  },
);
const chip: OpenOcdTargetResult = {
  installRevision: "9",
  adapter,
  deviceIdCode: 0x10016413,
  siliconUid: "abc1234567890abc78aa0099",
  flashStartAddress: 0x0800_0000,
  flashByteLength: 1024 * 1024,
  flashEnabled: true,
  sectors,
};
type Fixture = {
  scans: number;
  inspections: number;
  submissions: { requestId: string; params: OpenOcdFlashParams }[];
  cancels: number;
  finish: boolean;
  removedProbeId?: string;
  replaceArchive?: boolean;
  releaseScan?: () => void;
  releaseChip?: () => void;
};

for (const terminal of [
  "succeeded",
  "cancelled",
  "unknown",
  "failed",
] as const) {
  const narrow = terminal === "cancelled";
  test(
    terminal === "failed"
      ? "OpenOCD reports a readback mismatch despite two zero exit codes"
      : terminal === "unknown"
        ? "OpenOCD keeps the debug probe reserved when tool exit is unconfirmed"
        : narrow
          ? "OpenOCD drops a late chip read and waits for cancellation on a narrow window"
          : "OpenOCD confirms the exact unprotected erase range and recovers admission",
    async ({ page }, info) => {
      const label = (zh: string, en: string) => (narrow ? zh : en);
      const file = {
        reference: {
          hostId,
          kind: "file" as const,
          id: "openocd-firmware",
          revision: "1",
        },
        name: label(
          "固件_长文件名核对调试探针和芯片范围.bin",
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
        ({ hostId, profiles, chip, narrow, terminal, initialJson }) => {
          const initial = JSON.parse(initialJson) as Operation;
          const api = Reflect.get(window, "__TAURI_INTERNALS__") as {
            invoke(
              command: string,
              args?: Record<string, unknown>,
            ): Promise<unknown>;
          };
          const invoke = api.invoke.bind(api);
          const data: Fixture = {
            scans: 0,
            inspections: 0,
            submissions: [],
            cancels: 0,
            finish: false,
          };
          Reflect.set(window, "openOcdFixture", data);
          function check(condition: boolean) {
            if (!condition) throw new Error("Incorrect OpenOCD Host request");
          }
          api.invoke = async (command, args = {}) => {
            if (
              command.startsWith("host_open_ocd_") ||
              command === "host_start_open_ocd" ||
              command === "host_firmware_operation"
            ) {
              const target = args.target as Target;
              check(
                args.generation === "1" &&
                  target.hostId === hostId &&
                  target.id === hostId &&
                  target.kind === "host" &&
                  target.sessionEpoch === undefined,
              );
            }
            switch (command) {
              case "host_open_ocd_profiles":
                if (data.replaceArchive)
                  return {
                    profiles: profiles.profiles.map((item) => ({
                      ...item,
                      probe: { ...item.probe, archiveSha256: "d".repeat(64) },
                    })),
                  };
                return {
                  profiles: profiles.profiles.filter(
                    ({ probe }) => probe.probeId !== data.removedProbeId,
                  ),
                };
              case "host_open_ocd_adapters":
                data.scans += 1;
                if ((narrow || terminal === "unknown") && data.scans === 1) {
                  await new Promise<void>((resolve) => {
                    data.releaseScan = resolve;
                  });
                  if (terminal === "unknown") throw { code: "HOST_BUSY" };
                }
                check(
                  JSON.stringify(args.params) ===
                    JSON.stringify(profiles.profiles[narrow ? 1 : 0]!.probe),
                );
                return {
                  installRevision: "9",
                  adapters: [chip.adapter],
                  inaccessible: !narrow && data.scans === 1,
                };
              case "host_open_ocd_target": {
                data.inspections += 1;
                const selection = args.params as { adapter: OpenOcdAdapter };
                check(selection.adapter.instanceId === chip.adapter.instanceId);
                if (narrow && data.inspections === 1) {
                  await new Promise<void>((resolve) => {
                    data.releaseChip = resolve;
                  });
                  return { ...chip, siliconUid: "00112233445566778899aabb" };
                }
                if (terminal === "failed" && data.inspections > 1)
                  return { ...chip, siliconUid: "ffeeddccbbaa998877665544" };
                return chip;
              }
              case "host_start_open_ocd":
                data.submissions.push({
                  requestId: String(args.requestId),
                  params: args.params as OpenOcdFlashParams,
                });
                if (!narrow)
                  throw {
                    code: "IPC_DISCONNECTED",
                    message: "Reply dropped",
                    retryable: true,
                  };
                return {
                  ...initial,
                  target: args.target as Target,
                  executionHostId: hostId,
                  requestId: String(args.requestId),
                  actionId: "debug.openOcdFlash",
                  state: "queued",
                };
              case "host_firmware_operation": {
                const submission = data.submissions[0];
                if (!submission) return null;
                check(args.requestId === submission.requestId);
                if (args.cancel === true) data.cancels += 1;
                const operation: Operation = {
                  ...initial,
                  target: args.target as Target,
                  executionHostId: hostId,
                  requestId: submission.requestId,
                  actionId: "debug.openOcdFlash",
                  state: data.finish
                    ? terminal
                    : data.cancels
                      ? "cancel_requested"
                      : "running",
                  progress: { completed: "70", total: "100", unit: "percent" },
                };
                if (operation.state === "failed")
                  operation.error = {
                    code: "TOOL_WRITE_UNVERIFIED",
                    message:
                      "The OpenOCD readback does not match the confirmed firmware",
                    retryable: false,
                  };
                if (data.finish)
                  operation.result = {
                    kind: "open_ocd_flash",
                    value: {
                      ...submission.params,
                      firmwareSha256: "a".repeat(64),
                      writeStarted: true,
                      writeCompleted: !narrow,
                      ...(narrow
                        ? {}
                        : {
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
                  };
                return operation;
              }
              case "host_start_firmware":
                throw new Error("OpenOCD must use a Host target");
              default:
                return invoke(command, args);
            }
          };
        },
        {
          hostId,
          profiles,
          chip,
          narrow,
          terminal,
          initialJson: JSON.stringify(operation("openocd-receipt")),
        },
      );

      const menu = page.getByRole("button", {
        name: label("工作区菜单", "Workspace menu"),
      });
      await menu.press("ArrowDown");
      const title = label("文件传输", "File transfer");
      await page.getByRole("menuitem", { name: title, exact: true }).click();
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      const tab = label("固件", "Firmware");
      await dialog.getByRole("tab", { name: tab }).click();
      const panel = dialog.getByRole("tabpanel", { name: tab });
      await panel.getByRole("radio", { name: "OpenOCD" }).click();
      const flashTool = panel.getByRole("combobox", {
        name: label("烧录工具", "Flash tool"),
      });
      const selectedProfile = profiles.profiles[narrow ? 1 : 0]!;
      const selectedLabel = `${selectedProfile.displayName} ${selectedProfile.toolVersion}`;
      if (narrow) {
        await flashTool.click();
        await page.getByRole("option", { name: selectedLabel }).click();
      }

      const scan = panel.getByRole("button", {
        name: label("扫描探针", "Scan probes"),
      });
      const target = panel.getByRole("combobox", {
        name: label("调试探针", "Debug probe"),
      });
      const choose = panel.getByRole("button", {
        name: label("选择固件", "Choose firmware"),
      });
      const selectProbe = async () => {
        await target.click();
        await page
          .getByRole("option", { name: "ST-LINK/V2.1 · 306E2D5E3137" })
          .click();
      };
      await expect(target).toBeDisabled();
      await scan.press("Enter");
      if (narrow) {
        await expect(panel.getByText("正在扫描调试探针…")).toBeVisible();
        await expect(scan).toBeFocused({ timeout: 1500 });
        await expect(scan).toBeDisabled();
        await expect(scan).toHaveAttribute("aria-busy", "true");
        await page.keyboard.press("Space");
        await expect(target).toBeDisabled();
        await page.keyboard.press("Tab");
        await expect(
          panel.getByRole("button", { name: "停止等待", exact: true }),
        ).toBeFocused();
        await page.evaluate(() =>
          (Reflect.get(window, "openOcdFixture") as Fixture).releaseScan?.(),
        );
        await expect(target).toBeEnabled();
        await expect(scan).toBeFocused({ timeout: 2000 });
        expect(
          await page.evaluate(
            () => (Reflect.get(window, "openOcdFixture") as Fixture).scans,
          ),
        ).toBe(1);
      } else if (terminal === "unknown") {
        const stop = panel.getByRole("button", {
          name: "Stop waiting",
          exact: true,
        });
        await expect(stop).toHaveAccessibleDescription(
          /Scanning for debug probes/,
          { timeout: 2000 },
        );
        await stop.click();
        await expect(scan).toBeFocused();
        await expect(scan).toBeEnabled();
        await expect(target).toBeDisabled();
        await scan.press("Enter");
        await expect(target).toBeEnabled();
        await page.evaluate(() =>
          (Reflect.get(window, "openOcdFixture") as Fixture).releaseScan?.(),
        );
        await expect(panel.getByText(/Stopped waiting/)).toHaveCount(0);
      } else {
        await expect(
          panel.getByText(/Connect just one accessible/),
        ).toBeVisible();
        await expect(target).toBeDisabled();
        await scan.click();
      }
      await expect(choose).toHaveCount(0);
      await selectProbe();
      if (narrow) {
        await expect(
          panel.getByText("正在读取芯片和 Flash 信息…"),
        ).toBeVisible();
        const stop = panel.getByRole("button", {
          name: "停止等待",
          exact: true,
        });
        await panel.screenshot({
          path: info.outputPath("inspect-waiting.png"),
        });
        await expect(stop).toHaveAccessibleDescription(/正在读取芯片/, {
          timeout: 2000,
        });
        await stop.press("Space");
        await expect(scan).toBeFocused();
        await expect(target).toBeDisabled();
        await expect(choose).toHaveCount(0);
        await expect(panel.getByText(/已停止等待/)).toBeInViewport();
        await panel.screenshot({
          path: info.outputPath("inspect-stopped.png"),
        });
        expect(
          await page.evaluate(
            () =>
              (Reflect.get(window, "openOcdFixture") as Fixture).submissions,
          ),
        ).toEqual([]);
        await scan.click();
        await selectProbe();
        await page.evaluate(() =>
          (Reflect.get(window, "openOcdFixture") as Fixture).releaseChip?.(),
        );
      }
      await expect(panel.getByText(chip.siliconUid)).toBeVisible();
      if (!narrow) {
        const recipe = await panel
          .getByRole("combobox", { name: "Flash tool" })
          .boundingBox();
        const probe = await target.boundingBox();
        const button = await scan.boundingBox();
        expect(recipe?.width).toBe(probe?.width);
        expect(probe?.height).toBe(button?.height);
      }
      await expect(panel.getByText("00112233445566778899aabb")).toHaveCount(0);
      await choose.click();
      const startAddress = panel.getByRole("textbox", {
        name: label("起始地址", "Start address"),
      });
      const reviewName = label("确认烧录", "Review flash");
      const review = panel.getByRole("button", { name: reviewName });
      for (const address of ["0x08000001", "0x08020000"]) {
        await startAddress.fill(address);
        await expect(review).toBeDisabled();
      }
      await rejectSplitAddress(startAddress, review, "0x08000000");
      await startAddress.fill("0x08000000");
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
      await expect(
        confirm.getByText("[0x08000000, 0x08020000)", { exact: true }),
      ).toBeVisible();
      await expect(confirm.getByText(/PCIROOT/)).toContainText(chip.siliconUid);
      const suffix = narrow ? "stlink-v2-1.second" : "stlink-v2-1";
      await expect(
        confirm.getByText(`${selectedLabel} · ${probe.packageId} / ${suffix}`, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(confirm.getByText(/65537/)).toBeVisible();
      await expect(confirm).toHaveCSS("opacity", "1");
      await page.screenshot({
        animations: "disabled",
        path: info.outputPath("openocd-confirmation.png"),
      });
      expect(
        await confirm.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await expect(review).toBeFocused();
      expect(
        await page.evaluate(
          () =>
            (Reflect.get(window, "openOcdFixture") as Fixture).submissions
              .length,
        ),
      ).toBe(0);
      await review.click();
      await confirm
        .getByRole("button", { name: label("开始烧录", "Start flash") })
        .click();
      await expect(panel.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "70",
      );
      const requests = await page.evaluate(
        () => (Reflect.get(window, "openOcdFixture") as Fixture).submissions,
      );
      expect(requests).toHaveLength(1);
      expect(requests[0]?.params).toEqual({
        sourceRef: file.reference,
        selection: {
          target: { probe: narrow ? otherProbe : probe, adapter },
          deviceIdCode: chip.deviceIdCode,
          siliconUid: chip.siliconUid,
          address: 0x08000000,
          confirmedByteLength: 65537,
          confirmedEraseEnd: 0x08020000,
          timeoutMs: "300000",
        },
      });
      if (narrow) {
        await panel.getByRole("button", { name: "取消烧录" }).click();
        await expect(panel.getByText("正在等待烧录停止…")).toBeVisible();
        await expect(panel.getByRole("progressbar")).toBeVisible();
      }
      await page.evaluate(() => {
        (Reflect.get(window, "openOcdFixture") as Fixture).finish = true;
      });
      const receipt = panel.getByRole("status").filter({
        hasText:
          terminal === "unknown"
            ? "Tool exit is unconfirmed. The debug probe remains reserved."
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
          en["workbench.firmware.openOcdReturnFailed"],
        );
        await expect(receipt).not.toContainText("Write verified");
        await expect(
          panel.getByText("Probe revalidated. Start the chip manually."),
        ).toHaveCount(0);
      }
      const checkReceipt = () =>
        checkReadbackReceipt(
          panel,
          "openocd-receipt",
          terminal,
          chip.siliconUid,
        );
      await checkReceipt();
      if (terminal === "succeeded")
        await expect(
          panel.getByText("Probe revalidated. Start the chip manually."),
        ).toBeVisible();

      await expect(flashTool).toContainText(selectedLabel);
      await expect(target).toBeDisabled();
      await expect(choose).toHaveCount(0);
      await page.screenshot({ path: info.outputPath("openocd-receipt.png") });

      if (terminal === "failed") {
        await scan.click();
        await selectProbe();
        await expect(panel.getByText("ffeeddccbbaa998877665544")).toBeVisible();
        await expect(target).toBeFocused();
        await checkReceipt();
        expect(
          await page.evaluate(
            () =>
              (Reflect.get(window, "openOcdFixture") as Fixture).submissions,
          ),
        ).toEqual(requests);
      }
      if (terminal !== "succeeded") return;
      await page.evaluate((id) => {
        (Reflect.get(window, "openOcdFixture") as Fixture).removedProbeId = id;
      }, probe.probeId);
      await panel
        .getByRole("button", {
          name: en["workbench.firmware.refresh"],
          exact: true,
        })
        .press("Enter");
      const warning = panel.getByText(en["workbench.firmware.reselect"]);
      await expect(warning).toBeVisible();
      const replacement = profiles.profiles[1]!;
      const replacementLabel = `${replacement.displayName} ${replacement.toolVersion}`;
      await expect(flashTool).not.toContainText(replacementLabel);
      await expect(scan).toHaveCount(0);
      await expect(review).toHaveCount(0);
      await warning.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("openocd-reselect.png") });
      await flashTool.press("Enter");
      await page.getByRole("option", { name: replacementLabel }).click();
      await expect(warning).toHaveCount(0);
      await expect(flashTool).toContainText(replacementLabel);
      await expect(scan).toBeEnabled();
      await page.evaluate(() => {
        (Reflect.get(window, "openOcdFixture") as Fixture).replaceArchive =
          true;
      });
      const refresh = panel.getByRole("button", {
        name: en["workbench.firmware.refresh"],
        exact: true,
      });
      await refresh.press("Enter");
      await expect(warning).toBeVisible();
      await expect(refresh).toBeFocused();
      await expect(scan).toHaveCount(0);
      await flashTool.press("Enter");
      await page.getByRole("option", { name: replacementLabel }).click();
      await expect(scan).toBeEnabled();
      await expect(target).toBeDisabled();
      await expect(choose).toHaveCount(0);
      expect(
        await page.evaluate(() => {
          const { scans, inspections, submissions } = Reflect.get(
            window,
            "openOcdFixture",
          ) as Fixture;
          return { scans, inspections, submissions };
        }),
      ).toEqual({ scans: 2, inspections: 1, submissions: requests });
    },
  );
}
