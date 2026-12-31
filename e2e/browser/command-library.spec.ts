/// <reference lib="dom" />
import { releaseAfterChange, releaseAfterEdit } from "./schedule-activation";
import { confirmWhilePressed, holdEnter, withComposition } from "./keyboard";
import { pasteLines } from "./automation-hex";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  CommandDraft,
  CommandGroup,
  CommandLibraryChange,
  CommandLibraryReadParams,
} from "@serial-workbench/contracts";
import { operation } from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

const title = "Command library";
const bodyFileName = "fixture-payload-with-null-and-high-bytes.bin";
const smallBodyBytes = Buffer.from([0, 255, 36, 123]);

declare global {
  interface Window {
    commandLibraryFixture: {
      opens: number;
      acceptedWrites: number;
      lastMove?: Extract<CommandLibraryChange, { kind: "moveCommand" }>;
      bodyReads: number;
    };
  }
}

async function mockLibrary(
  page: Page,
  options: {
    template?: string;
    holdFirstOpen?: boolean;
    note?: string;
    empty?: boolean;
    groupNames?: string[];
    secondGroupPage?: boolean;
    commandNames?: string[];
    fileLength?: string;
    holdBodyRead?: boolean;
    language?: "en" | "zh";
  } = {},
) {
  const libraryTitle = options.language === "zh" ? "命令库" : title;
  const bodyBytes =
    options.fileLength === "21845"
      ? Buffer.alloc(21_845, 0xa5)
      : smallBodyBytes;
  const bodyFile =
    options.fileLength === undefined
      ? undefined
      : {
          reference: {
            hostId: "workbench-gui-host",
            kind: "file",
            id: "command-body-fixture",
            revision: "1",
          } as const,
          name: bodyFileName,
          length: options.fileLength,
          mime: "application/octet-stream",
        };
  await seedWorkbenchFixture(page, {
    language: options.language ?? "en",
    theme: options.language === "zh" ? "dark" : "light",
    transferSource: bodyFile,
    sharedSettings: {
      terminal: {
        receiveMode: "text",
        sendMode: "text",
        lineEnding: { kind: "lf" },
      },
    },
    captureTails: {
      results: {},
      workspaces: { other: { ...defaults.workspace, name: "Bench B" } },
    },
  });
  await page.goto("./#/");
  const entry = page.getByRole("button", { name: libraryTitle, exact: true });
  await expect(entry).toBeVisible();
  await page.evaluate(
    ({ receiptJson, options, bodyFile, bytesBase64, fingerprint }) => {
      const base = JSON.parse(
        receiptJson,
      ) as import("@serial-workbench/contracts").Operation;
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
      if (!native) throw new Error("Missing native fixture");
      const previous = native.invoke.bind(native);
      const groups = new Map<string, CommandGroup[]>([
        [
          "default",
          [
            { id: "g1", name: options.groupNames?.[0] ?? "Modem" },
            { id: "g2", name: options.groupNames?.[1] ?? "Controller" },
          ],
        ],
        ["other", [{ id: "g3", name: "Bench B commands" }]],
      ]);
      if (options.secondGroupPage) {
        const rows = groups.get("default")!;
        rows.unshift(
          ...Array.from({ length: 32 }, (_, index) => ({
            id: "bench-" + index,
            name: "Bench " + String(index).padStart(2, "0"),
          })),
        );
        rows.sort((a, b) => a.name.localeCompare(b.name));
      }
      const commands: CommandDraft[] = Array.from(
        { length: 33 },
        (_, index) => ({
          summary: {
            id: "c" + index,
            groupId: "g1",
            name: options.commandNames?.[index] ?? "Command " + index,
            note: index === 0 ? (options.note ?? "") : "",
          },
          body:
            index === 0
              ? (options.template ?? "S=${slot}/$${raw}/${slot}/${optional}")
              : index === 1
                ? "41 ${byte}"
                : index === 2
                  ? "41 42"
                  : "AT",
          mode: index === 1 || index === 2 ? "hex" : "text",
          encoding: index === 0 ? "utf-16le" : "utf-8",
          lineEnding:
            index === 0
              ? { kind: "crlf" }
              : index === 1
                ? { kind: "none" }
                : index === 2
                  ? { kind: "custom", bytesBase64: "AP8=" }
                  : undefined,
        }),
      );
      if (options.empty) {
        groups.set("default", []);
        commands.length = 0;
      }
      let revision = 0;
      window.addEventListener("change-command-elsewhere", () => {
        // 原生读取返回独立快照。模拟外部保存时不要改写已经交给编辑器的旧版本。
        const original = commands[0]!;
        commands[0] = {
          ...original,
          summary: { ...original.summary, name: "Renamed externally" },
        };
        revision++;
      });
      let denyCommands = false;
      window.addEventListener("deny-command-page", () => {
        denyCommands = true;
      });
      window.addEventListener("allow-command-page", () => {
        denyCommands = false;
      });
      let allowedToSettle = false;
      let failNextSave = false;
      window.commandLibraryFixture = {
        opens: 0,
        acceptedWrites: 0,
        bodyReads: 0,
      };
      let pending:
        | { id: string; change?: CommandLibraryChange; workspace: string }
        | undefined;
      let hold = options.holdFirstOpen;
      let cancelFirstSourcePick = true;
      const fileRef = (id: string) => ({
        hostId: base.executionHostId,
        kind: "file",
        id,
        revision: "1",
      });
      window.addEventListener("allow-library-save", () => {
        allowedToSettle = true;
      });
      window.addEventListener("fail-library-save", () => {
        failNextSave = true;
      });
      function read(workspace: string, params: CommandLibraryReadParams) {
        if (params.revision != null && params.revision !== String(revision))
          throw { code: "REVISION_CONFLICT" };
        const selection = params.selection;
        if (selection.view === "entry") {
          const command = commands.find(
            ({ summary }) => summary.id === selection.id,
          );
          if (!command) throw new Error("Missing fixture command");
          return {
            revision: String(revision),
            records: { view: "entry", command },
          };
        }
        const rows =
          selection.view === "groups"
            ? (groups.get(workspace) ?? [])
            : commands
                .filter(({ summary }) => summary.groupId === selection.groupId)
                .map(({ summary }) => summary);
        const start = selection.after
          ? rows.findIndex(({ id }) => id === selection.after) + 1
          : 0;
        if (selection.after && (!start || params.revision == null))
          throw new Error("Invalid or unversioned library page boundary");
        const items = rows.slice(start, start + 32);
        return {
          revision: String(revision),
          records: {
            view: selection.view,
            [selection.view]: items,
            nextCursor: rows.length > start + 32 ? items.at(-1)?.id : undefined,
          },
        };
      }
      function acknowledge() {
        if (!pending) throw new Error("Unexpected operation poll");
        const { id, change, workspace } = pending;
        const receipt = {
          ...base,
          operationId: id,
          requestId: id,
          rootOperationId: id,
          actionId: change
            ? "workspace.commands.change"
            : "workspace.commands.import",
          target: {
            kind: "workspace",
            id: workspace,
            hostId: base.executionHostId,
          },
          revealTarget: { pageId: "workbench", workspaceId: workspace },
        };
        if (!allowedToSettle) return { ...receipt, state: "queued" };
        if (!change)
          groups
            .get(workspace)
            ?.push({ id: "imported", name: "Imported archive" });
        else if (change.kind === "saveGroup") {
          const rows = groups.get(workspace);
          if (!rows) throw new Error("Missing fixture workspace");
          const index = rows.findIndex(({ id }) => id === change.group.id);
          if (index < 0) rows.push(change.group);
          else rows[index] = change.group;
        } else if (change.kind === "saveCommand") {
          if (failNextSave) {
            pending = undefined;
            failNextSave = false;
            return {
              ...receipt,
              state: "failed",
              revision: "2",
              error: {
                code: "STORAGE_FULL",
                message: "Fixture storage full",
                retryable: false,
              },
            };
          }
          const index = commands.findIndex(
            ({ summary }) => summary.id === change.command.summary.id,
          );
          if (index < 0) commands.push(change.command);
          else commands[index] = change.command;
        } else if (change.kind === "deleteCommand") {
          const index = commands.findIndex(
            ({ summary }) => summary.id === change.id,
          );
          if (index < 0) throw new Error("Unknown command");
          commands.splice(index, 1);
        } else if (change.kind === "deleteGroup") {
          const rows = groups.get(workspace);
          if (
            !rows?.some(({ id }) => id === change.id) ||
            commands.some(({ summary }) => summary.groupId === change.id)
          )
            throw new Error("Expected an empty group");
          groups.set(
            workspace,
            rows.filter(({ id }) => id !== change.id),
          );
        } else if (change.kind === "moveCommand") {
          const source = commands.findIndex(
            ({ summary }) => summary.id === change.id,
          );
          const item = commands[source];
          if (!item) throw new Error("Missing command to move");
          commands.splice(source, 1);
          const destination = commands.findIndex(
            ({ summary }) => summary.id === change.before,
          );
          item.summary.groupId = change.groupId;
          commands.splice(
            destination < 0 ? commands.length : destination,
            0,
            item,
          );
        } else throw new Error("Unexpected fixture change");
        pending = undefined;
        return {
          ...receipt,
          state: "succeeded",
          revision: "2",
          result: {
            kind: "command_library_revision",
            value: { revision: String(++revision) },
          },
        };
      }
      native.invoke = (async (
        command: string,
        args: Record<string, unknown> = {},
      ) => {
        if (
          bodyFile &&
          (command === "host_request" || command === "host_raw_request")
        ) {
          const query = (
            args.request as {
              params?: import("@serial-workbench/contracts").Call;
            }
          ).params;
          if (query?.target.id === bodyFile.reference.id) {
            if (
              command === "host_request" &&
              query.actionId === "file.metadata"
            )
              return {
                ok: true,
                result: {
                  kind: "file_metadata",
                  value: {
                    fileRef: bodyFile.reference,
                    purpose: "read_file",
                    length: bodyFile.length,
                    fingerprint,
                  },
                },
              };
            if (
              command === "host_raw_request" &&
              query.actionId === "file.read"
            ) {
              if (
                query.params.offset !== "0" ||
                query.params.maxBytes !== bodyFile.length
              )
                throw new Error(
                  "Command file was not read at its verified size",
                );
              window.commandLibraryFixture.bodyReads++;
              if (options.holdBodyRead)
                await new Promise<void>((resolve) =>
                  window.addEventListener(
                    "release-command-body",
                    () => resolve(),
                    { once: true },
                  ),
                );
              return {
                ok: true,
                result: {
                  kind: "file_read",
                  value: {
                    fileRef: bodyFile.reference,
                    offset: "0",
                    nextOffset: bodyFile.length,
                    totalBytes: bodyFile.length,
                    fingerprint,
                    bytesBase64,
                    atEnd: true,
                  },
                },
              };
            }
          }
        }
        if (command === "host_open_command_library") {
          window.commandLibraryFixture.opens++;
          const workspace = String(args.workspaceId);
          if (hold) {
            hold = false;
            await new Promise<void>((resolve) =>
              window.addEventListener("release-library-open", () => resolve(), {
                once: true,
              }),
            );
          }
          return read(workspace, { selection: { view: "groups" } });
        }
        if (
          command === "choose_file_resource" &&
          (args.role === "commandArchiveSource" ||
            args.role === "commandArchiveTarget")
        ) {
          const role = args.role;
          window.workbenchFixture.filePickerCalls.push({
            role,
            generation: String(args.generation),
            captureNameHint: null,
          });
          if (role === "commandArchiveSource" && cancelFirstSourcePick) {
            cancelFirstSourcePick = false;
            return null;
          }
          return {
            reference: fileRef(
              role === "commandArchiveSource"
                ? "archive-source"
                : "archive-target",
            ),
            name: "commands.swb-commands.jsonl",
            mime: "application/jsonl",
            length: "24",
          };
        }
        if (command === "host_apply_document_intent") {
          const intent = args.intent as {
            kind: string;
            workspaceId: string;
            expectedRevision: string;
            params: CommandLibraryChange & { fileRef?: { id: string } };
          };
          if (
            intent.kind === "commandLibraryChange" ||
            intent.kind === "commandLibraryImport"
          ) {
            if (
              intent.kind === "commandLibraryImport" &&
              intent.params.fileRef?.id !== "archive-source"
            )
              throw new Error("Import lost the chosen archive reference");
            if (String(revision) !== intent.expectedRevision)
              throw { code: "REVISION_CONFLICT" };
            window.commandLibraryFixture.acceptedWrites += 1;
            if (intent.params.kind === "moveCommand")
              window.commandLibraryFixture.lastMove = intent.params;
            pending = {
              id: crypto.randomUUID(),
              change:
                intent.kind === "commandLibraryChange"
                  ? intent.params
                  : undefined,
              workspace: intent.workspaceId,
            };
            allowedToSettle = false;
            return acknowledge();
          }
        }
        if (command === "host_request") {
          const request = args.request as {
            method: string;
            params?: import("@serial-workbench/contracts").Call;
          };
          const query = request.params;
          if (
            request.method === "action.invoke" &&
            query?.actionId === "workspace.commands.export"
          ) {
            const file = query.params.fileRef as { id: string };
            if (
              file?.id !== "archive-target" ||
              query.expectedRevision !== String(revision) ||
              query.target.id !== "default"
            )
              throw new Error(
                "Export lost the workspace revision or selected file",
              );
            window.workbenchFixture.invocations.push(query);
            return {
              ok: true,
              result: {
                operation: {
                  ...base,
                  actionId: "workspace.commands.export",
                  target: query.target,
                  result: {
                    kind: "reference",
                    value: { resultRef: fileRef("published-archive") },
                  },
                },
              },
            };
          }
          if (query?.actionId === "workspace.commands.read") {
            window.workbenchFixture.queryInputs.push(query);
            if (
              denyCommands &&
              (query.params as unknown as CommandLibraryReadParams).selection
                .view === "commands"
            ) {
              return {
                ok: false,
                error: {
                  code: "PERMISSION_DENIED",
                  message: "Read denied",
                  retryable: false,
                },
              };
            }
            const result = read(
              query.target.id,
              query.params as unknown as CommandLibraryReadParams,
            );
            return {
              ok: true,
              result: { kind: "command_library", value: result },
            };
          }
          if (
            query?.actionId === "operation.get" &&
            pending &&
            query.params.operationId === pending.id
          ) {
            window.workbenchFixture.queryInputs.push(query);
            return {
              ok: true,
              result: {
                kind: "operation",
                value: { operation: acknowledge() },
              },
            };
          }
        }
        return previous(command, args);
      }) as typeof native.invoke;
    },
    {
      receiptJson: JSON.stringify({
        ...operation(crypto.randomUUID()),
        executionHostId: "workbench-gui-host",
        actorId: "workbench-gui-actor",
        owner: { kind: "host", id: "workbench-gui-host" },
      }),
      options,
      bodyFile,
      bytesBase64: bodyBytes.toString("base64"),
      fingerprint: createHash("sha256").update(bodyBytes).digest("hex"),
    },
  );
  const dialog = page.getByRole("dialog", { name: libraryTitle, exact: true });
  return { entry, dialog };
}

function libraryReadCount(page: Page) {
  return page.evaluate(
    () =>
      window.workbenchFixture.queryInputs.filter(
        (item) => item.actionId === "workspace.commands.read",
      ).length,
  );
}

async function moveCaretToEnd(field: Locator) {
  // macOS 的 End 可以只滚动视图。先全选，再用右方向键将选区折叠到末尾。
  await field.press("ControlOrMeta+a");
  await field.press("ArrowRight");
  const end = (await field.inputValue()).length;
  await expect(field).toHaveJSProperty("selectionStart", end);
  await expect(field).toHaveJSProperty("selectionEnd", end);
}

async function letSaveFinish(page: Page, operations: number) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Set(
            window.workbenchFixture.queryInputs
              .filter(({ actionId }) => actionId === "operation.get")
              .map(({ params }) => params.operationId),
          ).size,
      ),
    )
    .toBe(operations);
  await page.evaluate(() =>
    window.dispatchEvent(new Event("allow-library-save")),
  );
}

for (const language of ["zh", "en"] as const) {
  test(`group editor fits the form and restores its entry (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize(
      zh ? { width: 1400, height: 925 } : { width: 375, height: 360 },
    );
    const group = zh
      ? "生产线 L03 / 温控器固件参数校验工装 / 站位 A"
      : "Controller-" + "X".repeat(55);
    const { entry, dialog } = await mockLibrary(page, {
      language,
      groupNames: [group],
    });
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await entry.click();
    await button(group).click();
    const listHeight = await dialog.evaluate((el) => el.clientHeight);
    for (const [create, label] of [
      [false, zh ? "编辑分组" : "Edit group"],
      [true, zh ? "新建分组" : "New group"],
    ] as const) {
      await button(label).click();
      const input = dialog.getByRole("textbox", {
        name: zh ? "名称" : "Name",
        exact: true,
      });
      await expect(input).toBeFocused();
      await expect(
        dialog.getByRole("group", {
          name: create ? label : label + " " + group,
          exact: true,
        }),
      ).toBeVisible();
      const back = button(zh ? "返回列表" : "Back to list");
      await expect(back).toBeInViewport({ ratio: 1 });
      await expect(input).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() => dialog.evaluate((el) => el.clientHeight))
        .toBeLessThan(listHeight * 0.9);
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await dialog.screenshot({
        path: info.outputPath(create ? "new-group.png" : "edit-group.png"),
      });
      await back.press("Enter");
      await expect(button(label)).toBeFocused();
      await expect
        .poll(() => dialog.evaluate((el) => el.clientHeight))
        .toBe(listHeight);
    }
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`command lists keep notes and actions aligned (${language})`, async ({
    page,
  }, info) => {
    const wide = language === "zh";
    await page.setViewportSize(
      wide ? { width: 1400, height: 925 } : { width: 410, height: 640 },
    );
    const note = wide
      ? "读取当前设备状态"
      : "Read the current device status " + "A".repeat(110);
    const { entry, dialog } = await mockLibrary(page, { language, note });
    await entry.click();
    const modem = dialog.getByRole("button", { name: "Modem", exact: true });
    await expect(modem).toBeVisible();
    await expect(
      dialog.getByText(
        wide ? "选择分组后查看命令。" : "Select a group to view its commands.",
      ),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath("choose-group.png") });
    await modem.click();
    const commands = dialog.getByRole("region", { name: "Modem", exact: true });
    const row = commands.getByRole("listitem").first();
    const name = row.getByRole("button", { name: "Command 0", exact: true });
    const move = row.getByRole("button", {
      name: wide ? "移动 Command 0" : "Move Command 0",
      exact: true,
    });
    await expect(row.getByText(note)).toBeVisible();
    await expect(move).toBeVisible();
    await page.screenshot({
      path: info.outputPath("library-" + language + ".png"),
    });
    await expect(commands.getByRole("navigation")).toBeInViewport({ ratio: 1 });
    await expect(
      commands.getByRole("listitem").nth(wide ? 9 : 4),
    ).toBeInViewport({ ratio: 1 });
    const top = (element: Locator) =>
      element.evaluate((el) => el.getBoundingClientRect().top);
    if (wide)
      expect(
        Math.abs((await top(modem)) - (await top(name))),
      ).toBeLessThanOrEqual(1);
    expect(Math.abs((await top(name)) - (await top(move)))).toBeLessThanOrEqual(
      1,
    );
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await dialog
      .getByRole("button", { name: "Controller", exact: true })
      .click();
    await expect(
      dialog.getByText(wide ? "从其他分组移入" : "move one from another group"),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const wide of [true, false]) {
  test(`command names with a shared prefix remain distinct when moving (${wide ? "wide" : "narrow"})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(
      wide ? { width: 1400, height: 925 } : { width: 410, height: 640 },
    );
    const station = "生产线 L03 / 温控器固件参数校验工装 / 站位 ";
    const channel =
      "读取实时工况 / 执行器运动控制 / 通道 001 总线反馈字 / 限位开关状态 / ";
    const groups: [string, string] = [station + "A", station + "B"];
    const names: [string, string] = [channel + "前端", channel + "后端"];
    const { entry, dialog } = await mockLibrary(page, {
      groupNames: groups,
      commandNames: names,
    });
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await entry.click();
    await button(groups[0]).click();
    await expect(button(names[0])).toBeVisible();
    async function expectNames() {
      const labels = [...groups, ...names].map((name) =>
        button(name).getByText(name, { exact: true }),
      );
      labels.push(
        dialog.getByRole("heading", { name: groups[0], exact: true }),
      );
      for (const label of labels) {
        expect(
          await label.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              el.scrollHeight <= el.clientHeight + 1,
          ),
        ).toBe(true);
      }
      expect(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
    }
    await expectNames();
    await button(names[1]).focus();
    await dialog.screenshot({ path: info.outputPath("identities.png") });
    await page.keyboard.press("Tab");
    const move = button("Move " + names[1]);
    await expect(move).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(button("Place before " + names[0])).toBeVisible();
    await expectNames();
    await dialog.screenshot({ path: info.outputPath("destinations.png") });
    await button("Cancel").click();
    await expect(move).toBeFocused();
    await button(names[1]).press("Enter");
    await expect(
      dialog.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveValue(names[1]);
    await expect(
      dialog.getByRole("textbox", { name: /Command body/ }),
    ).toHaveValue("41 ${byte}");
    await expect(button("Close")).toHaveCount(1);
    await button("Back to list").click();
    await expect(button(names[1])).toBeFocused();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("closing while the command panel loads keeps the draft and opens a fresh session", async ({
  page,
}) => {
  const {
    release,
    pattern: chunk,
    requests,
  } = await holdWorkbenchChunk(page, "command-library-panel");
  const { entry, dialog } = await mockLibrary(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const opens = () => page.evaluate(() => window.commandLibraryFixture.opens);
  try {
    await draft.fill("KEEP");
    expect(requests()).toBe(0);
    expect(await opens()).toBe(0);
    await entry.click();
    await expect(dialog.getByRole("status")).toHaveText("Loading…");
    await expect.poll(requests).toBe(1);
    await expect.poll(opens).toBe(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
    await draft.fill("KEEP EDITING");
    const completed = page.waitForResponse(chunk);
    release();
    await completed;
  } finally {
    release();
  }
  await expect(dialog).toBeHidden();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP EDITING");
  await entry.click();
  await expect(
    dialog.getByRole("button", { name: "Modem", exact: true }),
  ).toBeVisible();
  expect(await opens()).toBe(2);
  expect(requests()).toBe(1);
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await expect(draft).toHaveValue("KEEP EDITING");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("reloading a newer library revision clears a pending command move", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Move Command 0").click();
  await expect(button("Place before Command 1")).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("change-command-elsewhere")),
  );
  await button("Place before Command 2").click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await button("Reload").click();
  await expect(button("Renamed externally")).toBeVisible();
  await expect(button("Place before Command 1")).toHaveCount(0);
  await expect(button("Place at end of group")).toHaveCount(0);
  await expect(button("Move Renamed externally")).toBeVisible();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("placing a command in its current position leaves the library revision intact", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  const move = button("Move Command 0");
  await move.click();
  await expect(move).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(move).toHaveAttribute("aria-pressed", "false");
  await expect(move).toBeFocused();
  await page.keyboard.press("Enter");
  await button("Cancel").click();
  await expect(move).toBeFocused();
  await page.keyboard.press("Enter");
  await button("Place before Command 1").click();
  await expect(move).toBeFocused();
  await expect(button("Place at end of group")).toHaveCount(0);
  await button("Next page").click();
  await button("Move Command 32").click();
  await button("Place at end of group").click();
  await expect(button("Place at end of group")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("a command move receipt leaves focus on the dialog close button when the user moves away", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Move Command 2").click();
  await button("Place before Command 0").click();
  await expect(
    dialog.getByRole("status").filter({ hasText: "Loading" }),
  ).toBeVisible();
  const close = button("Close");
  await close.focus();
  await expect(close).toBeFocused();
  await letSaveFinish(page, 1);
  await expect(button("Move Command 2")).toBeEnabled();
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toBeVisible();
  await expect(close).toBeFocused();
  await button("Move Command 2").press("Enter");
  await expect(dialog.getByText("Move Command 2 from Modem")).toBeVisible();
  const saved = dialog.getByText("Command library saved", { exact: true });
  await expect(saved).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("move-after-save.png") });
  await page.keyboard.press("Escape");
  await expect(button("Move Command 2")).toBeFocused();
  await expect(saved).toHaveCount(0);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a held place at end action cannot follow the selected destination", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  await button("Move Command 0").click();
  const end = button("Place at end of group");
  await releaseAfterChange(page, end, "pointer", async () => {
    await button("Controller").press("Enter");
    await expect(button("Controller")).toHaveAttribute("aria-pressed", "true");
    await expect(end).toBeFocused();
  });
  await expect(end).toHaveAccessibleDescription(
    /Move Command 0 from Modem.*Controller/,
  );
  await expect(
    dialog.getByText(/Select “Place at end of group”/),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("held-destination.png") });
  expect(
    await page.evaluate(() => window.commandLibraryFixture.lastMove),
  ).toBeUndefined();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await end.press("Enter");
  await letSaveFinish(page, 1);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.lastMove),
  ).toMatchObject({ id: "c0", groupId: "g2" });
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const kind of ["command", "group"] as const) {
  test(`library composition keeps preedit out of saved ${kind}`, async ({
    page,
  }, info) => {
    const { entry, dialog } = await mockLibrary(page);
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await entry.click();
    await button("Modem").click();
    const group = kind === "group";
    await button(group ? "Edit group" : "Command 3").click();
    const field = group
      ? dialog.getByRole("textbox", { name: "Name", exact: true })
      : dialog.getByRole("textbox", { name: /Command body/ });
    const initial = group ? "Modem" : "AT";
    const undo = button("Undo edit");
    const redo = button("Redo edit");
    const save = button("Save");
    await moveCaretToEnd(field);
    await withComposition(page, async (compose, commit) => {
      await compose("ce");
      await compose("ceshi");
      await expect(field).toHaveValue(initial + "ceshi");
      await dialog.screenshot({
        path: info.outputPath("composing-" + kind + ".png"),
      });
      for (const action of [button("Cancel"), button("Delete"), undo, redo]) {
        await expect(action).toBeDisabled();
        const box = await action.boundingBox();
        if (!box) throw new Error("Missing command action");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(field).toBeFocused();
      }
      await confirmWhilePressed(page, save, async () => {
        await expect(field).toBeFocused();
        await commit("测试");
      });
      await expect(field).toHaveValue(initial + "测试");
      await undo.click();
      await expect(field).toHaveValue(initial);
      await moveCaretToEnd(field);
      await compose("quxiao");
      await expect(redo).toBeDisabled();
      await compose("");
      await expect(field).toHaveValue(initial);
      await expect(undo).toBeDisabled();
      await expect(save).toBeDisabled();
      await redo.click();
    });
    await expect(field).toHaveValue(initial + "测试");
    await dialog.screenshot({
      path: info.outputPath("confirmed-" + kind + ".png"),
    });
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    await save.press("Enter");
    await letSaveFinish(page, 1);
    await button(group ? "Modem测试" : "Command 3").click();
    if (group) await button("Edit group").click();
    await expect(field).toHaveValue(initial + "测试");
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const kind of ["group", "command"] as const) {
  test(`a held library save cannot write an edited ${kind}`, async ({
    page,
  }, info) => {
    const { entry, dialog } = await mockLibrary(page);
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await entry.click();
    await button("Modem").click();
    await button(kind === "group" ? "Edit group" : "Command 3").click();
    const name = dialog.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Step one");
    const save = button("Save");
    await releaseAfterEdit(page, save, name, "Step two");
    await expect(name).toBeFocused();
    await releaseAfterEdit(page, button("Cancel"), name, "Step three");
    await expect(name).toBeFocused();
    await button("Delete").press("Enter");
    await expect(button("Confirm deletion")).toBeFocused();
    const deletion = dialog.getByRole("button", {
      name: /^(Delete|Confirm deletion)$/,
    });
    await releaseAfterEdit(page, deletion, name, "Step four");
    await expect(button("Delete")).toBeVisible();
    await dialog.screenshot({ path: info.outputPath("held-save.png") });
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Step four");
    await save.press("Enter");
    await letSaveFinish(page, 1);
    await expect(button("Step four")).toBeVisible();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("the last command of a non-final page can still move to the group end", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Move Command 31").click();
  await button("Place at end of group").click();
  await letSaveFinish(page, 1);
  await expect(button("Command 32")).toBeVisible();
  await expect(button("Command 31")).toHaveCount(0);
  await expect(
    dialog.getByRole("heading", { name: "Modem", exact: true }),
  ).toBeFocused();
  await button("Next page").click();
  await expect(button("Command 31")).toBeVisible();
});

test("choosing a move target blocks dragging a different command to another group", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  await button("Move Command 0").click();
  const source = dialog.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "Command 2", exact: true }),
  });
  await dialog.screenshot({ path: info.outputPath("library-moving.png") });
  await source.dragTo(button("Controller"));
  expect(
    await page.evaluate(() => window.commandLibraryFixture.lastMove),
  ).toBeUndefined();
  await expect(button("Place before Command 2")).toBeEnabled();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await button("Cancel").click();
  await source.dragTo(button("Controller"));
  await letSaveFinish(page, 1);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.lastMove),
  ).toMatchObject({ id: "c2", groupId: "g2" });
  await expect(button("Command 2")).toHaveCount(0);
  await expect(button("Command 0")).toBeVisible();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("cancelling a command move returns to the filtered source page and keeps the library open", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  const filter = dialog.getByRole("searchbox");
  await filter.fill("command 32");
  await filter.press("PageDown");
  const source = button("Move Command 32");
  for (const escape of [false, true]) {
    await source.click();
    await button("Previous page").click();
    await expect(button("Place before Command 0")).toBeFocused();
    await button("Controller").click();
    const end = button("Place at end of group");
    await expect(end).toBeEnabled();
    await expect(
      dialog.getByText("Move Command 32 from Modem", { exact: true }),
    ).toBeVisible();
    const reads = await libraryReadCount(page);
    if (escape) {
      await expect(end).toBeFocused();
      await page.keyboard.press("Escape");
    } else {
      await dialog.screenshot({
        path: info.outputPath("library-cross-group.png"),
      });
      await button("Cancel").click();
    }
    await expect(source).toBeFocused();
    expect(await libraryReadCount(page)).toBe(reads);
    await expect(filter).toHaveValue("command 32");
    await expect(button("Modem")).toHaveAttribute("aria-pressed", "true");
    await expect(button("Previous page")).toBeEnabled();
  }
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("opening the group editor ends a move without leaving a hidden target", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  await button("Move Command 0").click();
  await button("Edit group").click();
  await button("Back to list").click();
  await expect(button("Edit group")).toBeFocused();
  await expect(button("Move Command 0")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(button("Place before Command 2")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

for (const change of ["resize", "filter", "blur"] as const) {
  test(`a ${change} during a command drag cancels the old group drop but allows a fresh move`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1100, height: 760 });
    const { entry, dialog } = await mockLibrary(page, { language: "zh" });
    const draft = page.getByRole("textbox", { name: "发送草稿", exact: true });
    await draft.fill("AT+STATUS");
    await entry.click();
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await button("Modem").click();
    const filter = dialog.getByRole("searchbox");
    await filter.fill("command 2");
    const source = button("Command 2");
    const group = button("Controller");
    const mark = dialog.locator("[data-command-drop]");
    await source.hover();
    await page.mouse.down();
    async function overGroup() {
      const box = (await group.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
        steps: 8,
      });
    }
    await overGroup();
    await expect(mark).toHaveAttribute("data-command-drop", "group");
    if (change === "resize") {
      await page.setViewportSize({ width: 980, height: 690 });
    } else if (change === "blur") {
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    } else {
      await filter.fill("command 21");
      await expect(source).toBeHidden();
    }
    await overGroup();
    await dialog.screenshot({
      path: info.outputPath("cancel-" + change + ".png"),
    });
    await expect.soft(mark).toHaveCount(0, { timeout: 1500 });
    await page.mouse.up();
    expect(
      await page.evaluate(() => ({
        writes: window.commandLibraryFixture.acceptedWrites,
        move: window.commandLibraryFixture.lastMove,
      })),
    ).toEqual({ writes: 0, move: undefined });
    await expect(filter).toBeEnabled();
    await expect(filter).toHaveValue(
      change === "filter" ? "command 21" : "command 2",
    );
    await filter.fill("command 2");
    await source.hover();
    await page.mouse.down();
    await overGroup();
    await expect(mark).toHaveAttribute("data-command-drop", "group");
    // 大小写与首尾空格未改变筛选结果，当前拖动仍有效。
    await filter.fill(" COMMAND 2 ");
    await page.mouse.up();
    await letSaveFinish(page, 1);
    await expect(source).toBeHidden();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.lastMove),
    ).toMatchObject({ kind: "moveCommand", id: "c2", groupId: "g2" });
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(draft).toHaveValue("AT+STATUS");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("filtered dragging marks only the current row or group and Escape keeps the draft", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page, { language: "zh" });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 1100, height: 760 });
  const draft = page.getByRole("textbox", { name: "发送草稿", exact: true });
  await draft.fill("AT+STATUS");
  await entry.click();
  await button("Modem").click();
  const filter = dialog.getByRole("searchbox");
  await filter.fill("command 2");
  await button("Command 2").hover();
  await page.mouse.down();
  async function hoverTarget(name: string, kind: string) {
    const rect = await button(name).boundingBox();
    if (!rect) throw Error("Missing command target");
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2, {
      steps: 8,
    });
    const target = dialog.locator("[data-command-drop]");
    await expect(target).toHaveAttribute("data-command-drop", kind, {
      timeout: 2000,
    });
    await expect(target).toContainText(name);
    await dialog.screenshot({
      path: info.outputPath("library-drop-" + kind + ".png"),
    });
  }
  await hoverTarget("Command 21", "before");
  await hoverTarget("Controller", "group");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-command-drop]")).toHaveCount(0);
  await expect(filter).toHaveValue("command 2");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("AT+STATUS");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("dragging a command reorders it or moves it to a group only after a receipt", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  const commands = dialog.getByRole("region", { name: "Modem", exact: true });
  const first = commands.getByRole("listitem").first();
  const source = commands.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "Command 2", exact: true }),
  });
  await source.dragTo(button("Command 0"));
  await expect(first).toContainText("Command 0");
  await letSaveFinish(page, 1);
  await expect(first).toContainText("Command 2");
  await expect(button("Move Command 2")).toBeFocused();
  await source.dragTo(button("Controller"));
  await expect(first).toContainText("Command 2");
  await letSaveFinish(page, 2);
  await expect(button("Command 2")).toHaveCount(0);
  await expect(
    commands.getByRole("heading", { name: "Modem", exact: true }),
  ).toBeFocused();
  await button("Controller").click();
  await expect(
    dialog
      .getByRole("region", { name: "Controller", exact: true })
      .getByRole("listitem"),
  ).toHaveCount(1);
  await expect(button("Command 2")).toBeVisible();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(2);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("command filtering keeps page boundaries and restores move targets without writing", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page, { note: "Status check" });
  await entry.click();
  const filter = dialog.getByRole("searchbox", {
    name: "Filter this page by name or note",
  });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await expect(filter).toBeDisabled();
  await button("Modem").click();
  await expect(button("Command 31")).toBeVisible();
  const initial = await libraryReadCount(page);
  await filter.fill(" STATUS ");
  await expect(button("Command 1")).toHaveCount(0);
  await filter.press("ArrowDown");
  await expect(button("Command 0")).toBeFocused();
  await button("Move Command 0").click();
  await expect(button("Place before Command 1")).toBeVisible();
  await expect(filter).toHaveCount(0);
  await button("Cancel").click();
  await expect(button("Move Command 0")).toBeFocused();
  await expect(filter).toHaveValue(" STATUS ");
  await expect(button("Command 1")).toHaveCount(0);
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  await expect(filter).toBeFocused();
  await filter.fill("command 32");
  await expect(
    dialog.getByText("No matching commands on this page."),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("filtered-page.png") });
  expect(await libraryReadCount(page)).toBe(initial);
  await button("Next page").click();
  await expect(button("Command 32")).toBeVisible();
  await expect(filter).toHaveValue("command 32");
  expect(await libraryReadCount(page)).toBe(initial + 1);
  await button("Controller").click();
  await expect(filter).toHaveValue("");
  await expect(dialog.getByText("This group has no commands")).toBeVisible();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("command filter pages by keyboard without opening a command or changing the draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 580 });
  const { entry, dialog } = await mockLibrary(page, { language: "zh" });
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  const filter = dialog.getByRole("searchbox");
  await expect(filter).toHaveAttribute("aria-keyshortcuts", "PageUp PageDown");
  await filter.fill("Command 32");
  const initial = await libraryReadCount(page);
  await filter.press("PageUp");
  await filter.press("Shift+PageDown");
  await filter.dispatchEvent("keydown", { key: "PageDown", repeat: true });
  await filter.dispatchEvent("compositionstart", { data: "" });
  await filter.press("PageDown");
  await filter.dispatchEvent("compositionend", { data: "" });
  await expect(filter).toBeFocused();
  expect(await libraryReadCount(page)).toBe(initial);
  await filter.press("PageDown");
  await expect(button("Command 32")).toBeVisible();
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue("Command 32");
  await filter.press("PageDown");
  expect(await libraryReadCount(page)).toBe(initial + 1);
  await filter.press("ArrowDown");
  await expect(button("Command 32")).toBeFocused();
  await filter.focus();
  await filter.press("PageUp");
  await expect(button("Command 32")).toHaveCount(0);
  await expect(filter).toBeFocused();
  await expect(dialog.getByText(/Page Up.*Page Down/)).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("keyboard-pages-zh.png") });
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  await expect(button("Command 0")).toBeVisible();
  expect(await libraryReadCount(page)).toBe(initial + 2);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("saving an existing command keeps the filtered page and keyboard position", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 580 });
  const { entry, dialog } = await mockLibrary(page, { language: "zh" });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  const filter = dialog.getByRole("searchbox");
  const phrase = "  cOmMaNd 32  ";
  await filter.fill(phrase);
  await filter.press("PageDown");
  const command = button("Command 32");
  await expect(command).toBeVisible();
  await filter.press("ArrowDown");
  await expect(command).toBeFocused();
  await command.press("Enter");
  const note = dialog.getByRole("textbox", { name: "备注", exact: true });
  await note.fill("读取设备状态");
  const reads = await libraryReadCount(page);
  await button("保存").press("Enter");
  await expect(note).toBeDisabled();
  await letSaveFinish(page, 1);
  await expect(filter).toBeEnabled();
  await dialog.screenshot({
    path: info.outputPath("command-page-save-zh.png"),
  });
  await expect(filter).toHaveValue(phrase);
  await expect(command).toBeFocused();
  await button("Modem").click();
  await expect(command).toBeVisible();
  await expect(filter).toHaveValue(phrase);
  expect(await libraryReadCount(page)).toBe(reads);
  await filter.press("PageUp");
  await expect(command).toHaveCount(0);
  await filter.press("PageDown");
  await expect(command).toBeVisible();
  await command.press("Enter");
  await expect(note).toHaveValue("读取设备状态");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("pointer save on the last matching page keeps the toolbar steady and identifies the edited template", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 406, height: 640 });
  const { entry, dialog } = await mockLibrary(page);
  const draft = page.getByRole("textbox", {
    name: "Send draft",
    exact: true,
    includeHidden: true,
  });
  await draft.fill("AT+STATUS");
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  const filter = dialog.getByRole("searchbox");
  await filter.fill("Command");
  await expect(button("Command 0")).toBeVisible();
  await filter.press("PageDown");
  const command = button("Command 32");
  await expect(command).toBeVisible();
  const toolbar = () =>
    Promise.all(
      [
        filter,
        button("Import commands…"),
        button("Export commands…"),
        button("New group"),
      ].map((control) => control.boundingBox()),
    );
  const before = await toolbar();
  await command.click();
  const body = dialog.getByRole("textbox", {
    name: "Command body",
    exact: true,
  });
  await body.fill("AT+READ=${slot}");
  await dialog
    .getByRole("textbox", { name: "Note", exact: true })
    .fill("Read channel");
  const reads = await libraryReadCount(page);
  await button("Save").click();
  await letSaveFinish(page, 1);
  await expect(command).toBeFocused();
  await expect(filter).toHaveValue("Command");
  await filter.click();
  await dialog.screenshot({
    path: info.outputPath("command-page-pointer-en.png"),
  });
  expect(await toolbar()).toEqual(before);
  await expect(command).toHaveAttribute("aria-current", "true");
  await expect(command).toHaveAccessibleDescription("Read channel");
  await expect(dialog.getByRole("status")).toBeInViewport();
  expect(await libraryReadCount(page)).toBe(reads);
  await filter.press("PageUp");
  await expect(button("Command 0")).toBeVisible();
  await filter.press("PageDown");
  await expect(command).toBeVisible();
  await expect(command).not.toHaveAttribute("aria-current", "true");
  await command.click();
  await expect(body).toHaveValue("AT+READ=${slot}");
  await dialog.getByRole("textbox", { name: "Variable slot" }).fill("7");
  await expect(dialog.getByText("AT+READ=7", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("AT+STATUS");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const keepNote of [true, false]) {
  test(`renaming on the second page keeps the saved row visible (matching note: ${keepNote})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: keepNote ? 1060 : 406, height: 640 });
    const { entry, dialog } = await mockLibrary(page, {
      secondGroupPage: keepNote,
    });
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    await entry.click();
    const groupPages = dialog.getByRole("navigation", { name: "Groups" });
    if (keepNote)
      await groupPages.getByRole("button", { name: "Next page" }).click();
    await button("Modem").click();
    const filter = dialog.getByRole("searchbox");
    await filter.fill("command 32");
    await filter.press("PageDown");
    await button("Command 32").press("Enter");
    await dialog
      .getByRole("textbox", { name: "Name", exact: true })
      .fill("Read status");
    if (keepNote)
      await dialog
        .getByRole("textbox", { name: "Note", exact: true })
        .fill("Previously Command 32");
    await button("Save").click();
    await letSaveFinish(page, 1);
    await expect(filter).toHaveValue(keepNote ? "command 32" : "");
    await expect(button("Read status")).toBeFocused();
    const commandPages = dialog.getByRole("navigation", { name: "Commands" });
    await expect(
      commandPages.getByRole("button", { name: "Previous page" }),
    ).toBeEnabled();
    await expect(
      commandPages.getByRole("button", { name: "Next page" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("status")).toContainText(
      keepNote ? "Command library saved" : "Filter cleared",
    );
    if (keepNote) {
      const controls = await dialog
        .getByRole("navigation")
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getBoundingClientRect().top),
        );
      expect(controls).toHaveLength(4);
      expect(Math.max(...controls) - Math.min(...controls)).toBeLessThan(1);
    }
    await dialog.screenshot({
      path: info.outputPath(
        keepNote ? "command-note-en.png" : "command-reveal-en.png",
      ),
    });
    if (keepNote) {
      await groupPages.getByRole("button", { name: "Previous page" }).click();
      await expect(button("Bench 00")).toBeVisible();
      await groupPages.getByRole("button", { name: "Next page" }).click();
      await expect(button("Modem")).toHaveAttribute("aria-pressed", "true");
      await expect(filter).toHaveValue("command 32");
    }
    await button("Read status").press("Enter");
    await expect(
      dialog.getByRole("textbox", { name: "Name", exact: true }),
    ).toHaveValue("Read status");
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("command library reads one page at a time, moves across pages and waits for the save receipt", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Command 31", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Command 32", exact: true }),
  ).toHaveCount(0);
  await dialog
    .getByRole("navigation", { name: "Commands", exact: true })
    .getByRole("button", { name: "Next page", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Move Command 32", exact: true })
    .click();
  await dialog
    .getByRole("navigation", { name: "Commands", exact: true })
    .getByRole("button", { name: "Previous page", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Place before Command 0", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("status").filter({ hasText: "Loading" }),
  ).toBeVisible();
  await letSaveFinish(page, 1);
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Command 32", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Move Command 32", exact: true }),
  ).toBeFocused();
  const reads = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      ({ actionId }) => actionId === "workspace.commands.read",
    ),
  );
  expect(
    reads
      .filter(({ params }) => params.revision === "0")
      .map(({ params }) => params.selection),
  ).toEqual([
    { view: "commands", groupId: "g1" },
    { view: "commands", groupId: "g1", after: "c31" },
    { view: "commands", groupId: "g1" },
  ]);
  await page.setViewportSize({ width: 760, height: 640 });
  await dialog.getByRole("button", { name: "New group", exact: true }).click();
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Recovery");
  const saved = dialog.getByText("Command library saved", { exact: true });
  await expect(saved).toHaveCount(0);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  await page.screenshot({ path: info.outputPath("group-after-save.png") });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Name", exact: true }),
  ).toHaveValue("Recovery");
  await expect(saved).toHaveCount(0);
  await letSaveFinish(page, 2);
  await expect(saved).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Recovery", exact: true }),
  ).toBeVisible();
});

test("command drafts undo and redo across fields without writing or sending", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 800 });
  const { entry, dialog } = await mockLibrary(page);
  const undo = dialog.getByRole("button", { name: "Undo edit", exact: true });
  const redo = dialog.getByRole("button", { name: "Redo edit", exact: true });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const encoding = dialog.getByRole("combobox", { name: "Send encoding" });
  const ending = dialog.getByRole("combobox", { name: "Command line ending" });
  const body = dialog.getByRole("textbox", { name: /Command body/ });
  const suffix = dialog.getByRole("textbox", {
    name: "Custom line ending (HEX)",
  });

  async function openCommand() {
    await entry.click();
    await dialog.getByRole("button", { name: "Modem", exact: true }).click();
    await dialog
      .getByRole("button", { name: "Command 2", exact: true })
      .click();
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
  }

  async function chooseOption(control: Locator, name: string) {
    await control.click();
    await page.getByRole("option", { name, exact: true }).click();
  }

  await openCommand();
  await expect(body).toHaveValue("41 42");
  await expect(suffix).toHaveValue("00 FF");
  await expect(save).toBeDisabled();
  await pasteLines(suffix, "A\nB");
  await expect(suffix).toHaveValue("A B");
  await expect(save).toBeDisabled();
  await pasteLines(suffix, "0D\r\n0A");
  await expect(suffix).toHaveValue("0D 0A");
  await expect(save).toBeEnabled();
  await undo.click();
  await expect(save).toBeDisabled();
  await undo.click();
  await expect(suffix).toHaveValue("00 FF");
  await chooseOption(ending, "LF");
  await chooseOption(ending, "Custom line ending (HEX)");
  await suffix.press("ControlOrMeta+z");
  await expect(suffix).toHaveCount(0);
  await expect(ending).toBeFocused();
  await ending.press("ControlOrMeta+z");
  await expect(suffix).toHaveValue("00 FF");
  await expect(undo).toBeDisabled();
  await body.fill("41 42 43");
  await chooseOption(encoding, "UTF-16 LE");
  await suffix.fill("0");
  await expect(suffix).toHaveAttribute("aria-invalid", "true");
  await expect(save).toBeDisabled();

  await suffix.press("ControlOrMeta+z");
  await expect(suffix).toBeFocused();
  await expect(suffix).toHaveValue("00 FF");
  await expect(save).toBeEnabled();
  await expect(dialog.getByText("Edit undone.", { exact: true })).toHaveCount(
    1,
  );

  await suffix.press("ControlOrMeta+z");
  await expect(encoding).toHaveText("UTF-8");
  await expect(body).toHaveValue("41 42 43");
  await suffix.press("ControlOrMeta+Shift+z");
  await expect(encoding).toHaveText("UTF-16 LE");

  if (process.platform !== "darwin") {
    await suffix.press("Control+y");
    await expect(suffix).toHaveValue("0");
    await expect(save).toBeDisabled();
    await suffix.press("Control+z");
    await expect(suffix).toHaveValue("00 FF");
    await expect(save).toBeEnabled();
  }

  const history = dialog.getByRole("group", { name: "Edit history" });
  const wideHistory = await history.boundingBox();
  const wideSave = await save.boundingBox();
  if (!wideHistory || !wideSave)
    throw new Error("Missing wide editor controls");
  expect(wideHistory.y).toBe(wideSave.y);
  expect(wideSave.x).toBeGreaterThan(wideHistory.x + wideHistory.width);
  await page.setViewportSize({ width: 420, height: 540 });
  await history.scrollIntoViewIfNeeded();
  const historyBox = await history.boundingBox();
  const saveBox = await save.boundingBox();
  if (!historyBox || !saveBox)
    throw new Error("Missing narrow editor controls");
  expect(saveBox.y).toBeGreaterThan(historyBox.y);
  await redo.click();
  await expect(redo).toBeFocused();
  await expect(suffix).toHaveValue("0");
  await expect(save).toBeDisabled();
  await undo.click();
  await expect(suffix).toHaveValue("00 FF");
  await page.screenshot({
    path: info.outputPath("command-edit-history-narrow.png"),
  });
  const note = dialog.getByRole("textbox", { name: "Note", exact: true });
  await note.fill("Pressure bench");
  await expect(redo).toBeDisabled();
  await undo.click();
  await undo.click();
  await undo.click();
  await expect(undo).toBeDisabled();
  await expect(body).toHaveValue("41 42");
  await expect(encoding).toHaveText("UTF-8");
  await expect(note).toHaveValue("");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(entry).toBeFocused();
  await openCommand();
  await body.fill("44 45");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("fail-library-save")),
  );
  await save.click();
  await expect(body).toHaveValue("44 45");
  await expect(undo).toBeDisabled();
  await letSaveFinish(page, 1);
  await expect(dialog.getByRole("alert")).toContainText("Storage is full");
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(body).toHaveValue("41 42");
  await redo.click();
  await expect(body).toHaveValue("44 45");
  await save.click();
  await letSaveFinish(page, 2);
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Command 2", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(body).toHaveValue("44 45");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});

test("IME confirmation in a command name does not save an unfinished edit", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 3", exact: true }).click();
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("状态");
  await name.dispatchEvent("compositionstart", { data: "" });
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("状态");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await name.dispatchEvent("compositionend", { data: "态" });
  await name.press("Enter");
  await letSaveFinish(page, 1);
  await expect(
    dialog.getByRole("button", { name: "状态", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
});

test("template composition cannot replace an existing draft", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const draft = page.getByRole("textbox", {
    name: "Send draft",
    exact: true,
    includeHidden: true,
  });
  await draft.fill("AT+STATUS");
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Command 0").click();
  await button("Set variable optional to an empty value").click();
  const slot = dialog.getByRole("textbox", {
    name: "Variable slot",
    exact: true,
  });
  const replace = button("Replace send draft");
  await withComposition(page, async (compose, commit) => {
    await slot.focus();
    await compose("ceshi");
    await replace.scrollIntoViewIfNeeded();
    await expect(slot).toHaveValue("ceshi");
    await expect(button("Set variable slot to an empty value")).toBeDisabled();
    await expect(button("Back to list")).toBeDisabled();
    await expect(button("Delete")).toBeDisabled();
    await confirmWhilePressed(page, replace, async () => {
      await expect(slot).toBeFocused();
      await commit("测试");
    });
    await expect(dialog).toBeVisible();
    await expect(draft).toHaveValue("AT+STATUS");
    const optional = dialog.getByRole("textbox", {
      name: "Variable optional",
      exact: true,
    });
    await optional.focus();
    await compose("quxiao");
    await expect(replace).toBeDisabled();
    await compose("");
    await expect(replace).toBeEnabled();
    const body = dialog.getByRole("textbox", { name: /Command body/ });
    await moveCaretToEnd(body);
    await compose("quxiao");
    await expect(replace).toBeHidden();
    await compose("");
    await expect(slot).toHaveValue("测试");
  });
  const preview = "S=测试/${raw}/测试/";
  await expect(dialog.getByText(preview, { exact: true })).toBeVisible();
  await replace.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("confirmed-template.png") });
  await replace.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue(preview);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("held template actions cannot clear a changed variable or replace the draft with a later preview", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const draft = page.getByRole("textbox", {
    name: "Send draft",
    exact: true,
    includeHidden: true,
  });
  await draft.fill("AT+STATUS");
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Command 0").click();
  await button("Set variable optional to an empty value").click();
  const slot = dialog.getByRole("textbox", {
    name: "Variable slot",
    exact: true,
  });
  await slot.fill("1");
  await releaseAfterEdit(
    page,
    button("Set variable slot to an empty value"),
    slot,
    "2",
  );
  await expect(slot).toHaveValue("2");
  await expect(slot).toBeFocused();
  const replace = button("Replace send draft");
  await releaseAfterEdit(page, replace, slot, "3");
  await expect(slot).toBeFocused();
  const preview = "S=3/${raw}/3/";
  await expect(dialog.getByText(preview, { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("AT+STATUS");
  await dialog.screenshot({ path: info.outputPath("changed-preview.png") });
  await replace.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(entry).toBeFocused();
  await expect(draft).toHaveValue(preview);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("IME confirmation and Enter in a template variable preserve the existing send draft", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("AT+STATUS");
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 0", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Set variable optional to an empty value" })
    .click();
  const slot = dialog.getByRole("textbox", {
    name: "Variable slot",
    exact: true,
  });
  await slot.fill("中");
  await slot.selectText();
  await slot.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Set variable slot to an empty value" }),
  ).toBeFocused();
  await page.keyboard.down("Space");
  try {
    await page.keyboard.press("Shift+Tab");
    await expect(slot).toBeFocused();
    await page.keyboard.down("Space");
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(slot).toHaveValue("中");
  await expect(slot).toHaveJSProperty("selectionStart", 0);
  await expect(slot).toHaveJSProperty("selectionEnd", 1);
  await expect(
    dialog.getByText("S=中/${raw}/中/", { exact: true }),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("variable-selection.png") });
  await slot.press("End");
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(slot).toHaveValue("中  ");
  await slot.fill("中");
  await slot.dispatchEvent("compositionstart", { data: "" });
  await page.keyboard.press("Enter");
  await expect(slot).toBeFocused();
  await expect(slot).toHaveValue("中");
  await slot.dispatchEvent("compositionend", { data: "中" });
  await slot.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(slot).toBeFocused();
  await slot.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("AT+STATUS");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("previewing a HEX variable leaves an empty draft untouched until explicitly loaded", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 720 });
  const { entry, dialog } = await mockLibrary(page, { language: "zh" });
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 1", exact: true }).click();
  const value = dialog.getByRole("textbox", { name: /变量.*byte/ });
  const apply = dialog.getByRole("button", {
    name: "用作发送草稿",
    exact: true,
  });
  await expect(apply).toBeDisabled();
  await value.fill("FE");
  await value.press("Enter");
  await expect(value).toBeFocused();
  await expect(dialog.getByText("41 FE", { exact: true })).toBeVisible();
  await value.press("Tab");
  await page.keyboard.press("Tab");
  await expect(apply).toBeFocused();
  await expect(apply).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("template-preview.png") });
  await apply.press("Space");
  await expect(dialog).toBeHidden();
  await expect(entry).toBeFocused();
  await expect(
    page.getByRole("textbox", { name: "发送草稿", exact: true }),
  ).toHaveValue("41 FE");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("a concurrent edit must not leave a stale editable revision after reload", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 430, height: 660 });
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  await button("Command 0").click();
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("My local change");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("change-command-elsewhere")),
  );
  await button("Save").press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  const review = button("Review latest version");
  await expect(review).toBeFocused();
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("alert")).toContainText("Your edits are here");
  await expect(button("Save")).toBeDisabled();
  await expect(button("Delete")).toBeDisabled();
  await name.press("Enter");
  await button("Undo edit").click();
  await expect(name).toHaveValue("Command 0");
  await expect(button("Use as send draft")).toHaveCount(0);
  await expect(button("Delete")).toBeDisabled();
  await button("Redo edit").click();
  await expect(name).toHaveValue("My local change");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Discard and continue" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save and continue" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(name).toHaveValue("My local change");
  await page.evaluate(() =>
    window.dispatchEvent(new Event("deny-command-page")),
  );
  await review.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("not authorized");
  await expect(review).toBeFocused();
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: info.outputPath("command-reload-denied-en.png"),
  });
  await expect(dialog.getByRole("alert")).toContainText("Your edits are here");
  await expect(name).toHaveValue("My local change");
  await expect(button("Save")).toBeDisabled();
  await expect(button("Undo edit")).toBeEnabled();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("allow-command-page")),
  );
  await review.press("Enter");
  const replace = page.getByRole("dialog", { name: "Review latest version" });
  await expect(replace.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(replace).toContainText("Renamed externally");
  await expect(replace).toContainText("My local change");
  await replace.screenshot({
    path: info.outputPath("command-conflict-en.png"),
  });
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await expect(name).toHaveValue("My local change");
  await dialog.screenshot({ path: info.outputPath("command-preserve-en.png") });
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await review.press("Enter");
  await replace
    .getByRole("button", { name: "Discard and load" })
    .press("Enter");
  await expect(button("Renamed externally")).toBeFocused();
  await button("Renamed externally").press("Enter");
  await expect(name).toHaveValue("Renamed externally");
  await expect(button("Undo edit")).toBeDisabled();
  await name.fill("New decision");
  await button("Save").click();
  await letSaveFinish(page, 1);
  await expect(button("New decision")).toBeFocused();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a stale delete keeps the original entry and requires explicit reload in Chinese", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 425, height: 680 });
  const { entry, dialog } = await mockLibrary(page, { language: "zh" });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await entry.click();
  await button("Modem").click();
  await button("Command 3").click();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("change-command-elsewhere")),
  );
  await button("删除").click();
  await dialog.getByRole("button", { name: /确认删除/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("命令库已在别处更新");
  await expect(button("删除")).toBeDisabled();
  await expect(button("保存")).toBeDisabled();
  await dialog.screenshot({
    path: info.outputPath("command-stale-delete-zh.png"),
  });
  await expect(dialog.getByRole("alert")).toBeInViewport({ ratio: 1 });
  await button("重新加载").press("Enter");
  await expect(button("Command 3")).toBeFocused();
  await expect(button("Renamed externally")).toBeVisible();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("command editing follows the keyboard across open, cancel and delayed save", async ({
  page,
}) => {
  await page.setViewportSize({ width: 410, height: 720 });
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await entry.press("Enter");
  await button("Modem").press("Enter");
  await expect(button("Modem")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button("Edit group")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await name.fill("Temporary");
  await button("Cancel").press("Space");
  await expect(button("Edit group")).toBeFocused();
  await button("New command").press("Enter");
  await expect(name).toBeFocused();
  await name.fill("Temporary");
  await button("Cancel").press("Enter");
  await expect(button("New command")).toBeFocused();
  const command = button("Command 3");
  await command.focus();
  await page.keyboard.down("Enter");
  await expect(name).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(name).toBeEnabled();
  const body = dialog.getByRole("textbox", { name: /Command body/ });
  await moveCaretToEnd(body);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(body).toHaveValue("AT\n\n");
  await button("Cancel").press("Enter");
  await expect(command).toBeFocused();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await name.fill("Status");
  await name.press("Enter");
  await expect(name).toBeDisabled();
  const close = button("Close");
  await close.focus();
  await expect(close).toBeFocused();
  await letSaveFinish(page, 1);
  await expect(button("Status")).toBeEnabled();
  await expect(button("Close")).toBeFocused();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(1);
});

for (const kind of ["command", "group"] as const) {
  test(`held Enter cannot confirm ${kind} deletion and leaving the action disarms it`, async ({
    page,
  }) => {
    const { entry, dialog } = await mockLibrary(page);
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    const isGroup = kind === "group";
    const group = button(isGroup ? "Controller" : "Modem");
    const open = button(isGroup ? "Edit group" : "Command 3");
    await entry.press("Enter");
    await group.press("Enter");
    await open.press("Enter");
    const remove = button("Delete");
    const confirm = button("Confirm deletion");
    await remove.focus();
    await page.keyboard.down("Enter");
    await expect(confirm).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(confirm).toBeEnabled();
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(remove).toBeVisible();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    await page.keyboard.press("Shift+Tab");
    await expect(remove).toBeFocused();
    await page.keyboard.press("Space");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Enter");
    await letSaveFinish(page, 1);
    await expect(
      dialog.getByText("Command library saved", { exact: true }),
    ).toBeVisible();
    await expect(isGroup ? group : open).toHaveCount(0);
    await expect(
      dialog.getByRole("heading", {
        name: isGroup ? "Groups" : "Modem",
        exact: true,
      }),
    ).toBeFocused();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
  });
}

test("command group history groups typing and clears when another group is opened", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Edit group", exact: true }).click();
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  const undo = dialog.getByRole("button", { name: "Undo edit", exact: true });
  const redo = dialog.getByRole("button", { name: "Redo edit", exact: true });
  await moveCaretToEnd(name);
  await name.pressSequentially(" lab");
  await expect(name).toHaveValue("Modem lab");
  await name.press("ControlOrMeta+z");
  await expect(name).toHaveValue("Modem");
  await expect(undo).toBeDisabled();
  await redo.click();
  await expect(name).toHaveValue("Modem lab");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.getByRole("button", { name: "Controller", exact: true }).click();
  await dialog.getByRole("button", { name: "Edit group", exact: true }).click();
  await expect(name).toHaveValue("Controller");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("command editor uses the shared keyboard dropdowns before saving in a narrow dialog", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 480, height: 720 });
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const groups = dialog.getByRole("region", { name: "Groups", exact: true });
  const modem = dialog.getByRole("button", { name: "Modem", exact: true });
  await modem.click();
  const commands = dialog.getByRole("region", { name: "Modem", exact: true });
  await expect(groups).toBeVisible();
  await expect(
    commands.getByRole("button", { name: "Command 0", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      commands.evaluate((section) => {
        const groups = section.previousElementSibling;
        if (!groups) throw new Error("Missing the groups section");
        return (
          section.getBoundingClientRect().top -
          groups.getBoundingClientRect().bottom
        );
      }),
    )
    .toBeGreaterThanOrEqual(0);
  await dialog
    .getByRole("button", { name: "New command", exact: true })
    .click();
  await dialog
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Layout probe");
  await dialog.getByRole("textbox", { name: /Command body/ }).fill("41 42");
  const mode = dialog.getByRole("combobox", { name: "Send format" });
  const encoding = dialog.getByRole("combobox", { name: "Send encoding" });
  const ending = dialog.getByRole("combobox", { name: "Command line ending" });
  await mode.press("Enter");
  const textOption = page.getByRole("option", { name: "Text", exact: true });
  const hexOption = page.getByRole("option", { name: "HEX", exact: true });
  await expect(textOption).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(hexOption).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(mode).toHaveText("HEX");
  await expect(mode).toBeFocused();
  await encoding.click();
  await page.getByRole("option", { name: "UTF-16 LE", exact: true }).click();
  await ending.click();
  await page
    .getByRole("option", { name: "Custom line ending (HEX)", exact: true })
    .click();
  const suffix = dialog.getByRole("textbox", {
    name: "Custom line ending (HEX)",
  });
  await suffix.fill("00 FF");
  const narrow = await Promise.all(
    [mode, encoding, ending].map((control) => control.boundingBox()),
  );
  expect(narrow.map((box) => box?.height)).toEqual([28, 28, 28]);
  expect(narrow[2]!.y).toBeGreaterThan(narrow[0]!.y);
  expect(narrow[2]!.x).toBe(narrow[0]!.x);
  expect(narrow[2]!.x + narrow[2]!.width).toBeCloseTo(
    narrow[1]!.x + narrow[1]!.width,
    0,
  );
  const selectedEnding = ending.getByText("Custom line ending (HEX)", {
    exact: true,
  });
  await expect(selectedEnding).toBeVisible();
  expect(
    await selectedEnding.evaluate(
      (label) => label.scrollWidth - label.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  const footer = dialog.locator(
    ".workbench-command-editor > .workbench-tool-footer",
  );
  const narrowSuffix = await suffix.boundingBox();
  const narrowFooter = await footer.boundingBox();
  expect(narrowSuffix!.y + narrowSuffix!.height).toBeLessThanOrEqual(
    narrowFooter!.y,
  );
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const narrowDialog = await dialog.boundingBox();
  const narrowSave = await save.boundingBox();
  expect(narrowSave!.y).toBeGreaterThanOrEqual(narrowDialog!.y);
  expect(narrowSave!.y + narrowSave!.height).toBeLessThanOrEqual(
    narrowDialog!.y + narrowDialog!.height,
  );
  await dialog.screenshot({
    path: info.outputPath("command-editor-480px.png"),
  });

  await page.setViewportSize({ width: 1240, height: 800 });
  const wide = await Promise.all(
    [mode, encoding, ending].map((control) => control.boundingBox()),
  );
  expect(wide.map((box) => box?.y)).toEqual([
    wide[0]?.y,
    wide[0]?.y,
    wide[0]?.y,
  ]);
  await dialog.screenshot({
    path: info.outputPath("command-editor-1240px.png"),
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await letSaveFinish(page, 1);
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("navigation", { name: "Commands", exact: true })
    .getByRole("button", { name: "Next page", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Layout probe", exact: true })
    .click();
  await expect(mode).toHaveText("HEX");
  await expect(encoding).toHaveText("UTF-16 LE");
  await expect(
    dialog.getByRole("textbox", { name: "Custom line ending (HEX)" }),
  ).toHaveValue("00 FF");
});

test("a file can replace only the command body after confirmation and save", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 480, height: 720 });
  const { entry, dialog } = await mockLibrary(page, { fileLength: "4" });
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  const body = dialog.getByRole("textbox", {
    name: "Command body",
    exact: true,
  });
  const choose = dialog.getByRole("button", {
    name: "Load file…",
    exact: true,
  });
  const preview = dialog.getByRole("group", {
    name: bodyFileName,
    exact: true,
  });
  const undo = dialog.getByRole("button", { name: "Undo edit", exact: true });
  const redo = dialog.getByRole("button", { name: "Redo edit", exact: true });
  const note = dialog.getByRole("textbox", { name: "Note", exact: true });
  const encoding = dialog.getByRole("combobox", {
    name: "Send encoding",
    exact: true,
  });
  const suffix = dialog.getByRole("textbox", {
    name: "Custom line ending (HEX)",
    exact: true,
  });
  await expect(body).toHaveValue("41 42");
  const format = dialog.getByRole("combobox", {
    name: "Send format",
    exact: true,
  });
  await format.click();
  await page.getByRole("option", { name: "Text", exact: true }).click();
  await note.fill("Power-up bytes");
  await body.scrollIntoViewIfNeeded();
  const [x, y] = await body.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return [
      (rect.left + rect.width / 2) * devicePixelRatio,
      (rect.top + rect.height / 2) * devicePixelRatio,
    ];
  });
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.dropTransferFile(-10, -10)),
    )
    .toBe(1);
  await page.evaluate(
    ({ x, y }) => window.workbenchFixture.dropTransferFile(x, y, "99999"),
    { x, y },
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.transferDropClaims),
  ).toEqual([]);
  await page.evaluate(
    ({ x, y }) => window.workbenchFixture.dropTransferFile(x, y),
    { x, y },
  );
  await expect(preview).toContainText(
    "Replace the draft body with 4 bytes as HEX.",
  );
  await expect(preview).toContainText("00 FF 24 7B");
  const replace = preview.getByRole("button", {
    name: "Replace command body",
    exact: true,
  });
  expect((await choose.boundingBox())?.height).toBe(
    (await format.boundingBox())?.height,
  );
  expect((await replace.boundingBox())?.height).toBe(
    (await choose.boundingBox())?.height,
  );
  await expect(format).toHaveText("Text");
  await expect(body).toHaveValue("41 42");
  await dialog.screenshot({
    path: info.outputPath("command-file-replace-480px.png"),
  });
  await preview
    .getByRole("button", { name: "Cancel import", exact: true })
    .click();
  await expect(choose).toBeFocused();
  await expect(body).toHaveValue("41 42");
  await page.setViewportSize({ width: 1240, height: 800 });
  await choose.press("Enter");
  await expect(preview).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("command-file-replace-1240px.png"),
  });
  await moveCaretToEnd(body);
  await withComposition(page, async (compose) => {
    await compose("ce");
    await replace.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, replace, async () => {
      await expect(body).toBeFocused();
      await compose("");
    });
  });
  await expect(body).toHaveValue("41 42");
  await expect(preview).toBeVisible();
  await holdEnter(page, replace);
  await expect(body).toBeFocused();
  await expect(body).toHaveValue("00 FF 24 7B");
  await expect(format).toHaveText("HEX");
  await expect(note).toHaveValue("Power-up bytes");
  await expect(encoding).toHaveText("UTF-8");
  await expect(suffix).toHaveValue("00 FF");
  await undo.click();
  await expect(body).toHaveValue("41 42");
  await expect(format).toHaveText("Text");
  await redo.click();
  await expect(body).toHaveValue("00 FF 24 7B");
  await expect(format).toHaveText("HEX");
  expect(
    await page.evaluate(() => window.workbenchFixture.transferDropClaims),
  ).toEqual(["91"]);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await letSaveFinish(page, 1);
  await expect(
    dialog.getByText("Command library saved", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  await expect(body).toHaveValue("00 FF 24 7B");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a narrow Chinese command editor loads the largest supported file", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 600 });
  const { entry, dialog } = await mockLibrary(page, {
    fileLength: "21845",
    language: "zh",
  });
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  await dialog
    .getByRole("button", { name: "载入文件…", exact: true })
    .press("Enter");
  const preview = dialog.getByRole("group", {
    name: bodyFileName,
    exact: true,
  });
  await expect(preview).toContainText("21,845 字节");
  await expect(preview.locator("code")).toHaveText("A5 ".repeat(11) + "A5 …");
  await expect(
    page.getByText("设置未保存，仅本次会话生效，请重试。", { exact: true }),
  ).toHaveCount(0);
  await dialog.screenshot({
    path: info.outputPath("command-file-replace-420px-zh.png"),
  });
  await preview
    .getByRole("button", { name: "替换命令正文", exact: true })
    .press("Enter");
  const body = dialog.getByRole("textbox", { name: "命令正文", exact: true });
  await expect(body).toHaveValue("A5 ".repeat(21_844) + "A5");
  await expect(body).toBeFocused();
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

for (const [length, message] of [
  ["0", "Choose a file containing at least one byte."],
  ["21846", "The command body can load files up to 21,845 bytes."],
] as const) {
  test(
    "a command draft rejects an invalid file of " +
      length +
      " bytes before reading it",
    async ({ page }) => {
      const { entry, dialog } = await mockLibrary(page, { fileLength: length });
      await entry.click();
      await dialog.getByRole("button", { name: "Modem", exact: true }).click();
      await dialog
        .getByRole("button", { name: "Command 2", exact: true })
        .click();
      await dialog
        .getByRole("button", { name: "Load file…", exact: true })
        .click();
      await expect(dialog.getByRole("alert")).toHaveText(message);
      await expect(
        dialog.getByRole("textbox", { name: "Command body", exact: true }),
      ).toHaveValue("41 42");
      expect(
        await page.evaluate(() => window.commandLibraryFixture.bodyReads),
      ).toBe(0);
    },
  );
}

test("a late command file read cannot edit a reopened command", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page, {
    fileLength: "4",
    holdBodyRead: true,
  });
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  await dialog.getByRole("button", { name: "Load file…", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.commandLibraryFixture.bodyReads))
    .toBe(1);
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("release-command-body")),
  );
  await expect(
    dialog.getByRole("textbox", { name: "Command body", exact: true }),
  ).toHaveValue("41 42");
  await expect(
    dialog.getByRole("group", { name: bodyFileName, exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
});

test("a late opening result cannot populate the command library in another workspace", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page, { holdFirstOpen: true });
  await entry.click();
  await expect(dialog.locator(".workbench-command-browser")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await expect(
    dialog.getByRole("status").filter({ hasText: "Loading" }),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("library-opening.png") });
  await expect(dialog.getByRole("searchbox")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: /New group|Import commands/ }),
  ).toHaveCount(0);
  expect((await dialog.boundingBox())!.height).toBeLessThan(215);
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const workspace = page.getByRole("dialog", {
    name: "Workspace",
    exact: true,
  });
  await workspace
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await page.getByRole("option", { name: "Bench B", exact: true }).click();
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Bench B");
  await workspace.press("Escape");
  await expect(workspace).toBeHidden();
  await entry.click();
  await expect(
    dialog.getByRole("button", { name: "Bench B commands", exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("release-library-open")),
  );
  await expect(
    dialog.getByRole("button", { name: "Modem", exact: true }),
  ).toHaveCount(0);
});

test("predefined commands expand variables before send and preserve the selected ending through connection", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  const tx = sender.getByRole("button", { name: "Send", exact: true });
  const count = sender.getByRole("note", { name: "Bytes to send" });
  const line = sender.getByRole("radio", { name: "Line", exact: true });
  const text = sender.getByRole("radio", { name: "Text", exact: true });
  await draft.fill("previous draft");
  await line.click();
  await expect(line).toBeChecked();
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 0", exact: true }).click();
  const use = dialog.getByRole("button", {
    name: "Replace send draft",
    exact: true,
  });
  await expect(use).toBeDisabled();
  await dialog
    .getByRole("textbox", { name: "Variable slot", exact: true })
    .fill("中");
  await expect(use).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Set variable optional to an empty value" })
    .click();
  const expanded = "S=中/${raw}/中/";
  await expect(dialog.getByText(expanded, { exact: true })).toBeVisible();
  await expect(page.locator(".workbench-draft")).toHaveValue("previous draft");
  await use.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue(expanded);
  await expect(text).toBeChecked();
  await expect(
    sender.getByText("Command line ending CRLF", { exact: true }),
  ).toBeVisible();
  await line.click();
  await expect(line).toBeChecked();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );

  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  await expect(draft).toHaveValue(expanded);
  await expect(text).toBeChecked();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  const restore = sender.getByRole("button", {
    name: "Restore send line ending (LF)",
    exact: true,
  });
  await expect(restore).toBeVisible();

  await sender
    .getByRole("button", { name: "Send checksum", exact: true })
    .click();
  const setup = page.getByRole("dialog", {
    name: "Send checksum",
    exact: true,
  });
  await setup.getByRole("combobox", { name: "Algorithm", exact: true }).click();
  await page.getByRole("option", { name: "Sum-8", exact: true }).click();
  await setup
    .getByRole("checkbox", { name: "Include line ending in calculation" })
    .check();
  const encoded = Buffer.from(expanded + "\r\n", "utf16le");
  const sum = encoded.reduce((value, byte) => (value + byte) % 256, 0);
  await expect(setup.getByLabel("Bytes to append", { exact: true })).toHaveText(
    sum.toString(16).padStart(2, "0").toUpperCase(),
  );
  await setup
    .getByRole("checkbox", { name: "Include line ending in calculation" })
    .press("Escape");
  await expect(setup).toBeHidden();
  const expected = Buffer.concat([encoded, Buffer.from([sum])]);
  await expect(count).toHaveText(expected.length + " B");
  await tx.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([expected.toString("base64")]);

  async function restoreEnding(button: typeof restore, key: "Enter" | "Space") {
    await draft.focus();
    await draft.press("Home");
    await draft.press("Shift+ArrowRight");
    const before = await draft.inputValue();
    await button.press(key);
    await expect(button).toHaveCount(0);
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(before);
    await expect(draft).toHaveJSProperty("selectionStart", 0);
    await expect(draft).toHaveJSProperty("selectionEnd", 1);
  }
  await restoreEnding(restore, "Enter");
  await expect(
    sender.getByText("Command line ending CRLF", { exact: true }),
  ).toHaveCount(0);
  await expect(
    sender.getByRole("combobox", { name: "Line ending", exact: true }),
  ).toHaveText("LF");
  await expect(count).toHaveText(expected.length - 2 + " B");

  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 1", exact: true }).click();
  await dialog
    .getByRole("textbox", { name: "Variable byte", exact: true })
    .fill("G0");
  await use.click();
  await expect(draft).toHaveValue("41 G0");
  await expect(
    sender.getByText("Command line ending No suffix", { exact: true }),
  ).toBeVisible();
  await expect(tx).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    expected.toString("base64"),
  ]);

  const endings = sender.getByRole("combobox", {
    name: "Line ending",
    exact: true,
  });
  const configureEnding = sender.getByRole("button", {
    name: "Custom line ending",
    exact: true,
  });
  const endingDialog = page.getByRole("dialog", {
    name: "Custom line ending",
    exact: true,
  });
  const suffix = endingDialog.getByRole("textbox", {
    name: "Custom line ending (HEX)",
    exact: true,
  });
  await endings.click();
  await page
    .getByRole("option", { name: "Custom line ending", exact: true })
    .click();
  await configureEnding.click();
  await suffix.fill("21");
  await suffix.press("Escape");
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 2", exact: true }).click();
  await use.click();
  await expect(draft).toHaveValue("41 42");
  await configureEnding.click();
  await expect(suffix).toHaveValue("00 FF");
  await suffix.press("Escape");
  await expect(count).toHaveText("5 B");
  await tx.click();
  const custom = Buffer.from([0x41, 0x42, 0x00, 0xff, 0x82]);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([expected.toString("base64"), custom.toString("base64")]);

  await page.getByRole("button", { name: "New view", exact: true }).click();
  await expect(draft).toHaveValue("");
  await expect(endings).toHaveText("LF");
  await page.getByRole("tab").first().click();
  await expect(draft).toHaveValue("41 42");
  await restoreEnding(
    sender.getByRole("button", {
      name: "Restore send line ending (Custom line ending (HEX))",
      exact: true,
    }),
    "Space",
  );
  await configureEnding.click();
  await expect(suffix).toHaveValue("21");
  await suffix.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes),
  ).toHaveLength(2);
});

for (const language of ["zh", "en"] as const) {
  test(`empty command library presents first actions and restores focus (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize(
      zh ? { width: 1120, height: 740 } : { width: 375, height: 360 },
    );
    const { entry, dialog } = await mockLibrary(page, {
      language,
      empty: true,
    });
    const button = (name: string) =>
      dialog.getByRole("button", { name, exact: true });
    const add = button(zh ? "新建分组" : "New group");
    const open = button(zh ? "导入命令库…" : "Import commands…");
    const input = dialog.getByRole("textbox", {
      name: zh ? "名称" : "Name",
      exact: true,
    });
    const draft = page.getByRole("textbox", {
      name: zh ? "发送草稿" : "Send draft",
      exact: true,
    });
    await draft.fill("AT+STATUS");
    await entry.click();
    await expect(
      dialog.getByText(zh ? "暂无分组" : "No groups yet", { exact: true }),
    ).toBeVisible();
    await dialog.screenshot({
      path: info.outputPath("empty-" + language + ".png"),
    });
    await expect(dialog.getByRole("searchbox")).toHaveCount(0);
    expect((await dialog.boundingBox())!.height).toBeLessThan(215);
    for (const action of [
      add,
      open,
      button(zh ? "导出命令库…" : "Export commands…"),
    ]) {
      await expect(action).toBeInViewport({ ratio: 1 });
    }
    await add.press("Enter");
    await expect(input).toBeFocused();
    await button(zh ? "返回列表" : "Back to list").press("Enter");
    await expect(add).toBeFocused();
    await open.press("Enter");
    await expect(open).toBeEnabled();
    await expect(open).toBeFocused();
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(0);
    if (zh) {
      await add.click();
      await input.fill("温控器");
      await button("保存").click();
    } else {
      await open.press("Enter");
    }
    const name = zh ? "温控器" : "Imported archive";
    await expect(button(name)).toHaveCount(0);
    await letSaveFinish(page, 1);
    await expect(button(name)).toBeInViewport({ ratio: 1 });
    if (zh) {
      await expect(button("新建命令")).toBeEnabled();
    } else {
      await expect(
        dialog.getByText("Command library imported", { exact: true }),
      ).toBeVisible();
    }
    await dialog.screenshot({
      path: info.outputPath("first-" + language + ".png"),
    });
    if (!zh) {
      await button(name).press("Enter");
      await expect(button("New command")).toBeInViewport({ ratio: 1 });
    }
    expect(
      await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
    ).toBe(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(draft).toHaveValue("AT+STATUS");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("command archive picker cancellation is inert and import refreshes only after the Host receipt", async ({
  page,
}) => {
  const { entry, dialog } = await mockLibrary(page);
  await entry.click();
  const importButton = dialog.getByRole("button", { name: "Import commands…" });
  const exportButton = dialog.getByRole("button", { name: "Export commands…" });
  await importButton.click();
  await expect(importButton).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.queryInputs.filter(
        ({ actionId }) => actionId === "operation.get",
      ),
    ),
  ).toEqual([]);
  await importButton.click();
  await expect(
    dialog.getByRole("button", { name: "Imported archive" }),
  ).toHaveCount(0);
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await close.focus();
  await letSaveFinish(page, 1);
  await expect(
    dialog.getByText("Command library imported", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Imported archive" }),
  ).toBeVisible();
  await expect(close).toBeFocused();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "New command", exact: true }),
  ).toBeEnabled();
  await exportButton.click();
  await expect(
    dialog.getByText("Command library exported", { exact: true }),
  ).toBeVisible();
  const picks = await page.evaluate(() =>
    window.workbenchFixture.filePickerCalls.map(({ role }) => role),
  );
  expect(picks).toEqual([
    "commandArchiveSource",
    "commandArchiveSource",
    "commandArchiveTarget",
  ]);
  await dialog
    .getByRole("button", { name: "New command", exact: true })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Name", exact: true }),
  ).toBeFocused();
  await expect(
    dialog.getByText("Command library exported", { exact: true }),
  ).toHaveCount(0);
});

test("command library keeps a long paste intact and checks UTF-8 bytes before saving", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page);
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const box = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  const save = button("Save");
  const body = box("Command body");
  const name = box("Name");
  const writes = () =>
    page.evaluate(() => window.commandLibraryFixture.acceptedWrites);
  await entry.click();
  await button("Modem").click();
  await button("Command 3").click();
  await body.selectText();
  const pasted = "A".repeat(65536) + "B";
  await page.keyboard.insertText(pasted);
  expect((await body.inputValue()).length).toBe(pasted.length);
  await expect(save).toBeDisabled();
  await expect(body).toHaveAccessibleDescription(/65536/);
  await button("Undo edit").click();
  await expect(body).toHaveValue("AT");
  await button("Redo edit").click();
  await expect(save).toBeDisabled();
  await body.fill("中".repeat(21845) + "AB");
  await expect(save).toBeDisabled();
  await name.fill("名".repeat(65));
  await box("Note").fill("😀".repeat(257));
  await expect(name).toHaveAccessibleDescription(/192/);
  await expect(box("Note")).toHaveAccessibleDescription(/1024/);
  await name.press("Enter");
  expect(await writes()).toBe(0);
  await dialog.screenshot({ path: info.outputPath("library-overflow.png") });
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Discard and continue" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(body).toHaveAttribute("aria-invalid", "true");
  expect(await writes()).toBe(0);
  const exact = "中".repeat(21845) + "B";
  await body.fill(exact);
  await expect(save).toBeDisabled();
  await box("Note").fill("😀".repeat(256));
  await expect(save).toBeDisabled();
  await name.fill("Command 3");
  await save.click();
  await letSaveFinish(page, 1);
  await button("Command 3").click();
  expect((await body.inputValue()) === exact).toBe(true);
  expect(await writes()).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("an empty template result cannot erase a draft and spaces remain data", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  const { entry, dialog } = await mockLibrary(page, {
    template: "$" + "{slot}",
    language: "zh",
  });
  const draft = page.getByRole("textbox", { name: "发送草稿", exact: true });
  await draft.fill("AT+STATUS");
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Command 0").click();
  const field = dialog.getByRole("textbox", { name: "变量 slot", exact: true });
  const use = button("替换发送草稿");
  const empty = button("将变量 slot 设为空值");
  await expect(use).toBeDisabled();
  await empty.press("Enter");
  await use.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("empty-result.png") });
  await expect(use).toBeDisabled();
  await expect(use).toHaveAccessibleDescription(/命令正文为空/);
  await expect(field).toHaveAccessibleDescription("已设为空值");
  const unset = button("取消变量 slot 的空值");
  await expect(unset).toBeFocused();
  await unset.press("Space");
  await expect(field).toHaveAccessibleDescription("待填写");
  await expect(use).toBeDisabled();
  await expect(dialog.getByText(/命令正文为空/)).toHaveCount(0);
  await field.fill("  ");
  await expect(field).toHaveAccessibleDescription("仅含空白字符");
  await expect(use).toBeEnabled();
  await expect(dialog.locator("pre")).toHaveJSProperty("textContent", "  ");
  await field.press("Escape");
  await expect(entry).toBeFocused();
  await expect(draft).toHaveValue("AT+STATUS");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("missing variables stay distinct from an explicitly empty argument", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 580, height: 660 });
  const { entry, dialog } = await mockLibrary(page);
  const side = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await side("Open Virtual serial").click();
  await expect(side("Close session")).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("AT+FIRST");
  await draft.press("Shift+ArrowLeft");
  const tabs = page.getByRole("tablist", { name: "Sessions" }).getByRole("tab");
  await side("New view").click();
  await expect(tabs).toHaveCount(2);
  await expect(draft).toHaveValue("");
  await entry.click();
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await button("Modem").click();
  await button("Command 0").click();
  const slot = dialog.getByRole("textbox", {
    name: "Variable slot",
    exact: true,
  });
  const optional = dialog.getByRole("textbox", {
    name: "Variable optional",
    exact: true,
  });
  const use = button("Use as send draft");
  await slot.fill("AT");
  await slot.clear();
  await button("Set variable optional to an empty value").press("Enter");
  await use.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("missing-variable.png") });
  await expect(use).toBeDisabled();
  await expect(slot).toHaveAccessibleDescription("Not set");
  await expect(optional).toHaveAccessibleDescription("Empty value");
  expect((await slot.boundingBox())?.width).toEqual(
    (await optional.boundingBox())?.width,
  );
  await expect(dialog.locator("pre")).toHaveCount(0);
  const missing = button("Go to missing variable");
  await holdEnter(page, missing);
  await expect(slot).toBeFocused();
  await expect(slot).toHaveValue("");
  await expect(slot).toBeInViewport({ ratio: 1 });
  await slot.fill(" AT ");
  await expect(missing).toHaveCount(0);
  const expected = "S= AT /${raw}/ AT /";
  await expect(dialog.locator("pre")).toHaveJSProperty("textContent", expected);
  await use.press("Enter");
  await expect(entry).toBeFocused();
  await expect(draft).toHaveValue(expected);
  await tabs.first().click();
  await expect(draft).toHaveValue("AT+FIRST");
  await expect(draft).toHaveJSProperty("selectionStart", 7);
  await expect(draft).toHaveJSProperty("selectionEnd", 8);
  await tabs.last().click();
  await expect(draft).toHaveValue(expected);
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  expect(await writes()).toEqual([]);
  await side("Send").press("Enter");
  await expect
    .poll(writes)
    .toEqual([Buffer.from(expected + "\r\n", "utf16le").toString("base64")]);
});

test("a sole template variable keeps a long paste intact and loads only after correction", async ({
  page,
}, info) => {
  const { entry, dialog } = await mockLibrary(page, {
    template: "$" + "{slot}",
  });
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("keep me");
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 0", exact: true }).click();
  const slot = dialog.getByRole("textbox", {
    name: "Variable slot",
    exact: true,
  });
  const use = dialog.getByRole("button", {
    name: "Replace send draft",
    exact: true,
  });
  await slot.focus();
  const pasted = "A".repeat(65536) + "B";
  await page.keyboard.insertText(pasted);
  expect((await slot.inputValue()).length).toBe(pasted.length);
  await expect(use).toBeDisabled();
  await expect(slot).toHaveAccessibleDescription(/65536/);
  await expect(
    dialog.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("variable-overflow.png") });
  await slot.press("Escape");
  await expect(draft).toHaveValue("keep me");
  await entry.click();
  await dialog.getByRole("button", { name: "Modem", exact: true }).click();
  await dialog.getByRole("button", { name: "Command 0", exact: true }).click();
  await slot.fill("中".repeat(21846));
  await expect(use).toBeDisabled();
  await slot.fill("41\n42");
  await expect(slot).toHaveValue("41\n42");
  await expect(dialog.locator("pre").filter({ hasText: "41 42" })).toHaveText(
    "41 42",
  );
  await use.click();
  await expect(draft).toHaveValue("41\n42");
  expect(
    await page.evaluate(() => window.commandLibraryFixture.acceptedWrites),
  ).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
