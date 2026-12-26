import { expect, test, type Page } from "@playwright/test";
import type { SessionSnapshot } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { repeatEnterAfterTab } from "./keyboard";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { openProtocolTransfer, transferFile } from "./file-transfer.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";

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
  for (const [label, max, desired] of [
    ["Chunk size (bytes)", 16384, "4"],
    ["Bytes per second", 16777216, "8"],
    ["Chunk interval (ms)", 2147483647, "300"],
    ["Write wait (ms)", 2147483647, "1000"],
  ] as const) {
    await field(label).fill(String(max + 1));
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

test("a closed TX gate blocks file sends despite existing authorization", async ({
  page,
}) => {
  await openSerial(page, true);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
    .toBe(true);
  const dialog = await openFileTransfer(page);
  await dialog.getByRole("button", { name: "Select source file" }).click();
  const send = dialog.getByRole("button", { name: "Send file", exact: true });
  await expect(send).toBeEnabled();
  const snapshot: SessionSnapshot = {
    ...session(),
    revision: "2",
    txGate: "control_unknown",
  };
  expect(
    await page.evaluate(
      (value) =>
        window.workbenchFixture.publishSession(
          JSON.parse(value) as SessionSnapshot,
        ),
      JSON.stringify(snapshot),
    ),
  ).toBe(1);
  await expect(send).toBeDisabled();
  await expect(
    dialog.getByText("Outcome unknown. Sending paused."),
  ).toBeVisible();
  await expect(dialog.getByText("payload.bin", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "transfer.file",
      ),
    ),
  ).toHaveLength(0);
});

for (const zh of [false, true]) {
  test(`task cancellation requires a fresh press and follows settlement in ${zh ? "Chinese" : "English"}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: zh ? 1240 : 420,
      height: zh ? 800 : 620,
    });
    const dialog = await openProtocolTransfer(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      transferSource: transferFile("fixed-source", "payload.bin", "10"),
    });
    await dialog
      .getByRole("button", { name: zh ? "选择源文件" : "Select source file" })
      .click();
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
    await page
      .getByRole("button", {
        name: zh ? "工作区菜单" : "Workspace menu",
        exact: true,
      })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: zh ? "任务" : "Tasks", exact: true })
      .click();
    const tasks = page.getByRole("dialog", {
      name: zh ? "任务" : "Tasks",
      exact: true,
    });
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

test("file transfer follows Host byte evidence and explicitly cancels the same operation", async ({
  page,
}) => {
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
  await expect(bar).toHaveAttribute("aria-valuetext", "4 B / 10 B");
  await expect(dialog.getByLabel("Source bytes read")).toHaveText("8 B");
  await expect(dialog.getByLabel("Chunk size (bytes)")).toHaveValue("2");
  await expect(dialog.getByLabel("Bytes with unknown outcome")).toBeInViewport({
    ratio: 1,
  });
  await dialog.screenshot({ path: test.info().outputPath("raw-stopped.png") });
  await dialog.getByText("fixture-file-transfer", { exact: true }).click();
  await expect(dialog.getByLabel("Chunk size (bytes)")).toBeInViewport({
    ratio: 1,
  });
  await dialog.getByText("fixture-file-transfer", { exact: true }).click();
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
