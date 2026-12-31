import { expect, test } from "@playwright/test";
import {
  firmwareMetadata,
  checkFlashAddress,
} from "./firmware-receipt.fixture";
import { releaseAfterEdit } from "./schedule-activation";
import type {
  Operation,
  RpcRequest,
  SerialToolRecipeSummary,
  Target,
  ToolHandoffParams,
} from "@serial-workbench/contracts";
import bossac from "../../packages/plugin-sdk/examples/reference-bossac/manifest.json" with { type: "json" };
import protocols from "../../packages/plugin-sdk/examples/reference-file-protocol/manifest.json" with { type: "json" };
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

const hostId = "workbench-gui-host";
const fileProtocols: unknown = protocols;
if (!validateNodePackageManifest(fileProtocols))
  throw new Error("Invalid file protocol manifest");
const recipes: SerialToolRecipeSummary[] = [
  {
    recipeId: "reference.esptool.flash",
    packageId: "reference.esptool",
    displayName: "Espressif Firmware Flash",
    packageVersion: "0.2.0",
    archiveSha256: "e".repeat(64),
    toolId: "esptool",
    toolVersion: "5.7.0",
    source: "acceptance-esptool",
    licenses: ["GPL-2.0-or-later"],
    sectorSize: 4096,
    addressLimit: 134217728,
    acceptsOffset: true,
  },
  {
    recipeId: "reference.serial-fixture.board.flash",
    packageId: "reference.serial-fixture",
    displayName: "Serial Flash Fixture",
    packageVersion: "1.0.0",
    archiveSha256: "f".repeat(64),
    toolId: "serial-probe",
    toolVersion: "1.0.0",
    source: "acceptance-fixture",
    licenses: ["Apache-2.0"],
    sectorSize: 256,
    addressLimit: 65536,
    acceptsOffset: true,
  },
];

const bossacRecipe = bossac.contributes.toolRecipes[0]!;
const bossacSelection: SerialToolRecipeSummary = {
  recipeId: bossacRecipe.id,
  packageId: bossac.id,
  displayName: bossac.displayName,
  packageVersion: bossac.version,
  archiveSha256: "b".repeat(64),
  toolId: bossacRecipe.toolId,
  toolVersion: bossac.platformResources[0]!.version,
  source: "acceptance-bossac",
  licenses: bossac.dependencies.map((dependency) => dependency.license),
  sectorSize: bossacRecipe.sectorSize,
  addressLimit: bossacRecipe.addressLimit,
  acceptsOffset: false,
};

for (const scenario of [
  "wide",
  "switch-recipe",
  "refresh-replaced",
  "refresh-removed",
  "removed-recipe",
  "replaced-archive",
  "unknown",
  "reserved",
  "return-failed",
  "both-failed",
  "narrow",
  "whole-flash",
  "binary-required",
  "format-unsupported",
]) {
  const unknown = scenario === "unknown" || scenario === "reserved";
  const returnFailed =
    scenario === "return-failed" || scenario === "both-failed";
  const chinese = scenario === "narrow";
  const replaced = scenario === "replaced-archive";
  const refreshing = scenario.startsWith("refresh-");
  const wholeFlash = scenario === "whole-flash";
  const binaryRequired = scenario === "binary-required";
  const formatUnsupported = scenario === "format-unsupported";
  const fixtureRecipe = chinese || formatUnsupported;
  const fileRejection = binaryRequired
    ? {
        code: "FIRMWARE_BINARY_REQUIRED",
        help: "Choose a raw binary firmware file (.bin).",
      }
    : formatUnsupported
      ? {
          code: "FIRMWARE_FORMAT_UNSUPPORTED",
          help: "Choose a firmware format supported by this recipe.",
        }
      : undefined;
  const selected = wholeFlash
    ? bossacSelection
    : recipes[fixtureRecipe ? 1 : 0]!;
  test(
    returnFailed
      ? `serial firmware reports port return failure after ${scenario === "both-failed" ? "tool failure" : "verified write"}`
      : replaced || scenario === "removed-recipe"
        ? `a ${replaced ? "replaced package" : "missing flash recipe"} requires a new selection without restoring its offset`
        : unknown
          ? `serial firmware distinguishes ${scenario} ownership after loss of contact`
          : wholeFlash
            ? "BOSSA confirms the whole flash before submitting a four-byte image"
            : chinese
              ? "narrow firmware confirmation preserves scope through cancellation"
              : binaryRequired
                ? "esptool format rejection tells the user which firmware file to choose"
                : formatUnsupported
                  ? "a signed recipe format rejection gives a readable file hint"
                  : scenario === "switch-recipe"
                    ? "switching valid flash recipes clears the file and offset and ignores a late selection"
                    : refreshing
                      ? `refresh before flashing preserves reordered drafts and rejects a ${scenario === "refresh-replaced" ? "replaced" : "removed"} recipe`
                      : "wide firmware confirmation submits the selected signed recipe and shows verified return",
    async ({ page }, info) => {
      const label = (zh: string, en: string) => (chinese ? zh : en);
      const operationId = `firmware-receipt-${scenario}`;
      // The button becomes busy before the effect reaches the controlled Host.
      async function finishPending(
        name: "finishRefresh" | "finishPick" | "finishRetry",
      ) {
        await page.waitForFunction(
          (key) =>
            typeof Reflect.get(window, "firmwareFixture")[key] === "function",
          name,
        );
        await page.evaluate(
          (key) => Reflect.get(window, "firmwareFixture")[key](),
          name,
        );
      }

      const file = {
        reference: {
          hostId,
          kind: "file" as const,
          id: "selected-firmware",
          revision: "1",
        },
        name: label(
          "设备工作台验收固件_带有很长文件名以验证窄窗的换行.bin",
          "board-release.bin",
        ),
        mime: "application/octet-stream",
        length: wholeFlash ? "4" : "4500",
      };
      const replacement = {
        ...file,
        reference: { ...file.reference, id: "replacement-firmware" },
      };
      const replacedMetadata = {
        ...firmwareMetadata(replacement),
        fingerprint:
          "231dcf513f29aa61e75a6b008440137f9cac21d1982c93136d3604e0452144cd",
      };
      await page.setViewportSize(
        chinese ? { width: 420, height: 690 } : { width: 1160, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        language: chinese ? "zh" : "en",
        theme: chinese ? "dark" : "light",
        sidebarCollapsed: true,
        device: {
          deviceId: "device",
          hostId,
          systemName: "COM5",
          fingerprint: { transport: "serial", evidence: "unreliable" },
          capabilities: session().capabilities,
        },
        secondDevice: chinese
          ? {
              deviceId: "other",
              hostId,
              systemName: "COM5",
              fingerprint: { transport: "serial", evidence: "unreliable" },
              capabilities: session().capabilities,
            }
          : undefined,
        transferSource: file,
        fileMetadata: firmwareMetadata(file),
        extraActions: fileProtocols.contributes.actions,
      });
      await page.goto("./#/");
      await page.evaluate(
        ({
          recipes,
          scenario,
          replacement,
          replacedMetadata,
          initialJson,
          chinese,
          fileRejection,
          toolVersion,
          byteLength,
        }) => {
          const initial = JSON.parse(initialJson) as Operation;
          const api = Reflect.get(window, "__TAURI_INTERNALS__") as {
            invoke(
              command: string,
              args?: Record<string, unknown>,
            ): Promise<unknown>;
          };
          const original = api.invoke.bind(api);
          const calls: Record<string, unknown>[] = [];
          const fixture = {
            calls,
            starts: 0,
            replaceImage: false,
            cancels: 0,
            missing: false,
            cancelAttempts: 0,
            finish: false,
            list: { installRevision: "9", recipes },
          };
          Reflect.set(window, "firmwareFixture", fixture);
          let admitted: Operation | undefined;
          let firmware: ToolHandoffParams | undefined;
          let picks = 0;
          api.invoke = async (command, args = {}) => {
            if (fixture.replaceImage) {
              if (command === "choose_file_resource") return replacement;
              const request = args.request as RpcRequest | undefined;
              if (
                command === "host_request" &&
                request?.method === "action.query" &&
                request.params.actionId === "file.metadata" &&
                request.params.target.id === replacement.reference.id
              )
                return {
                  ok: true,
                  result: { kind: "file_metadata", value: replacedMetadata },
                };
            }
            if (command === "choose_file_resource") picks++;
            if (
              (scenario === "switch-recipe" ||
                scenario.startsWith("refresh-")) &&
              command === "choose_file_resource" &&
              picks === 2
            ) {
              const result = await original(command, args);
              await new Promise<void>((resolve) => {
                Reflect.set(fixture, "finishPick", resolve);
              });
              return result;
            }
            if (
              (scenario === "wide" || scenario === "narrow") &&
              command === "choose_file_resource"
            ) {
              if (picks === 2) {
                await new Promise<void>((resolve) => {
                  Reflect.set(fixture, "finishPick", resolve);
                });
                if (scenario === "wide") throw { code: "HOST_MISMATCH" };
                return null;
              }
              if (scenario === "wide" && picks === 3)
                await new Promise<void>((resolve) => {
                  Reflect.set(fixture, "finishRetry", resolve);
                });
              if (picks === 5)
                return {
                  reference: {
                    hostId: "other-host",
                    kind: "file",
                    id: "wrong",
                  },
                  name: "wrong.bin",
                  length: "4",
                  mime: "application/octet-stream",
                };
              if (picks === 3)
                throw {
                  code:
                    scenario === "narrow"
                      ? "PERMISSION_DENIED"
                      : "ACCESS_DENIED",
                  message: "Fixture denied the replacement file",
                  retryable: false,
                };
            }
            if (command === "host_firmware_recipes") {
              calls.push(args);
              if (scenario === "replaced-archive" && fixture.starts)
                return {
                  installRevision: "10",
                  recipes: [
                    { ...recipes[0]!, archiveSha256: "b".repeat(64) },
                    ...recipes.slice(1),
                  ],
                };
              if (scenario === "removed-recipe" && fixture.starts)
                return { installRevision: "10", recipes: recipes.slice(1) };
              if (scenario === "refresh-replaced" && calls.length === 2)
                throw { code: "INTERNAL" };
              if (fixture.list.installRevision === "10")
                await new Promise<void>((resolve) => {
                  Reflect.set(fixture, "finishRefresh", resolve);
                });
              return fixture.list;
            }
            if (command === "host_start_firmware") {
              fixture.starts++;
              calls.push(args);
              const target = args.target as Target;
              firmware = args.params as ToolHandoffParams;
              admitted = {
                ...initial,
                actionId: "session.toolHandoff",
                executionHostId: target.hostId,
                target,
                requestId: String(args.requestId),
                state: "queued",
              };
              if (!chinese)
                throw {
                  code: "IPC_DISCONNECTED",
                  message: "Fixture dropped the admission reply",
                  retryable: true,
                };
              return admitted;
            }
            if (command === "host_firmware_operation") {
              if (!admitted || !firmware?.recipe) return null;
              if (
                JSON.stringify(args.target) !==
                  JSON.stringify(admitted.target) ||
                args.requestId !== admitted.requestId
              )
                throw new Error("The operation observation changed target");
              if (fixture.missing) return null;
              if (args.cancel === true) {
                fixture.cancelAttempts++;
                if (chinese && fixture.cancelAttempts === 1)
                  throw {
                    code: "IPC_DISCONNECTED",
                    message: "Cancel reply lost",
                    retryable: true,
                  };
                fixture.cancels++;
              }
              if (fileRejection)
                return {
                  ...admitted,
                  state: "interrupted",
                  error: {
                    code: fileRejection.code,
                    message: "The fixture rejected the firmware input",
                    retryable: false,
                  },
                };
              if (!fixture.finish)
                return {
                  ...admitted,
                  state: fixture.cancels ? "cancel_requested" : "running",
                  progress: { completed: "50", total: "100", unit: "percent" },
                };
              if (scenario === "unknown")
                return { ...admitted, state: "unknown" };
              if (scenario === "reserved")
                return {
                  ...admitted,
                  state: "unknown",
                  result: {
                    kind: "tool_handoff",
                    value: { ownershipUnconfirmed: true },
                  },
                };
              const recipe = firmware.recipe;
              const failedWrite = scenario === "both-failed";
              const failedReturn = failedWrite || scenario === "return-failed";
              return {
                ...admitted,
                state: failedReturn
                  ? "failed"
                  : chinese
                    ? "cancelled"
                    : "succeeded",
                ...(failedReturn && {
                  error: {
                    code: failedWrite ? "TOOL_FAILED" : "REQUIRES_REBIND",
                    message: "Fixture failed during handoff",
                    retryable: false,
                  },
                }),
                result: {
                  kind: "tool_handoff",
                  value: {
                    ...(chinese ? {} : { exitCode: failedWrite ? 7 : 0 }),
                    ...(!failedReturn && {
                      reopened: {
                        sessionId: admitted.target.id,
                        sessionEpoch: "2",
                        revision: "4",
                        reused: false,
                      },
                    }),
                    ownershipUnconfirmed: false,
                    recipe: {
                      packageId: firmware.packageId,
                      archiveSha256: firmware.archiveSha256,
                      recipeId: recipe.recipeId,
                      toolId: firmware.toolId,
                      toolVersion,
                      sourceRef: recipe.sourceRef,
                      firmwareSha256: "a".repeat(64),
                      offset: recipe.offset,
                      eraseStart: recipe.confirmedEraseStart,
                      eraseEnd: recipe.confirmedEraseEnd,
                      processStarted: true,
                      writeVerified: !chinese && !failedWrite,
                      ...(failedReturn && {
                        reopenErrorCode: "REQUIRES_REBIND",
                      }),
                      byteLength,
                    },
                  },
                },
              };
            }
            return original(command, args);
          };
        },
        {
          recipes: [
            // Two package prefixes can qualify the same recipe ID.
            ...(chinese
              ? [
                  {
                    ...selected,
                    packageId: "reference.serial-fixture.board",
                    archiveSha256: "d".repeat(64),
                  },
                ]
              : []),
            ...recipes,
            bossacSelection,
          ],
          scenario,
          replacement,
          replacedMetadata,
          initialJson: JSON.stringify(operation(operationId)),
          chinese,
          fileRejection,
          toolVersion: selected.toolVersion,
          byteLength: Number(file.length),
        },
      );
      await page.getByRole("button", { name: /COM5/ }).click();
      const menu = page.getByRole("button", {
        name: label("工作区菜单", "Workspace menu"),
      });
      await menu.press("ArrowDown");
      await page
        .getByRole("menuitem", {
          name: label("文件传输", "File transfer"),
          exact: true,
        })
        .click();
      const dialog = page.getByRole("dialog", {
        name: label("文件传输", "File transfer"),
        exact: true,
      });
      const modes = dialog.getByRole("tablist", {
        name: label("传输方式", "Transfer mode"),
        exact: true,
      });
      const tabs = modes.getByRole("tab");
      await expect(tabs).toHaveCount(8);
      const tops = await tabs.evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().top),
      );
      expect(new Set(tops).size).toBe(1);
      const before = await modes.boundingBox();
      await tabs.first().focus();
      await tabs.first().press("End");
      await expect(tabs.last()).toBeFocused();
      await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
      const [bar, selectedTab] = await Promise.all([
        modes.boundingBox(),
        tabs.last().boundingBox(),
      ]);
      expect(bar!.height).toBe(before!.height);
      expect(selectedTab!.x).toBeGreaterThanOrEqual(bar!.x);
      expect(selectedTab!.x + selectedTab!.width).toBeLessThanOrEqual(
        bar!.x + bar!.width,
      );
      const tab = label("固件", "Firmware");
      await dialog.getByRole("tab", { name: tab }).click();
      const panel = dialog.getByRole("tabpanel", { name: tab });
      await expect(
        panel.getByText(selected.source, { exact: false }),
      ).toHaveCount(0);
      for (const license of selected.licenses)
        await expect(panel.getByText(license, { exact: false })).toHaveCount(0);
      const review = panel.getByRole("button", {
        name: label("确认烧录", "Review flash"),
      });
      await expect(review).toBeDisabled();
      const discovery = await page.evaluate(
        () => Reflect.get(window, "firmwareFixture").calls[0],
      );
      expect(discovery).toMatchObject({
        generation: "1",
        target: { hostId, kind: "session", sessionEpoch: "1" },
      });
      const flashTool = panel.getByRole("combobox", {
        name: label("烧录工具", "Flash tool"),
      });
      const selectedLabel =
        `${selected.displayName} ${selected.toolVersion}` +
        (chinese ? " · reference.serial-fixture / board.flash" : "");
      if (fixtureRecipe || wholeFlash) {
        await flashTool.click();
        await page.getByRole("option", { name: selectedLabel }).click();
      }
      const choose = panel.getByRole("button", {
        name: label("选择固件", "Choose firmware"),
      });
      await choose.click();
      const filename = panel.getByRole("textbox", {
        name: label("固件文件", "Firmware file"),
      });
      await expect(filename).toHaveValue(file.name);
      await expect(choose).toBeFocused();
      if (scenario === "wide" || chinese) {
        await choose.press("Enter");
        await expect(choose).toBeDisabled();
        await expect(choose).toBeFocused({ timeout: 1500 });
        await expect(review).toBeDisabled();
        const waiting = panel.getByText(
          label("正在选择固件…", "Choosing firmware…"),
        );
        await expect(waiting).toBeVisible();
        await page.keyboard.press("Enter");
        const stop = panel.getByRole("button", {
          name: label("停止等待", "Stop waiting"),
          exact: true,
        });
        await expect(stop).toHaveAccessibleDescription(
          label("正在选择固件…", "Choosing firmware…"),
          { timeout: 2500 },
        );
        await panel.screenshot({ path: info.outputPath("choose-pending.png") });
        if (chinese) {
          await stop.focus();
          await finishPending("finishPick");
        } else {
          await stop.press("Space");
          await expect(panel.getByText(/Stopped waiting/)).toContainText(
            file.name,
          );
          await panel.screenshot({
            path: info.outputPath("choose-stopped.png"),
          });
        }
        await expect(waiting).toHaveCount(0);
        await expect(filename).toHaveValue(file.name);
        await expect(review).toBeEnabled();
        await expect(choose).toBeFocused();
        await choose.press("Enter");
        if (!chinese) {
          await expect(waiting).toBeVisible();
          await finishPending("finishPick");
          await expect(filename).toHaveValue(file.name);
          await expect(choose).toBeDisabled();
          await expect(review).toBeDisabled();
          await expect(panel.getByRole("alert")).toHaveCount(0);
          await finishPending("finishRetry");
        }
        const alert = panel.getByRole("alert");
        await expect(alert).toContainText(
          label("PERMISSION_DENIED", "ACCESS_DENIED"),
        );
        await expect(alert).toContainText(
          label(
            "检查当前窗口的文件访问权限",
            "Choose a readable firmware file",
          ),
        );
        await expect(choose).toBeFocused();
        await expect(review).toBeDisabled();
        await expect(filename).toHaveValue("");
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").starts,
          ),
        ).toBe(0);
        await choose.click();
        await expect(filename).toHaveValue(file.name);
        await expect(panel.getByRole("alert")).toHaveCount(0);
        await choose.click();
        await expect(alert).toContainText("HOST_MISMATCH");
        await expect(alert).toContainText(
          label(
            "请在目标主机上重新选择固件",
            "Choose firmware on the target host",
          ),
        );
        await panel.screenshot({
          path: info.outputPath("firmware-file-host.png"),
        });
        await expect(review).toBeDisabled();
        await expect(filename).toHaveValue("");
        await choose.click();
        await expect(filename).toHaveValue(file.name);
        await expect(panel.getByRole("alert")).toHaveCount(0);
      }
      const [fileBox, recipeBox] = await Promise.all([
        filename.locator("..").boundingBox(),
        panel
          .getByRole("combobox", { name: label("烧录工具", "Flash tool") })
          .boundingBox(),
      ]);
      expect(fileBox).toMatchObject({
        x: recipeBox?.x,
        width: recipeBox?.width,
        height: recipeBox?.height,
      });
      const offset = panel.getByRole("textbox", {
        name: label("写入偏移", "Write offset"),
      });
      if (refreshing) {
        const button = panel.getByRole("button", {
          name: "Refresh flash tools",
          exact: true,
        });
        async function refresh(
          installRevision: string,
          recipes: SerialToolRecipeSummary[],
        ) {
          await page.evaluate(
            (list) => {
              Reflect.get(window, "firmwareFixture").list = list;
            },
            { installRevision, recipes },
          );
          await button.press("Enter");
        }
        await offset.fill("0x1000");
        await expect(review).toBeEnabled();
        if (scenario === "refresh-replaced") {
          await button.press("Enter");
          await expect(
            panel.getByText("Could not load flash tools."),
          ).toBeVisible();
          await expect(review).toBeDisabled();
          await expect(flashTool).toBeDisabled();
          await expect(choose).toBeDisabled();
        }
        await refresh("10", [...recipes, bossacSelection].reverse());
        await expect(button).toBeDisabled();
        await expect(button).toBeFocused();
        await expect(review).toBeDisabled();
        await finishPending("finishRefresh");
        await expect(review).toBeEnabled();
        await expect(button).toBeFocused();
        await expect(flashTool).toHaveText(selectedLabel);
        await expect(filename).toHaveValue(file.name);
        await expect(offset).toHaveValue("0x1000");
        await expect(
          panel.getByText("Could not load flash tools."),
        ).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath("refreshed-recipe.png"),
        });

        const removed = scenario === "refresh-removed";
        await choose.click();
        await expect(choose).toBeDisabled();
        await refresh("11", [
          ...(removed ? [] : [{ ...selected, archiveSha256: "c".repeat(64) }]),
          ...recipes.slice(1),
          bossacSelection,
        ]);
        await expect(flashTool).toHaveAccessibleDescription(
          /Previous recipe unavailable/,
        );
        await expect(review).toHaveCount(0);
        await flashTool.click();
        await page
          .getByRole("option", {
            name: removed ? "Serial Flash Fixture 1.0.0" : selectedLabel,
            exact: true,
          })
          .click();
        await finishPending("finishPick");
        await expect(offset).toHaveValue("0x0");
        await expect(filename).toHaveValue("");
        await expect(review).toBeDisabled();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").starts,
          ),
        ).toBe(0);
        if (removed) return;
        await choose.click();
        await expect(filename).toHaveValue(file.name);
      }
      if (scenario === "switch-recipe") {
        const other = "Serial Flash Fixture 1.0.0";
        async function switchTo(name: string) {
          await flashTool.click();
          await page.getByRole("option", { name, exact: true }).click();
          await expect(flashTool).toHaveText(name);
          await expect(filename).toHaveValue("");
          await expect(offset).toHaveValue("0x0");
          await expect(review).toBeDisabled();
        }
        // Both tools accept this offset and image length.
        await offset.fill("0x1000");
        await expect(review).toBeEnabled();
        await switchTo(other);
        await offset.fill("0x100");
        await switchTo(selectedLabel);
        await choose.click();
        await switchTo(other);
        await finishPending("finishPick");
        await expect(filename).toHaveValue("");
        await expect(review).toBeDisabled();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").starts,
          ),
        ).toBe(0);
        await choose.click();
        await expect(filename).toHaveValue(file.name);
        await expect(review).toBeEnabled();
        return;
      }
      if (wholeFlash) {
        await expect(offset).toHaveCount(0);
      } else {
        if (scenario === "wide") {
          await offset.fill("0x1000");
          await releaseAfterEdit(page, review, offset, "0x2000");
          await expect(
            page.getByRole("dialog", { name: "Review flash" }),
          ).toHaveCount(0);
        }
        if (chinese || scenario === "wide") {
          await checkFlashAddress(
            offset,
            review,
            fixtureRecipe ? "0x100" : "0x10000",
          );
          expect(
            await page.evaluate(
              () => Reflect.get(window, "firmwareFixture").starts,
            ),
          ).toBe(0);
          await panel.screenshot({
            path: info.outputPath("offset-rejected.png"),
          });
        }
        await offset.fill("1");
        await expect(review).toBeDisabled();
        await offset.fill(fixtureRecipe ? "0x100" : "0x10000");
      }
      const range = wholeFlash
        ? "[0x0, 0x80000)"
        : fixtureRecipe
          ? "[0x100, 0x1300)"
          : "[0x10000, 0x12000)";
      await expect(panel.getByText(range)).toBeVisible();
      await review.click();
      const confirm = page.getByRole("dialog", {
        name: label("确认烧录", "Review flash"),
      });
      await expect(
        confirm.getByRole("button", {
          name: label("取消", "Cancel"),
          exact: true,
        }),
      ).toBeFocused();
      await expect(confirm.getByText(range, { exact: true })).toBeVisible();
      await expect(confirm).toContainText(chinese ? "COM5 · device" : "COM5");
      await expect(confirm).toContainText(
        `${selected.toolId} ${selected.toolVersion}`,
      );
      await expect(confirm).toContainText(selected.packageId);
      await expect(confirm).toContainText(
        label(file.length + " 字节", file.length + " bytes"),
      );
      await expect(confirm).toContainText(file.name);
      await expect(
        confirm.getByText(firmwareMetadata(file).fingerprint, { exact: true }),
      ).toBeHidden();
      await expect(confirm.locator("details code")).toHaveText(
        firmwareMetadata(file).fingerprint,
      );
      await expect(
        confirm.getByText(label("擦除范围", "Erase range"), { exact: true }),
      ).toBeVisible();
      await expect(
        confirm.getByText(label("文件大小", "File size"), { exact: true }),
      ).toBeVisible();
      const eraseBytes = wholeFlash ? 524288 : fixtureRecipe ? 4608 : 8192;
      await expect(
        confirm.getByText(label(eraseBytes + " 字节", eraseBytes + " bytes"), {
          exact: true,
        }),
      ).toBeVisible();
      await expect(confirm).toContainText(
        chinese ? "会话 session · 代次 1" : "Session session · Epoch 1",
      );
      await expect
        .poll(() =>
          confirm.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        )
        .toBe(true);
      await page.screenshot({
        path: info.outputPath("firmware-confirmation.png"),
      });
      await page.keyboard.press("Escape");
      await expect(review).toBeFocused();
      expect(
        await page.evaluate(
          () => Reflect.get(window, "firmwareFixture").starts,
        ),
      ).toBe(0);
      const replaceImage = scenario === "wide" || chinese;
      if (replaceImage) {
        await page.evaluate(() => {
          Reflect.get(window, "firmwareFixture").replaceImage = true;
        });
        await choose.click();
        await expect(choose).toBeEnabled();
        await expect(filename).toHaveValue(file.name);
        await expect(confirm).toHaveCount(0);
      }
      await review.click();
      if (replaceImage) {
        await expect(
          confirm.getByText(replacedMetadata.fingerprint, { exact: true }),
        ).toBeHidden();
        await expect(confirm).not.toContainText(
          firmwareMetadata(file).fingerprint,
        );
        await expect(
          confirm.getByRole("button", {
            name: label("取消", "Cancel"),
            exact: true,
          }),
        ).toBeFocused();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").starts,
          ),
        ).toBe(0);
        await confirm
          .getByText(label("核对文件", "Check file"), { exact: true })
          .press("Enter");
        await expect(
          confirm.getByText(replacedMetadata.fingerprint, { exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath("firmware-replacement.png"),
        });
      }
      await confirm
        .getByRole("button", { name: label("开始烧录", "Start flash") })
        .click();
      if (fileRejection) {
        await expect(
          panel.getByText(fileRejection.help, {
            exact: true,
          }),
        ).toBeVisible();
        await expect(panel.getByText(fileRejection.code)).toHaveCount(0);
        await expect(panel.getByText("Serial port returned")).toHaveCount(0);
        return;
      }
      await expect(
        panel.getByText(label("正在烧录 50%", "Flashing 50%")),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => Reflect.get(window, "firmwareFixture").starts,
        ),
      ).toBe(1);
      if (scenario === "wide") {
        await page.evaluate(() => {
          Reflect.get(window, "firmwareFixture").missing = true;
        });
        await expect(
          panel.getByText("Flash status unavailable. Checking again…"),
        ).toBeVisible();
        await expect(panel.getByText("Flashing 50%")).toHaveCount(0);
        await expect(panel.getByRole("progressbar")).toHaveCount(0);
        await expect(review).toHaveCount(0);
        await panel.screenshot({
          path: info.outputPath("firmware-missing.png"),
        });
        await page.evaluate(() => {
          Reflect.get(window, "firmwareFixture").missing = false;
        });
        await expect(panel.getByText("Flashing 50%")).toBeVisible();
        await expect(panel.getByRole("progressbar")).toBeVisible();
      }
      const admission = await page.evaluate(() =>
        Reflect.get(window, "firmwareFixture").calls.at(-1),
      );
      expect(admission).toMatchObject({
        generation: "1",
        target: { hostId, kind: "session", sessionEpoch: "1" },
        params: {
          expectedInstallRevision: refreshing ? "11" : "9",
          timeoutMs: wholeFlash ? "120008" : "129000",
          packageId: selected.packageId,
          archiveSha256: refreshing ? "c".repeat(64) : selected.archiveSha256,
          recipe: {
            recipeId: selected.recipeId,
            sourceRef: replaceImage ? replacement.reference : file.reference,
            offset: wholeFlash ? 0 : chinese ? 256 : 65536,
            confirmedEraseStart: wholeFlash ? 0 : chinese ? 256 : 65536,
            confirmedEraseEnd: wholeFlash ? 524288 : chinese ? 4864 : 73728,
          },
        },
      });
      if (chinese) {
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await menu.press("ArrowDown");
        await page
          .getByRole("menuitem", { name: "文件传输", exact: true })
          .click();
        await expect(panel.getByText("正在烧录 50%")).toBeVisible();
        const cancel = panel.getByRole("button", {
          name: "取消烧录",
          exact: true,
        });
        await expect(
          panel.getByText("目标 · COM5 · device · 会话 session · 代次 1"),
        ).toBeVisible();
        await dialog.getByRole("tab", { name: "固件", exact: true }).focus();
        await page.keyboard.down("Enter");
        await cancel.focus();
        await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").cancelAttempts,
          ),
        ).toBe(0);
        await cancel.click();
        const failure = panel.getByText("未确认取消，请核对烧录状态后重试。");
        await expect(failure).toBeVisible();
        await expect(cancel).toBeEnabled();
        await panel.screenshot({
          path: info.outputPath("firmware-cancel-failed.png"),
        });
        await cancel.press("Enter");
        await expect(failure).toHaveCount(0);
        await expect(cancel).toBeDisabled();
        await expect
          .poll(() =>
            page.evaluate(
              () => Reflect.get(window, "firmwareFixture").cancelAttempts,
            ),
          )
          .toBe(2);
        await expect(panel.getByText("正在等待烧录停止…")).toBeVisible();
      }
      await page.evaluate(() => {
        Reflect.get(window, "firmwareFixture").finish = true;
      });
      const receipt = panel.locator("details").filter({
        hasText: label("烧录回执", "Flash receipt"),
      });
      const field = (name: string) =>
        receipt
          .getByText(name, { exact: true })
          .locator("xpath=following-sibling::dd[1]");
      const id = field(label("操作 ID", "Operation ID"));
      await expect(receipt.locator("summary")).toBeVisible();
      await expect(id).toBeHidden();
      await receipt.locator("summary").press("Enter");
      await expect(id).toBeVisible();
      await expect(id).toHaveText(operationId);
      if (unknown) {
        const status = panel.getByRole("status").filter({
          hasText:
            scenario === "reserved"
              ? "Tool exit is unconfirmed. The port remains reserved."
              : "Flashing outcome unknown. Check the device before retrying.",
        });
        await expect(status).toBeVisible();
        await expect(status).not.toContainText(
          /Write verified|Serial port returned/,
        );
        await expect(receipt.locator("dt")).toHaveText(["Operation ID"]);
        await expect(receipt.locator("dd")).toHaveText([operationId]);
        await expect(receipt).not.toContainText(
          /Write verified|Serial port returned/,
        );
        await expect(review).toBeDisabled();
        return;
      }
      await expect(field(label("固件 SHA-256", "Firmware SHA-256"))).toHaveText(
        "a".repeat(64),
      );
      await expect(field(label("工具", "Tool"))).toHaveText(
        `${selected.toolId} ${selected.toolVersion}`,
      );
      await expect(
        receipt.locator("dt").filter({ hasText: /Readback|读回/ }),
      ).toHaveCount(0);
      const exitCode = label("写入退出码", "Write exit code");
      if (returnFailed) {
        const failedWrite = scenario === "both-failed";
        await expect(
          panel.getByText("Could not return the serial port.", {
            exact: false,
          }),
        ).toBeVisible();
        await expect(panel.getByText("Serial port returned")).toHaveCount(0);
        await expect(receipt.getByText(/Reopened session/)).toHaveCount(0);
        await expect(
          panel.getByText(failedWrite ? "TOOL_FAILED" : "Write verified", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(field(exitCode)).toHaveText(failedWrite ? "7" : "0");
        await expect(field("Port return error")).toHaveText("REQUIRES_REBIND");
        await expect(
          panel.getByText("REQUIRES_REBIND", { exact: true }),
        ).toHaveCount(1);
        await expect(
          panel.getByText("Write verified", { exact: true }),
        ).toHaveCount(failedWrite ? 0 : 1);
        await panel.screenshot({
          path: info.outputPath("firmware-return-error.png"),
        });
        return;
      }
      if (chinese)
        await expect(
          panel.getByText("设备内容可能已改变，请先核对再启动。"),
        ).toBeVisible();
      await expect(field(label("重开会话", "Reopened session"))).toHaveText(
        "session",
      );
      if (chinese)
        await expect(receipt.getByText(exitCode, { exact: true })).toHaveCount(
          0,
        );
      else await expect(field(exitCode)).toHaveText("0");
      await expect(
        field(label("重开会话代次", "Reopened session epoch")),
      ).toHaveText("2");
      await expect(
        field(label("确认擦除范围", "Confirmed erase range")),
      ).toHaveText(range);
      await expect(
        panel.getByText(label("烧录已取消", "Write verified")),
      ).toBeVisible();
      await expect(
        panel.getByText(label("串口已交还", "Serial port returned")),
      ).toBeVisible();
      if (replaced || scenario === "removed-recipe") {
        await expect(flashTool).toHaveAccessibleDescription(
          /Previous recipe unavailable/,
        );
        await expect(review).toHaveCount(0);
        await flashTool.click();
        await page
          .getByRole("option", {
            name: replaced ? selectedLabel : "Serial Flash Fixture 1.0.0",
            exact: true,
          })
          .click();
        await expect(offset).toHaveValue("0x0");
        await expect(filename).toHaveValue("");
        await expect(review).toBeDisabled();
        expect(
          await page.evaluate(
            () => Reflect.get(window, "firmwareFixture").starts,
          ),
        ).toBe(1);
        return;
      }
      await expect(flashTool).toContainText(
        `${selected.displayName} ${selected.toolVersion}`,
      );
      await expect(flashTool).toHaveAttribute("title", selectedLabel);
      if (chinese) {
        const identity = "reference.serial-fixture / board.flash";
        await expect(flashTool).toHaveAccessibleDescription(identity);
        await expect(
          panel.locator("p").and(panel.getByText(identity, { exact: true })),
        ).toBeVisible();
      }
      await expect(filename).toHaveValue("");
      await expect(review).toBeDisabled();
      if (!wholeFlash) {
        await expect(offset).toHaveValue(chinese ? "0x100" : "0x10000");
        const previous = await receipt.locator("dd").allTextContents();
        await offset.fill("0x0");
        await expect(offset).toHaveValue("0x0");
        await expect(receipt.locator("dd")).toHaveText(previous);
      }
      if (chinese) {
        await receipt.scrollIntoViewIfNeeded();
        expect(
          await receipt.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: info.outputPath("firmware-receipt.png") });
    },
  );
}
