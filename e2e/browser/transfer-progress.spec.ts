import { pasteLines } from "./automation-hex";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Operation, SessionSnapshot } from "@serial-workbench/contracts";
import { operation } from "../../src/features/workbench/test-fixtures";
import { auditAccessibility } from "./accessibility";
import { repeatEnterAfterTab } from "./keyboard";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import {
  openProtocolTransfer,
  showProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";
import {
  holdNextFile,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

async function openSerial(page: Page, watchSessionChanges = false) {
  await seedWorkbenchFixture(page, {
    watchSessionChanges,
    transferSource: {
      reference: {
        hostId: "workbench-gui-host",
        kind: "file",
        id: "fixed-source",
        revision: "1",
      },
      name: "payload.bin",
      length: "10",
      mime: "application/octet-stream",
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
}

async function openFileTransfer(page: Page) {
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "File transfer", exact: true })
    .click();
  return page.getByRole("dialog", {
    name: "File transfer",
    exact: true,
  });
}

function dropAtSource(dialog: Locator) {
  return dialog.getByLabel("Source file", { exact: true }).evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    window.workbenchFixture.dropTransferFile(
      (x + width / 2) * devicePixelRatio,
      (y + height / 2) * devicePixelRatio,
    );
  });
}

for (const change of ["source", "length", "rate"] as const) {
  test(`raw file send cannot inherit a held press after changing ${change}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 880, height: 700 });
    await openSerial(page);
    const dialog = await openFileTransfer(page);
    const send = dialog.getByRole("button", { name: "Send file", exact: true });
    const calls = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "transfer.file",
        ),
      );
    await dialog.getByRole("button", { name: "Select source file" }).click();
    // 先等首个文件完成选取，避免下一次拖放的延迟应答拦住初始选择器。
    await expect(dialog.getByLabel("Source file", { exact: true })).toHaveValue(
      "payload.bin",
    );
    const replacement =
      change === "source"
        ? await holdNextFile(
            page,
            transferFile("second-source", "payload.bin", "10"),
          )
        : undefined;
    if (!replacement)
      await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
    await expect(send).toBeEnabled();
    await send.hover();
    await page.mouse.down();
    try {
      if (replacement) {
        await dropAtSource(dialog);
        await replacement.started();
        await expect(send).toBeDisabled();
        await replacement.release();
      } else {
        const field = dialog.getByLabel(
          change === "length" ? "Length (bytes)" : "Bytes per second",
          { exact: true },
        );
        await field.fill(change === "length" ? "6" : "8");
        await expect(field).toBeFocused();
      }
      await expect(send).toBeEnabled();
      await send.hover();
    } finally {
      await page.mouse.up();
    }
    expect(await calls()).toEqual([]);
    const interrupted = dialog.getByText(en["workbench.sendPressInterrupted"]);
    await expect(interrupted).toBeInViewport({ ratio: 1 });
    await expect(send).toHaveAccessibleDescription(
      en["workbench.sendPressInterrupted"],
    );
    await dialog.screenshot({
      path: info.outputPath("raw-" + change + ".png"),
    });
    expect(await calls()).toEqual([]);
    await send.press("Enter");
    await expect.poll(calls).toMatchObject([
      {
        target: { id: "session", sessionEpoch: "1" },
        params: {
          sourceRef: {
            id: replacement ? "second-source" : "fixed-source",
            revision: "1",
          },
          length: change === "length" ? "6" : "10",
          ...(change === "rate" ? { bytesPerSecond: "8" } : {}),
        },
      },
    ]);
    await expect(interrupted).toHaveCount(0);
  });
}

test("a same-name drop updates the raw range, sample and pacing before confirmation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 580 });
  await openSerial(page);
  const dialog = await openFileTransfer(page);
  const send = dialog.getByRole("button", { name: "Send file", exact: true });
  const range = dialog.getByLabel("Bytes to send", { exact: true });
  const sample = dialog.getByLabel("Beginning of selected bytes");
  const target = dialog.getByText(/Target · Virtual serial/);
  const transfers = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "transfer.file",
      ),
    );
  await dialog.getByRole("button", { name: "Select source file" }).click();
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  for (const [name, value] of [
    ["Length (bytes)", "6"],
    ["Byte offset", "2"],
    ["Chunk size (bytes)", "4"],
    ["Bytes per second", "8"],
  ] as const)
    await dialog.getByLabel(name, { exact: true }).fill(value);
  await dialog.getByRole("tab", { name: "General", exact: true }).click();
  await expect(range).toHaveText("[2, 8) / 10");
  await expect(dialog.getByText("10 B", { exact: true })).toBeVisible();
  await expect(sample).toHaveText("2: 23 FF 01 02 03 04");
  await expect(
    dialog.getByText(/Chunks: 2 · Estimated pacing delay: 250 ms/),
  ).toBeVisible();
  await expect(target).toBeInViewport({ ratio: 1 });
  const destination = await target.innerText();
  await dialog.screenshot({ path: info.outputPath("same-name-original.png") });
  const hold = await holdNextFile(
    page,
    transferFile("short-source", "payload.bin", "3"),
  );
  await dropAtSource(dialog);
  await hold.started();
  await expect(send).toBeDisabled();
  await expect(dialog.getByText(/Estimated pacing delay/)).toHaveCount(0);
  await hold.release();
  await expect(range).toHaveText("[0, 3) / 3");
  await expect(dialog.getByLabel("Source file", { exact: true })).toHaveValue(
    "payload.bin",
  );
  await expect(dialog.getByText("3 B", { exact: true })).toBeVisible();
  await expect(sample).toHaveText("0: 00 FE 23");
  await expect(
    dialog.getByText(/Chunks: 1 · Estimated pacing delay: 0 ms/),
  ).toBeInViewport();
  await expect(target).toHaveText(destination);
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect(send).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("same-name-short.png") });
  expect(await transfers()).toEqual([]);
  await send.click();
  await expect.poll(transfers).toMatchObject([
    {
      target: { id: "session", sessionEpoch: "1" },
      params: {
        sourceRef: { id: "short-source", revision: "1" },
        offset: "0",
        length: "3",
        chunkBytes: "4",
        bytesPerSecond: "8",
      },
    },
  ]);
});

for (const kind of ["choose", "drop"] as const) {
  test(`raw ${kind} discards late replacements and keeps the edited range`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 580 });
    await openSerial(page, true);
    const dialog = await openFileTransfer(page);
    const pick = dialog.getByRole("button", { name: "Select source file" });
    const send = dialog.getByRole("button", { name: "Send file", exact: true });
    await pick.click();
    await expect(send).toBeEnabled();
    await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
    await dialog.getByLabel("Length (bytes)", { exact: true }).fill("3");
    await dialog.getByLabel("Byte offset", { exact: true }).fill("2");
    await dialog.getByRole("tab", { name: "General", exact: true }).click();
    const range = dialog.getByLabel("Bytes to send", { exact: true });
    await expect(range).toHaveText("[2, 5) / 10");
    const hold = await holdNextFile(page, transferFile("old", "old.bin", "20"));
    if (kind === "choose") await pick.press("Enter");
    else await dropAtSource(dialog);
    await hold.started();
    await expect(send).toBeDisabled();
    await dialog.screenshot({
      path: info.outputPath("raw-" + kind + "-pending.png"),
    });
    if (kind === "choose") {
      await publishSessionChange(page, 2, { readOnly: true });
      await expect(send).toHaveAccessibleDescription(en["workbench.readOnly"]);
      await publishSessionChange(page, 3);
      await expect(send).not.toHaveAccessibleDescription(
        en["workbench.readOnly"],
      );
      await expect(pick).toBeEnabled({ timeout: 2000 });
    } else {
      const stop = dialog.getByRole("button", {
        name: "Stop waiting",
        exact: true,
      });
      await expect(stop).toHaveAccessibleDescription("Loading dropped file…", {
        timeout: 2000,
      });
      await stop.press("Space");
      await expect(pick).toBeFocused();
    }
    await expect(send).toBeEnabled();
    await hold.release();
    await expect(dialog.getByLabel("Source file", { exact: true })).toHaveValue(
      "payload.bin",
    );
    await expect(range).toHaveText("[2, 5) / 10");
    await expect(send).toHaveAccessibleDescription(/Stopped waiting/);
    await expect(send).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({
      path: info.outputPath("raw-" + kind + "-stopped.png"),
    });
    await auditAccessibility(page, info, "raw-" + kind + "-stopped");
    if (kind === "choose") {
      await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
      const chunk = dialog.getByLabel("Chunk size (bytes)", { exact: true });
      await chunk.fill("0");
      await expect(chunk).toHaveAccessibleDescription(/16384/);
      await expect(send).toBeDisabled();
      await expect(dialog.getByText(/Stopped waiting/)).toHaveCount(0);
      await chunk.fill("4");
      await expect(dialog.getByText(/Estimated pacing delay/)).toBeVisible();
      await dialog.getByRole("tab", { name: "General", exact: true }).click();
    }
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "transfer.file",
        ),
      ),
    ).toEqual([]);
    await pick.click();
    await expect(range).toHaveText("[0, 10) / 10");
    await expect(send).toBeEnabled();
    await expect(dialog.getByText(/Stopped waiting/)).toHaveCount(0);
  });
}

test("file pacing previews partial chunks and rejects Host limits before sending", async ({
  page,
}) => {
  await page.setViewportSize({ width: 460, height: 700 });
  await openSerial(page);
  const dialog = await openFileTransfer(page);
  await dialog.getByRole("button", { name: "Select source file" }).click();
  const send = dialog.getByRole("button", { name: "Send file", exact: true });
  await expect(
    dialog.getByText("Chunks: 1 · Estimated pacing delay: 0 ms (excludes I/O)"),
  ).toBeVisible();
  await dialog.screenshot({ path: test.info().outputPath("raw-general.png") });
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  await dialog.screenshot({ path: test.info().outputPath("raw-advanced.png") });
  await expect(
    dialog.getByText("payload.bin", { exact: true }),
  ).toBeInViewport();
  await expect(dialog.getByText(/Target · Virtual serial/)).toBeInViewport();
  await expect(dialog.getByLabel("Beginning of selected bytes")).toBeInViewport(
    { ratio: 1 },
  );
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  for (const label of [
    "Byte offset",
    "Length (bytes)",
    "Chunk size (bytes)",
    "Bytes per second",
    "Chunk interval (ms)",
    "Write wait (ms)",
  ]) {
    const input = field(label);
    const original = await input.inputValue();
    await pasteLines(input, "1\r\n0");
    await expect(input).toHaveValue("1 0");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(
      /(?:within the file|integer from)/,
    );
    await expect(send).toBeDisabled();
    await expect(dialog.getByText(/Estimated pacing delay/)).toHaveCount(0);
    await input.press("Enter");
    if (label === "Chunk size (bytes)")
      await dialog.screenshot({
        path: test.info().outputPath("raw-invalid-chunk.png"),
      });
    await input.fill(original);
    await expect(send).toBeEnabled();
  }
  for (const [label, max, desired] of [
    ["Chunk size (bytes)", 16384, "4"],
    ["Bytes per second", 16777216, "8"],
    ["Chunk interval (ms)", 2147483647, "300"],
    ["Write wait (ms)", 2147483647, "1000"],
  ] as const) {
    await field(label).fill(String(max + 1));
    await expect(field(label)).toHaveAccessibleDescription(
      new RegExp(String(max)),
    );
    await expect(field(label)).toHaveAttribute("aria-invalid", "true");
    await expect(send).toBeDisabled();
    await expect(dialog.getByText(/Estimated pacing delay/)).toHaveCount(0);
    await field(label).fill(String(max));
    await expect(send).toBeEnabled();
    await field(label).fill(desired);
  }
  const pace = dialog.getByText(
    "Chunks: 3 · Estimated pacing delay: 800 ms (excludes I/O)",
  );
  await expect(pace).toBeVisible();
  await dialog.getByRole("tab", { name: "General", exact: true }).click();
  await expect(pace).toBeVisible();
  const operations = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) => call.actionId === "transfer.file")
        .map((call) => call.params),
    );
  expect(await operations()).toEqual([]);
  await send.click();
  await expect.poll(operations).toEqual([
    expect.objectContaining({
      length: "10",
      chunkBytes: "4",
      bytesPerSecond: "8",
      interChunkMs: "300",
      writeWaitMs: "1000",
    }),
  ]);
});

test("raw file confirmation keeps the full source and ignores held Enter in a narrow Chinese window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 530 });
  const name = "board-rev.4-".repeat(8) + "sampling-a17.bin";
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    transferSource: transferFile("fixed-source", name, "10"),
  });
  const send = dialog.getByRole("button", { name: "发送文件", exact: true });
  await dialog.getByRole("button", { name: "选择源文件" }).click();
  await expect(send).toBeEnabled();
  await dialog.getByRole("tab", { name: "高级", exact: true }).click();
  const field = dialog.getByLabel("长度（字节）", { exact: true });
  await field.fill("3");
  await expect(dialog.getByLabel("选区开头字节")).toHaveText("0: 00 FE 23");
  await page.keyboard.down("Enter");
  await send.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(send).toBeEnabled();
  await expect(dialog.getByText(name, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(
    dialog
      .getByRole("tabpanel", { name: "直接发送", exact: true })
      .getByText(/目标 · Virtual serial · 会话 session · 代次 1/),
  ).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByLabel("实际发送字节")).toHaveText("[0, 3) / 10");
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("raw-name-410-zh.png") });
  await send.press("Shift+Tab");
  const wait = dialog.getByLabel("写入等待（毫秒）", { exact: true });
  await expect(wait).toBeFocused();
  await expect(wait).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText(name, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(send).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("raw-keyboard-410-zh.png") });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "transfer.file",
      ),
    ),
  ).toEqual([]);
});

test("closing a loading transfer panel keeps the draft and only attaches drop handling on reopen", async ({
  page,
}) => {
  const { pattern, requests, release } = await holdWorkbenchChunk(
    page,
    "transfer-panel",
  );
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  const listeners = () =>
    page.evaluate(() => window.workbenchFixture.dropTransferFile(-10, -10));
  try {
    await openSerial(page);
    await draft.fill("keep draft");
    expect(requests()).toBe(0);
    const dialog = await openFileTransfer(page);
    await expect.poll(requests).toBe(1);
    await expect(dialog.getByRole("status")).toHaveText("Loading…");
    expect(await listeners()).toBe(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(menu).toBeFocused();
    await draft.fill("keep editing");
    const completed = page.waitForResponse(pattern);
    release();
    await completed;
    await expect(dialog).toBeHidden();
    await expect(draft).toBeFocused();
    expect(await listeners()).toBe(0);
  } finally {
    release();
  }
  const reopened = await openFileTransfer(page);
  await expect(
    reopened.getByRole("button", { name: "Select source file" }),
  ).toBeEnabled();
  await expect.poll(listeners).toBe(1);
  expect(requests()).toBe(1);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect.poll(listeners).toBe(0);
  await expect(draft).toHaveValue("keep editing");
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      return {
        claims: fixture.transferDropClaims,
        picks: fixture.filePickerCalls,
        sends: fixture.invocations.filter(
          ({ actionId }) => actionId === "transfer.file",
        ),
      };
    }),
  ).toEqual({ claims: [], picks: [], sends: [] });
});

test("raw transfer explains write restrictions and never resumes sending on its own", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 460, height: 700 });
  await openSerial(page, true);
  const dialog = await openFileTransfer(page);
  await dialog.getByRole("button", { name: "Select source file" }).click();
  const send = dialog.getByRole("button", { name: "Send file", exact: true });
  await expect(send).toBeEnabled();
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  const chunk = dialog.getByLabel("Chunk size (bytes)", { exact: true });
  await chunk.fill("4");
  const lease = {
    kind: "file_protocol",
    state: "active",
    leaseId: "transfer",
    actorId: "sender",
    sessionId: "session",
    sessionEpoch: "1",
    ownerOperationId: "operation",
    executionMode: "independent",
    expiresAtMonoNs: "5000",
  } as const;
  let revision = 1;
  async function restrict(
    change: Partial<SessionSnapshot>,
    reason: string,
    shot?: string,
  ) {
    await publishSessionChange(page, ++revision, change);
    await expect(send).toBeDisabled();
    await expect(send).toHaveAccessibleDescription(reason);
    if (shot) await dialog.screenshot({ path: info.outputPath(shot) });
    await expect(dialog.getByText(reason, { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(dialog.getByText(/Estimated pacing delay/)).toHaveCount(0);
    await expect(
      dialog.getByLabel("Write wait (ms)", { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText(/Target · Virtual serial/)).toBeInViewport({
      ratio: 1,
    });
    await expect(chunk).toHaveValue("4");
    await expect(
      dialog.getByText("payload.bin", { exact: true }),
    ).toBeVisible();
  }
  await restrict(
    { txGate: "configuration_pending" },
    en["workbench.configurationPending"],
    "raw-pending.png",
  );
  await restrict({ txGate: "control_unknown" }, en["workbench.controlUnknown"]);
  await restrict({ readOnly: true }, en["workbench.readOnly"]);
  await restrict({ lease }, en["nativeError.fileProtocolConflict"]);
  await restrict(
    { lease: { ...lease, state: "revoking" } },
    en["nativeError.fileProtocolConflict"],
  );
  await restrict(
    { lease: { ...lease, kind: "configuration_trial" } },
    en["nativeError.configurationTrial"],
    "raw-trial.png",
  );
  await publishSessionChange(page, ++revision);
  await expect(send).toBeEnabled();
  await expect(send).not.toHaveAttribute("aria-describedby");
  await expect(
    dialog.getByText(/Chunks: 3 · Estimated pacing delay/),
  ).toBeInViewport({ ratio: 1 });
  await expect(chunk).toHaveValue("4");
  await expect(
    dialog.getByText(en["nativeError.configurationTrial"]),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "transfer.file",
      ),
    ),
  ).toHaveLength(0);
});

async function showTasks(page: Page, zh: boolean) {
  await page
    .getByRole("button", {
      name: zh ? "工作区菜单" : "Workspace menu",
      exact: true,
    })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: zh ? "任务" : "Tasks", exact: true })
    .click();
  return page.getByRole("dialog", {
    name: zh ? "任务" : "Tasks",
    exact: true,
  });
}

function verification(
  index: number,
  state: Operation["state"],
  revision = 1,
): Operation {
  const hostId = "workbench-gui-host";
  return {
    ...operation("receipt-" + index),
    executionHostId: hostId,
    requestId: "00000000-0000-4000-8000-" + String(index).padStart(12, "0"),
    target: { kind: "file", hostId, id: "sample-" + index + "-bin" },
    owner: { kind: "host", id: hostId },
    actionId: "capture.verify",
    executionMode: "independent",
    acceptedAt: new Date(
      Date.UTC(2026, 11, 24, 12, 30, 15, index * 10),
    ).toISOString(),
    state,
    revision: String(revision),
    progress: {
      completed: state === "succeeded" ? "100" : String(revision * 10),
      total: "100",
      unit: "bytes",
    },
  };
}
async function publishTasks(page: Page, operations: Operation[]) {
  expect(
    await page.evaluate(
      (ops) => window.workbenchFixture.emitPeerOperations(JSON.parse(ops)),
      JSON.stringify(operations),
    ),
  ).toBeGreaterThan(0);
}

for (const zh of [true, false]) {
  test(`task list keeps the selected operation stable during progress (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: zh ? 360 : 960, height: 620 });
    await seedWorkbenchFixture(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      transferSource: transferFile("fixed-source", "payload.bin", "10"),
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: (zh ? "打开" : "Open") + " Virtual serial",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("tab", { name: "Virtual serial", exact: true }),
    ).toBeVisible();
    const tasks = await showTasks(page, zh);
    const rows = tasks.getByRole("listitem");
    await expect(tasks).toBeVisible();
    await expect(rows).toHaveCount(0);
    await tasks.screenshot({ path: info.outputPath("empty.png") });
    await publishTasks(page, [
      verification(1, "succeeded"),
      verification(2, "running"),
      verification(3, "running"),
    ]);
    await expect(rows).toHaveCount(3);
    await publishTasks(
      page,
      Array.from({ length: 10 }, (_, i) => verification(4 + i, "succeeded")),
    );
    await expect(rows).toHaveCount(13);
    const filter = tasks.getByRole("searchbox");
    await expect(filter).toBeVisible();
    await expect(rows.nth(0)).toContainText("sample-3-bin");
    await expect(rows.nth(1)).toContainText("sample-2-bin");
    await expect(rows.nth(2)).toContainText("sample-13-bin");
    const toolbar = filter.locator("xpath=..");
    const box = await toolbar.boundingBox();
    expect(box?.height).toBeLessThanOrEqual(36);
    await expect(rows.nth(4)).toBeInViewport({ ratio: 0.9 });
    await tasks.screenshot({ path: info.outputPath("tasks.png") });
    const current = rows.filter({ hasText: "sample-3-bin" });
    const trigger = current.getByRole("button").first();
    await expect(trigger).toHaveAccessibleDescription(/sample-3-bin/);
    await filter.press("ArrowDown");
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    const detail = page.getByRole("dialog", {
      name: zh ? "查看详情" : "View details",
      exact: true,
    });
    await expect(detail).toContainText("sample-3-bin");
    await page.screenshot({ path: info.outputPath("task-popover.png") });
    const ordinal = () =>
      current.evaluate((node) =>
        Array.from(node.parentElement!.children).indexOf(node),
      );
    const before = await ordinal();
    await publishTasks(page, [verification(3, "running", 2)]);
    await expect(current).toContainText("20 B");
    await expect(detail).toContainText("20 B");
    await expect(detail).toBeInViewport();
    await page.screenshot({ path: info.outputPath("progress.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(await ordinal()).toBe(before);
    expect(before).toBe(0);
    await expect(trigger).toBeInViewport();
    await trigger.press("Enter");
    await publishTasks(page, [verification(3, "succeeded", 3)]);
    await expect(detail).toContainText("100 B");
    await expect(detail).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport();
    expect(await ordinal()).toBe(0);
    await filter.focus();
    await expect(rows.first()).toContainText("sample-2-bin");
    const filterTop = () =>
      filter.evaluate((element) => element.getBoundingClientRect().top);
    const top = await filterTop();
    await filter.fill("SAMPLE-13-BIN");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("sample-13-bin");
    expect(await filterTop()).toBeCloseTo(top, 0);
    await tasks.screenshot({ path: info.outputPath("matched.png") });
    await filter.fill("no-match");
    await expect(rows).toHaveCount(0);
    await expect(tasks).toContainText(
      zh ? "没有匹配的任务" : "No matching tasks",
    );
    expect(await filterTop()).toBeCloseTo(top, 0);
    await filter.press("Escape");
    await expect(filter).toBeFocused();
    await expect(rows).toHaveCount(13);
    await expect
      .poll(() => tasks.evaluate((node) => node.scrollWidth - node.clientWidth))
      .toBeLessThanOrEqual(1);
    await auditAccessibility(page, info, "task-list");
    expect(
      await page.evaluate(() => window.workbenchFixture.invocations),
    ).toEqual([]);
    await filter.press("Escape");
    await expect(tasks).toBeHidden();
  });
}

async function startTransferTask(page: Page, zh: boolean, paged = false) {
  const dialog = await openProtocolTransfer(page, {
    language: zh ? "zh" : "en",
    theme: zh ? "dark" : "light",
    transferSource: transferFile(
      "fixed-source",
      "payload.bin",
      paged ? "70" : "10",
    ),
  });
  await dialog
    .getByRole("button", { name: zh ? "选择源文件" : "Select source file" })
    .click();
  if (paged) {
    await dialog
      .getByRole("tab", { name: zh ? "高级" : "Advanced", exact: true })
      .click();
    await dialog
      .getByLabel(zh ? "分块大小（字节）" : "Chunk size (bytes)")
      .fill("2");
  }
  await dialog
    .getByRole("button", { name: zh ? "发送文件" : "Send file", exact: true })
    .click();
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("dialog", { name: zh ? "未完成的工作" : "Unfinished work" })
    .getByRole("button", { name: zh ? "放弃并继续" : "Discard and continue" })
    .click();
  await expect(dialog).toBeHidden();
  return showTasks(page, zh);
}

for (const zh of [false, true]) {
  test(`file receipt cursor survives a denied page and returns keyboard focus (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 980, height: 760 });
    const tasks = await startTransferTask(page, zh, true);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.workbenchFixture.setTransferProgress(
            "70",
            "0",
            "succeeded",
            "70",
          ),
        ),
      )
      .toBeGreaterThan(0);
    await expect(
      tasks.getByRole("button", { name: zh ? "取消" : "Cancel", exact: true }),
    ).toHaveCount(0);
    await page.setViewportSize({ width: zh ? 360 : 820, height: 590 });
    const label = zh ? "回执" : "Receipt";
    const receipts = tasks.getByRole("region", { name: label, exact: true });
    const open = receipts.getByRole("button", { name: label, exact: true });
    const next = receipts.getByRole("button", {
      name: zh ? "下一页" : "Next",
      exact: true,
    });
    const prev = receipts.getByRole("button", {
      name: zh ? "上一页" : "Previous",
      exact: true,
    });
    const retry = receipts.getByRole("button", {
      name: zh ? "重试" : "Retry",
      exact: true,
    });
    const rows = receipts.getByRole("listitem");
    const offsets = () =>
      page.evaluate(() => window.workbenchFixture.receiptStarts);
    await open.press("Enter");
    await expect(rows).toHaveCount(32);
    await expect(rows.first()).toContainText("[0, 2)");
    await expect(rows.last()).toContainText("[62, 64)");
    const status = receipts.getByRole("status");
    await expect(status).toContainText(
      zh ? "第 1 页 · 1–32 / 35 条 · 已封存" : "Page 1 · 1–32 of 35 · Sealed",
    );
    const refresh = receipts.getByRole("button", {
      name: zh ? "刷新" : "Refresh",
      exact: true,
    });
    await expect(open).toBeFocused();
    await expect(open).toHaveAttribute("aria-expanded", "true");
    const top = (await open.boundingBox())!.y;
    await tasks.screenshot({ path: info.outputPath("first.png") });
    const trigger = rows.first().getByRole("button");
    await expect(trigger).toHaveAccessibleDescription(/\[0, 2\)/);
    await trigger.press("Enter");
    const details = page.getByRole("textbox", {
      name: zh ? "查看详情" : "View details",
      exact: true,
    });
    await expect(details).toHaveValue(/"sourceOffset": "0"/);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await rows.last().getByRole("button").focus();
    await expect(next).toBeInViewport();
    await page.evaluate(() => {
      window.workbenchFixture.denyReceiptPage = true;
    });
    await next.press("Enter");
    await expect(retry).toBeFocused();
    expect((await open.boundingBox())!.y).toBe(top);
    await expect(receipts.getByRole("alert")).toBeVisible();
    await expect(rows).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("retry.png") });
    await retry.press("Enter");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("[64, 66)");
    await expect(rows.last()).toContainText("[68, 70)");
    await expect(next).toBeDisabled();
    await tasks.screenshot({ path: info.outputPath("last.png") });
    await expect(status).toContainText(
      zh ? "第 2 页 · 33–35 / 35 条" : "Page 2 · 33–35 of 35",
    );
    await expect(receipts.getByRole("alert")).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await page.keyboard.down("Enter");
    await expect.poll(offsets).toEqual(["0", "32", "32", "32"]);
    await expect(refresh).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await prev.press("Enter");
    await expect(rows).toHaveCount(32);
    await expect(prev).toBeDisabled();
    await expect(next).toBeFocused();
    expect((await open.boundingBox())!.y).toBe(top);
    await auditAccessibility(page, info, "receipt-pages");
    await open.press("Enter");
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toHaveCount(0);
    await expect(next).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(await offsets()).toEqual(["0", "32", "32", "32", "0"]);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .map(({ actionId }) => actionId)
          .filter((id) => id === "transfer.file" || id === "operation.cancel"),
      ),
    ).toEqual(["transfer.file"]);
  });
}

for (const zh of [false, true]) {
  test(`task status filters keep cancellation on its own row (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const tasks = await startTransferTask(page, zh);
    await page.setViewportSize({ width: zh ? 360 : 960, height: 620 });
    await publishTasks(page, [
      verification(1, "succeeded"),
      verification(2, "running"),
      verification(3, "running"),
    ]);
    const rows = tasks.getByRole("listitem");
    const search = tasks.getByRole("searchbox");
    const status = tasks.getByRole("combobox", {
      name: zh ? "主机任务状态" : "Host task status",
      exact: true,
    });
    const choose = async (name: string) => {
      await status.click();
      await page.getByRole("option", { name, exact: true }).click();
      await expect(status).toHaveText(name);
    };
    const active = zh ? "进行中" : "Active";
    const calls = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((c) => c.actionId === "operation.cancel")
          .map((c) => c.target.id),
      );
    await choose(active);
    await expect(rows).toHaveCount(3);
    await search.fill("sample-");
    await expect(rows).toHaveCount(2);
    const peer = rows.filter({ hasText: "sample-2-bin" });
    await peer
      .getByRole("button", { name: zh ? "查看详情" : "View details" })
      .click();
    const detail = page.getByRole("dialog", {
      name: zh ? "查看详情" : "View details",
      exact: true,
    });
    await expect(detail).toContainText("sample-2-bin");
    await expect(detail).toContainText(
      zh ? "主机任务状态" : "Host task status",
    );
    await expect(detail.locator("time").first()).toHaveText(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/,
    );
    await publishTasks(page, [verification(2, "succeeded", 2)]);
    await expect(detail).toBeHidden();
    await expect(search).toBeFocused();
    await expect(rows).toHaveCount(1);
    const cancel = rows.getByRole("button", {
      name: zh ? "取消" : "Cancel",
      exact: true,
    });
    await expect(cancel).toBeEnabled();
    await cancel.focus();
    await page.keyboard.down("Space");
    await publishTasks(page, [verification(3, "succeeded", 2)]);
    await expect(rows).toHaveCount(0);
    await page.keyboard.up("Space");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("sample-");
    await tasks.screenshot({ path: info.outputPath("filtered-empty.png") });
    expect(await calls()).toEqual([]);
    await search.press("Escape");
    await expect(rows).toHaveCount(1);
    await publishTasks(page, [verification(4, "running")]);
    await expect(rows).toHaveCount(2);
    const next = rows
      .filter({ hasText: "sample-4-bin" })
      .getByRole("button", { name: zh ? "取消" : "Cancel", exact: true });
    await expect(next).toBeEnabled();
    await next.focus();
    await page.keyboard.down("Space");
    await publishTasks(page, [verification(4, "succeeded", 2)]);
    await expect(rows).toHaveCount(1);
    await page.keyboard.up("Space");
    await expect(search).toBeFocused();
    expect(await calls()).toEqual([]);
    await expect(cancel).toHaveAccessibleDescription(/Virtual serial/);
    await cancel.press("Enter");
    await expect(rows).toContainText([zh ? "已请求停止" : "Stop requested"]);
    await expect(cancel).toHaveCount(0);
    await expect(rows).toBeFocused();
    await tasks.screenshot({ path: info.outputPath("active-wait.png") });
    await page.evaluate(() =>
      window.workbenchFixture.setTransferProgress("4", "1", "cancelled", "7"),
    );
    await expect(rows).toHaveCount(0);
    await expect(search).toBeFocused();
    await choose(zh ? "已结束" : "Finished");
    await expect(rows).toHaveCount(5);
    await choose(zh ? "已停止" : "Stopped");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText([zh ? "发送文件" : "Send file"]);
    await tasks.screenshot({ path: info.outputPath("filtered-result.png") });
    expect(await calls()).toEqual(["fixture-file-transfer"]);
    expect(
      await tasks.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
  });

  test(`task cancellation requires a fresh press and follows settlement in ${zh ? "Chinese" : "English"}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: zh ? 1240 : 420,
      height: zh ? 800 : 620,
    });
    const tasks = await startTransferTask(page, zh);
    const cancel = tasks.getByRole("button", {
      name: zh ? "取消" : "Cancel",
      exact: true,
    });
    const calls = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "operation.cancel")
          .map(({ target }) => target.id),
      );
    await expect(cancel).toBeEnabled();
    await expect(cancel).toHaveAccessibleDescription(
      /Virtual serial.*(Epoch|代次) 1/,
    );
    const row = tasks.getByRole("listitem", {
      name: zh ? "发送文件" : "Send file",
    });
    await tasks.screenshot({ path: info.outputPath("task-ready.png") });
    await repeatEnterAfterTab(page, tasks, cancel);
    await expect(cancel).toBeFocused();
    expect(await calls()).toEqual([]);
    await cancel.press("Enter");
    await expect(
      tasks.getByText(zh ? "已请求停止" : "Stop requested", { exact: true }),
    ).toBeVisible();
    await expect(cancel).toHaveCount(0);
    await expect(row).toBeFocused();
    await tasks.screenshot({ path: info.outputPath("task-pending.png") });
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.workbenchFixture.setTransferProgress(
            "4",
            "1",
            "cancelled",
            "7",
          ),
        ),
      )
      .toBeGreaterThan(0);
    await expect(
      tasks.getByText(zh ? "已停止" : "Stopped", { exact: true }),
    ).toBeVisible();
    await expect(cancel).toHaveCount(0);
    await expect(row).toBeFocused();
    expect(await calls()).toEqual(["fixture-file-transfer"]);
    await tasks.screenshot({ path: info.outputPath("task-settled.png") });
  });
}

async function checkSamplingPaused(page: Page) {
  const count = () =>
    page.evaluate(() => window.workbenchFixture.sourceReadCount);
  const before = await count();
  expect(before).toBeGreaterThan(0);
  await page.clock.runFor(1250);
  expect(await count()).toBe(before);
}

for (const zh of [false, true]) {
  test(`hidden source progress pauses and resumes in task search (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    await page.clock.install();
    const tasks = await startTransferTask(page, zh);
    await page.setViewportSize({ width: zh ? 360 : 820, height: 610 });
    await publishTasks(page, [verification(8, "succeeded")]);
    const read = tasks.getByLabel(
      zh ? "已读取源文件字节" : "Source bytes read",
      { exact: true },
    );
    const bar = tasks.getByRole("progressbar");
    await page.evaluate(() =>
      window.workbenchFixture.setTransferProgress("4", "0", "running", "6"),
    );
    await expect(read).toHaveText("6 B");
    const filter = tasks.getByRole("searchbox");
    await filter.fill("sample-8-bin");
    await expect(bar).toBeHidden();
    await checkSamplingPaused(page);
    await page.evaluate(() => {
      window.workbenchFixture.rejectSourceRead = true;
    });
    await filter.press("Escape");
    await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
    await expect(filter).toBeFocused();
    await expect
      .soft(read)
      .toHaveText(zh ? "查询失败" : "Query failed", { timeout: 2500 });
    await expect(tasks).not.toContainText("private/payload.bin");
    await tasks.screenshot({ path: info.outputPath("source-unavailable.png") });
    await page.evaluate(() => {
      window.workbenchFixture.rejectSourceRead = false;
      window.workbenchFixture.setTransferProgress("4", "0", "running", "7");
    });
    await expect(read).toHaveText("7 B");
    await expect(filter).toBeFocused();
    await tasks.screenshot({ path: info.outputPath("source-restored.png") });
    await page.evaluate(() =>
      window.workbenchFixture.setTransferProgress("4", "0", "cancelled", "8"),
    );
    await expect(read).toHaveText("8 B");
    await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
    await checkSamplingPaused(page);
    await auditAccessibility(page, info, "source-read");
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(
            (c) =>
              c.actionId === "operation.cancel" ||
              c.actionId === "transfer.file",
          )
          .map((c) => c.actionId),
      ),
    ).toEqual(["transfer.file"]);
  });
}

for (const zh of [true, false]) {
  test(`leaving temporary file options protects the draft without offering a broken save (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const t = zh ? zhCN : en;
    await page.setViewportSize(
      zh ? { width: 420, height: 540 } : { width: 1000, height: 720 },
    );
    const dialog = await openProtocolTransfer(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
    });
    await dialog
      .getByRole("tab", { name: t["workbench.tools.advanced"], exact: true })
      .click();
    const rate = dialog.getByRole("textbox", {
      name: t["workbench.tools.bytesPerSecond"],
      exact: true,
    });
    const original = await rate.inputValue();
    await rate.fill("240");
    await page.keyboard.press("Escape");
    const review = page.getByRole("dialog", { name: t["lifecycle.title"] });
    await expect(review).toBeVisible();
    await review.screenshot({
      path: info.outputPath("file-options-close.png"),
    });
    await expect(
      review.getByText(t["workbench.tools.transferOptions"], { exact: true }),
    ).toBeVisible();
    await expect(
      review.getByRole("button", { name: t["lifecycle.save"], exact: true }),
    ).toHaveCount(0);
    const cancel = review.getByRole("button", {
      name: t["common.cancel"],
      exact: true,
    });
    await expect(cancel).toBeFocused();
    await cancel.press("Enter");
    await expect(review).toBeHidden();
    await expect(rate).toHaveValue("240");
    await expect(rate).toBeFocused();
    const discard = review.getByRole("button", {
      name: t["lifecycle.discard"],
      exact: true,
    });
    await page.keyboard.down("Enter");
    try {
      await page.keyboard.press("Escape");
      await discard.focus();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(discard).toBeFocused();
    await discard.press("Enter");
    await expect(dialog).toBeHidden();
    await showProtocolTransfer(page, zh);
    await dialog
      .getByRole("tab", { name: t["workbench.tools.advanced"], exact: true })
      .click();
    await expect(rate).toHaveValue(original);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(({ actionId }) =>
          [
            "transfer.file",
            "session.tx",
            "workspace.save",
            "operation.cancel",
          ].includes(actionId),
        ),
      ),
    ).toEqual([]);
  });
}

test("reopened raw transfer keeps uncertain bytes visible after a folded transfer stops", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    watchOperations: true,
    transferSource: transferFile("fixed-source", "payload.bin", "10"),
  });
  await dialog.getByRole("button", { name: "选择源文件" }).click();
  await dialog.getByRole("button", { name: "发送文件", exact: true }).click();
  const bar = dialog.getByRole("progressbar", { name: "传输进度" });
  await expect(bar).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "放弃并继续" }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.setTransferProgress("4", "1", "running", "6"),
      ),
    )
    .toBeGreaterThan(0);
  await showProtocolTransfer(page, true);
  await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
  const stop = dialog.getByRole("button", { name: "取消", exact: true });
  await expect(stop).toHaveAccessibleDescription(/当前窗口.*Virtual serial/);
  await expect(stop).not.toHaveAccessibleDescription(/payload.bin/);
  const header = dialog.locator("summary").filter({ hasText: "当前窗口" });
  await header.press("Enter");
  await expect(bar).toBeHidden();
  await expect(header).toContainText("结果未知字节 1 B");
  await page.evaluate(() =>
    window.workbenchFixture.setTransferProgress("4", "1", "cancelled", "6"),
  );
  await expect(header).toContainText("已停止");
  await expect(bar).toBeVisible();
  await expect(dialog.getByLabel("结果未知字节")).toHaveText("1 B");
  await expect(stop).toHaveCount(0);
  await dialog.screenshot({ path: info.outputPath("raw-uncertain.png") });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) =>
          ["transfer.file", "operation.cancel"].includes(call.actionId),
        )
        .map((call) => call.actionId),
    ),
  ).toEqual(["transfer.file"]);
});

test("file transfer follows Host byte evidence and explicitly cancels the same operation", async ({
  page,
}) => {
  await page.clock.install();
  await openSerial(page);
  const dialog = await openFileTransfer(page);
  await dialog.getByRole("button", { name: "Select source file" }).click();
  await expect(dialog.getByText("payload.bin", { exact: true })).toBeVisible();
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  await dialog.getByLabel("Chunk size (bytes)").fill("2");
  await dialog.getByRole("button", { name: "Send file", exact: true }).click();
  const bar = dialog.getByRole("progressbar", { name: "Transfer progress" });
  await expect(bar).toHaveAttribute("aria-valuetext", "0 B / 10 B");

  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.setTransferProgress("4", "1", "running", "6"),
      ),
    )
    .toBeGreaterThan(0);
  await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
  await expect(dialog.getByLabel("Source bytes read")).toHaveText("6 B");
  const summary = dialog
    .locator("summary")
    .filter({ has: page.getByRole("status") });
  await expect(summary).not.toContainText("fixture-file-transfer");
  await expect(summary).toContainText("This window");
  await summary.press("Enter");
  await expect(bar).toBeHidden();
  await expect(summary).toContainText("4 B / 10 B");
  await expect(summary).toContainText("Bytes with unknown outcome");
  await expect(summary).toContainText("1 B");
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveAccessibleDescription(/This window.*payload.bin.*Virtual serial/);
  await dialog.screenshot({ path: test.info().outputPath("raw-folded.png") });
  await checkSamplingPaused(page);
  await summary.press("Enter");
  await expect(dialog.getByLabel("Source bytes read")).toHaveText("6 B");
  await expect(summary).toBeFocused();
  await expect(dialog.getByLabel("Bytes with unknown outcome")).toHaveText(
    "1 B",
  );
  await page.setViewportSize({ width: 420, height: 540 });
  await expect(dialog.getByRole("tab", { name: "Advanced" })).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText(/Target · Virtual serial/)).toBeInViewport({
    ratio: 1,
  });
  await dialog.screenshot({ path: test.info().outputPath("raw-active.png") });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "operation.cancel")
          .map(({ target }) => target.id),
      ),
    )
    .toEqual(["fixture-file-transfer"]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.setTransferProgress("4", "0", "cancelled", "8"),
      ),
    )
    .toBeGreaterThan(0);
  await expect(
    dialog.getByRole("status").filter({ hasText: "Stopped" }),
  ).toBeVisible();
  await expect(bar).toBeHidden();
  await expect(summary).toContainText("4 B / 10 B");
  await expect(
    dialog.getByText("No device acknowledgement provided"),
  ).toBeVisible();
  const chunk = dialog.getByLabel("Chunk size (bytes)");
  await expect(chunk).toHaveValue("2");
  await expect(chunk).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: test.info().outputPath("raw-stopped.png") });
  await summary.press("Enter");
  await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
  await expect(dialog.getByLabel("Source bytes read")).toHaveText("8 B");
  await expect(dialog.getByLabel("Bytes with unknown outcome")).toBeInViewport({
    ratio: 1,
  });
  await expect(summary).toBeFocused();
  await expect(dialog.getByLabel("Bytes with unknown outcome")).toHaveText(
    "0 B",
  );
  await expect(
    dialog.getByText("No device acknowledgement provided"),
  ).toBeVisible();
});

test("a native drop previews one file at the source field and never submits until confirmed", async ({
  page,
}) => {
  await openSerial(page);
  const dialog = await openFileTransfer(page);
  const source = dialog.getByLabel("Source file", { exact: true });
  await expect(source).toHaveAttribute("placeholder", "Drop one file here");
  const [x, y] = await source.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    return [
      (rect.left + rect.width / 2) * ratio,
      (rect.top + rect.height / 2) * ratio,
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
  await expect(source).toHaveValue("payload.bin");
  await source.focus();
  await expect(source).toBeFocused();
  const sample = dialog.getByLabel("Beginning of selected bytes");
  await expect(sample).toHaveText("0: 00 FE 23 FF 01 02 03 04 05 06");
  await page.setViewportSize({ width: 420, height: 540 });
  await dialog.getByRole("tab", { name: "Advanced", exact: true }).click();
  const length = dialog.getByLabel("Length (bytes)", { exact: true });
  const confirm = dialog.getByRole("button", {
    name: "Send file",
    exact: true,
  });
  await length.fill("0");
  await expect(length).toHaveAttribute("aria-invalid", "true");
  await expect(confirm).toBeDisabled();
  await expect(
    dialog.getByText("Select at least one byte within the file."),
  ).toBeVisible();
  await length.fill("10");
  await dialog.getByLabel("Byte offset", { exact: true }).fill("1");
  await expect(dialog.getByLabel("Bytes to send", { exact: true })).toHaveCount(
    0,
  );
  await expect(sample).toHaveCount(0);
  await dialog.getByLabel("Length (bytes)", { exact: true }).fill("2");
  await expect(dialog.getByLabel("Bytes to send", { exact: true })).toHaveText(
    "[1, 3) / 10",
  );
  await expect(sample).toHaveText("1: FE 23");
  await expect(dialog.getByLabel("Write wait (ms)")).toBeInViewport({
    ratio: 1,
  });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: test.info().outputPath("raw-drop-420.png") });
  expect(await sample.evaluate((node) => node.scrollWidth)).toBe(
    await sample.evaluate((node) => node.clientWidth),
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.transferDropClaims),
  ).toEqual(["91"]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "transfer.file",
      ),
    ),
  ).toEqual([]);
  await dialog.getByRole("button", { name: "Send file", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId === "transfer.file")
          .map(({ params }) => params),
      ),
    )
    .toMatchObject([
      { sourceRef: { id: "fixed-source" }, offset: "1", length: "2" },
    ]);
});
