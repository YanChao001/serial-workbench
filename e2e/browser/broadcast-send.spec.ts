import {
  confirmWhilePressed,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import {
  releaseAfterChange,
  releaseAfterGateChange,
} from "./schedule-activation";
import { expect, test, type Page } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
import {
  seedWorkbenchFixture,
  publishSessionChange,
} from "./workbench.fixture";

async function prepareBroadcast(
  page: Page,
  language: "en" | "zh" = "en",
  draft?: string,
) {
  const zh = language === "zh";
  const title = zh ? "多端口广播" : "Multi-port broadcast";
  await page.setViewportSize({ width: 1240, height: 800 });
  await seedWorkbenchFixture(page, {
    language,
    theme: zh ? "dark" : "light",
    manualSendReceipts: true,
    watchSessionChanges: true,
    secondDevice: {
      deviceId: "peer-device",
      hostId: "workbench-gui-host",
      systemName: "Peer serial",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: zh ? "打开 Virtual serial" : "Open Virtual serial",
      exact: true,
    })
    .click();
  await page
    .getByRole("combobox", {
      name: zh ? "选择设备" : "Choose device",
      exact: true,
    })
    .click();
  await page.getByRole("option", { name: "Peer serial" }).click();
  await page
    .getByRole("button", {
      name: zh ? "打开 Peer serial" : "Open Peer serial",
      exact: true,
    })
    .click();

  async function openBroadcast() {
    await page
      .getByRole("button", {
        name: zh ? "工作区菜单" : "Workspace menu",
        exact: true,
      })
      .press("ArrowDown");
    await page.getByRole("menuitem", { name: title, exact: true }).click();
    return page.getByRole("dialog", {
      name: title,
      exact: true,
    });
  }

  if (draft)
    await page
      .getByRole("textbox", { name: "Send draft", exact: true })
      .fill(draft);
  const panel = await openBroadcast();
  const first = panel.getByRole("checkbox", { name: /Virtual serial/ });
  const second = panel.getByRole("checkbox", { name: /Peer serial/ });
  const editor = panel.getByRole("textbox", {
    name: zh ? "最终发送字节（HEX）" : "Final bytes (HEX)",
    exact: true,
  });
  const confirm = panel.getByRole("button", {
    name: zh ? "确认并行发送" : "Confirm and send in parallel",
  });
  return {
    openBroadcast,
    panel,
    first,
    second,
    editor,
    confirm,
    receipts: panel.getByRole("region", {
      name: zh ? "逐端口结果" : "Per-port results",
    }),
  };
}

async function broadcastCalls(page: Page) {
  return page.evaluate(() =>
    window.workbenchFixture.invocations.filter(
      (item) => item.actionId === "session.tx",
    ),
  );
}

for (const input of ["pointer", "Space", "pointer-configuration"] as const) {
  test(`broadcast confirmation press expires after a selected port changes (${input})`, async ({
    page,
  }, info) => {
    const { panel, first, second, editor, confirm, receipts } =
      await prepareBroadcast(page, "zh");
    await page.setViewportSize({ width: 480, height: 710 });
    await first.check();
    await second.check();
    await editor.fill("00 FF");
    if (input === "pointer-configuration") {
      await releaseAfterChange(page, confirm, "pointer", async () => {
        await publishSessionChange(page, 2, {
          configurationRevision: "2",
          configuration: { ...session().configuration, baudRate: "9600" },
        });
        await expect(first).toHaveAccessibleName(/9600 \/ 8N1/);
      });
    } else {
      await releaseAfterGateChange(page, confirm, input);
    }

    await panel.screenshot({
      path: info.outputPath(`broadcast-${input}-released.png`),
    });
    expect(await broadcastCalls(page)).toHaveLength(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await expect(receipts).toHaveCount(0);
    await expect(editor).toHaveValue("00 FF");
    await expect(first).toBeChecked();
    await expect(second).toBeChecked();
    const summary = panel.locator('[id$="-summary"]');
    const notice = "未发送。请核对目标和内容后重新确认。";
    await expect(summary).toBeFocused();
    await expect(summary).toContainText(notice);

    await confirm.press("Enter");
    await expect(
      receipts.getByText("已接纳 2 字节 · 未确认 0 字节"),
    ).toHaveCount(2);
    await expect(summary).not.toContainText(notice);
    const calls = await broadcastCalls(page);
    expect(calls.map(({ target }) => target.sessionId).sort()).toEqual([
      "second-session",
      "session",
    ]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual(["AP8=", "AP8="]);
  });
}

test("broadcast waits for committed HEX and an independent press on both ports", async ({
  page,
}, info) => {
  const { panel, first, second, editor, confirm, receipts } =
    await prepareBroadcast(page, "en", "ABC");
  const load = panel.getByRole("button", { name: "Use bytes from send draft" });
  const undo = panel.getByRole("button", { name: "Undo draft replacement" });
  await first.check();
  await second.check();
  await editor.fill("00");
  await editor.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose(" FF");
    await expect(editor).toHaveValue("00 FF");
    await expect(
      panel.getByText("Byte preview", { exact: true }),
    ).toBeVisible();
    await expect(confirm).toHaveAccessibleDescription(
      /1 B per port · 2 selected.*Finish or cancel text input first/,
    );
    await expect(panel.getByText("00", { exact: true })).toBeVisible();
    await expect(first).toBeDisabled();
    await expect(second).toBeDisabled();
    await expect(load).toBeDisabled();
    await panel.screenshot({
      path: info.outputPath("broadcast-composing.png"),
    });
    await confirmWhilePressed(page, confirm, () => commit(" FE"));
  });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("00 FE");
  await expect(receipts).toHaveCount(0);
  expect(await broadcastCalls(page)).toHaveLength(0);
  await withComposition(page, async (compose) => {
    await compose("z");
    await expect(editor).not.toHaveAttribute("aria-invalid", "true");
    await expect(panel.getByText("00 FE", { exact: true })).toBeVisible();
    await confirmWhilePressed(page, load, () => compose(""));
  });
  await expect(editor).toHaveValue("00 FE");
  await load.click();
  await expect(editor).toHaveValue("41 42 43");
  await editor.press("End");
  await withComposition(page, async (compose) => {
    await compose(" AA");
    await expect(confirm).toBeDisabled();
    await confirmWhilePressed(page, undo, () => compose(""));
  });
  await expect(editor).toHaveValue("41 42 43");
  await undo.click();
  await expect(editor).toHaveValue("00 FE");
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  expect(await broadcastCalls(page)).toHaveLength(0);
  await confirm.press("Enter");
  await expect(
    receipts.getByText("2 bytes accepted · 0 bytes unconfirmed"),
  ).toHaveCount(2);
  const calls = await broadcastCalls(page);
  expect(calls.map((call) => call.target.sessionId).sort()).toEqual([
    "second-session",
    "session",
  ]);
  expect(calls.map((call) => call.params.bytesBase64)).toEqual([
    "AP4=",
    "AP4=",
  ]);
});

test("broadcast confirmation press expires when the editor replaces a valid byte", async ({
  page,
}, info) => {
  const { panel, first, second, editor, confirm, receipts } =
    await prepareBroadcast(page);
  await first.check();
  await second.check();
  await editor.fill("00 F0");
  await confirm.hover();
  await page.mouse.down();
  try {
    await editor.hover();
  } finally {
    await page.mouse.up();
  }
  await editor.fill("00 FF");
  await expect(confirm).not.toHaveAccessibleDescription(/Not sent\./);
  await releaseAfterChange(page, confirm, "pointer", async () => {
    await page.keyboard.press("Shift+Tab");
    await expect(editor).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("E");
    await expect(editor).toHaveValue("00 FE");
  });
  await panel.screenshot({
    path: info.outputPath("broadcast-edit-released.png"),
  });
  expect(await broadcastCalls(page)).toHaveLength(0);
  await expect(editor).toBeFocused();
  await expect(receipts).toHaveCount(0);
  await expect(confirm).toHaveAccessibleDescription(/Not sent\./);
  await expect(confirm).toBeEnabled();
  await confirm.press("Enter");
  await expect(
    receipts.getByText("2 bytes accepted · 0 bytes unconfirmed"),
  ).toHaveCount(2);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "AP4=",
    "AP4=",
  ]);
});

test("broadcast confirms one payload for two ports and restores their independent receipts", async ({
  page,
}, info) => {
  const { openBroadcast, panel, first, second, editor, confirm, receipts } =
    await prepareBroadcast(page);
  const wideTarget = await first.boundingBox();
  const wideEditor = await editor.boundingBox();
  if (!wideTarget || !wideEditor)
    throw new Error("Missing wide broadcast form bounds");
  expect(wideEditor.x).toBeGreaterThan(wideTarget.x + wideTarget.width);
  await first.check();
  await editor.fill("00 FF");
  await expect(confirm).toBeDisabled();
  await second.check();
  await expect(panel.getByText("2 B per port · 2 selected")).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.setViewportSize({ width: 440, height: 660 });
  const narrowTarget = await second.boundingBox();
  const narrowEditor = await editor.boundingBox();
  if (!narrowTarget || !narrowEditor)
    throw new Error("Missing narrow broadcast form bounds");
  expect(narrowEditor.y).toBeGreaterThan(narrowTarget.y + narrowTarget.height);
  await repeatEnterAfterTab(page, editor, confirm);
  await expect(editor).toHaveValue(/00 FF\s*$/);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(
    receipts.getByText("2 bytes accepted · 0 bytes unconfirmed"),
  ).toHaveCount(2);
  const calls = await broadcastCalls(page);
  expect(calls.map(({ target }) => target.sessionId).sort()).toEqual([
    "second-session",
    "session",
  ]);
  expect(
    calls.every(
      (call) =>
        call.params.bytesBase64 === "AP8=" &&
        call.executionMode === "independent",
    ),
  ).toBe(true);
  await receipts.screenshot({
    path: info.outputPath("broadcast-receipts-narrow.png"),
  });

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await openBroadcast();
  await expect(
    receipts.getByText("2 bytes accepted · 0 bytes unconfirmed"),
  ).toHaveCount(2);
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes),
  ).toHaveLength(2);
});

async function delayBroadcast(page: Page, all = false) {
  await page.evaluate((all) => {
    let release!: () => void;
    const waiting = new Promise<void>((done) => {
      release = done;
    });
    window.workbenchFixture.broadcastGate = {
      entered: 0,
      waiting,
      release,
      denied: false,
      all,
    };
  }, all);
}

test("stopping one permission check keeps keyboard focus on that port and leaves its peer running", async ({
  page,
}, info) => {
  const { first, second, editor, confirm, receipts } =
    await prepareBroadcast(page);
  await first.check();
  await second.check();
  await editor.fill("00 FF");
  await delayBroadcast(page, true);
  await confirm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.broadcastGate?.entered),
    )
    .toBe(2);
  const row = receipts
    .getByRole("listitem")
    .filter({ hasText: "Virtual serial" });
  const stop = row.getByRole("button", { name: "Stop this port" });
  await stop.focus();
  await stop.press("Enter");
  await expect(row.getByText("Not sent", { exact: true })).toBeVisible();
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  const peer = receipts.getByRole("button", { name: "Stop this port" });
  await expect(peer).toBeFocused();
  await expect(peer).toHaveAccessibleDescription(/Peer serial/);
  await page.evaluate(() => window.workbenchFixture.broadcastGate!.release());
  await expect(
    receipts.getByText("2 bytes accepted · 0 bytes unconfirmed"),
  ).toBeVisible();
  await expect(
    receipts.getByRole("listitem").filter({ hasText: "Peer serial" }),
  ).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((item) => item.actionId === "session.tx")
        .map((item) => item.target.sessionId),
    ),
  ).toEqual(["second-session"]);
  await page.screenshot({ path: info.outputPath("broadcast-stopped.png") });
});

test("loading a send draft is reversible and never sends or changes the selection", async ({
  page,
}, info) => {
  const { panel, first, second, editor, confirm } = await prepareBroadcast(
    page,
    "en",
    "ABC",
  );
  await first.check();
  await second.check();
  await editor.fill("DE AD");
  const load = panel.getByRole("button", { name: "Use bytes from send draft" });
  await repeatEnterAfterTab(page, editor, load);
  const previous = await editor.inputValue();
  expect(previous.trim()).toBe("DE AD");
  await load.press("Enter");
  await expect(editor).toHaveValue("41 42 43");
  const undo = panel.getByRole("button", { name: "Undo draft replacement" });
  await expect(undo).toBeFocused();
  await page.screenshot({ path: info.outputPath("broadcast-undo.png") });
  await undo.press("Enter");
  await expect(editor).toHaveValue(previous);
  await expect(editor).toBeFocused();
  await expect(confirm).toBeEnabled();
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("closing during both permission checks prevents submissions even while deciding about the draft", async ({
  page,
}) => {
  const { first, second, confirm, editor, receipts } =
    await prepareBroadcast(page);
  await first.check();
  await second.check();
  await editor.fill("00 FF");
  await delayBroadcast(page, true);
  await confirm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.broadcastGate?.entered),
    )
    .toBe(2);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Unfinished work" }),
  ).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.broadcastGate!.release());
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.broadcastGate?.entered),
    )
    .toBe(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(receipts.getByText("Not sent", { exact: true })).toHaveCount(2);
  await expect(editor).toHaveValue("00 FF");
  await expect(confirm).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "session.tx",
      ),
    ),
  ).toHaveLength(0);
});

for (const change of ["readOnly", "permission", "close"] as const) {
  test(
    "broadcast drops only the unsubmitted port after " + change,
    async ({ page }, info) => {
      const { panel, openBroadcast, first, second, editor, confirm, receipts } =
        await prepareBroadcast(page);
      await first.check();
      await second.check();
      await editor.fill("00 FF");
      await delayBroadcast(page);
      await confirm.click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.broadcastGate?.entered),
        )
        .toBe(1);
      const accepted = receipts.getByText(
        "2 bytes accepted · 0 bytes unconfirmed",
      );
      await expect(accepted).toHaveCount(1);
      if (change === "close") {
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
        await openBroadcast();
      } else if (change === "permission") {
        await page.evaluate(() => {
          window.workbenchFixture.broadcastGate!.denied = true;
        });
      } else {
        await page.setViewportSize({ width: 440, height: 660 });
        await publishSessionChange(page, 2, { readOnly: true });
        await expect(
          panel.getByRole("button", {
            name: "Send again to all selected ports",
          }),
        ).toBeDisabled();
        await expect(
          panel.getByRole("button", { name: "Remove unavailable selections" }),
        ).toBeVisible();
      }
      await expect(
        receipts.getByText("Not sent", { exact: true }),
      ).toBeVisible();
      if (change !== "close") {
        await expect(receipts).toBeFocused();
        await expect(accepted).toBeInViewport({ ratio: 0.95 });
        await expect(
          panel.getByRole("button", {
            name: "Send again to all selected ports",
          }),
        ).toBeVisible();
      }
      await page.screenshot({
        path: info.outputPath("broadcast-" + change + ".png"),
      });
      if (change === "readOnly") await publishSessionChange(page, 3);
      await page.evaluate(() => {
        const gate = window.workbenchFixture.broadcastGate!;
        gate.denied = false;
        gate.release();
      });
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.broadcastGate?.entered),
        )
        .toBe(0);
      await expect(receipts.getByText("Checking permission")).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          window.workbenchFixture.invocations
            .filter((x) => x.actionId === "session.tx")
            .map((x) => x.target.sessionId),
        ),
      ).toEqual(["second-session"]);
      await expect(accepted).toHaveCount(1);
      await expect(
        receipts.getByText("Not sent", { exact: true }),
      ).toBeVisible();
      if (change !== "close") await expect(editor).toHaveValue("00 FF");
    },
  );
}

test("broadcast identifies the unavailable selection and protects the complete draft in Chinese", async ({
  page,
}, info) => {
  const { panel, first, second, editor, confirm } = await prepareBroadcast(
    page,
    "zh",
  );
  await page.setViewportSize({ width: 480, height: 710 });
  await first.check();
  await second.check();
  await editor.fill("AC F");
  await expect(editor).toHaveAccessibleDescription(
    "请输入完整的十六进制字节对",
  );
  await expect(confirm).toBeDisabled();
  await editor.fill("AA ".repeat(257).trim());
  await expect(confirm).toBeEnabled();
  await expect(panel.getByText("前 64 字节", { exact: true })).toBeVisible();
  await editor.fill("AC F0");
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(
    panel.getByText("Virtual serial · 会话代次 1", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("连接参数待确认", { exact: true }),
  ).toBeInViewport();
  await expect(confirm).toBeDisabled();
  await expect(second).toBeChecked();
  await expect(confirm).toHaveAccessibleDescription(
    /已选 2 个端口，仅 1 个可写/,
  );
  await page.screenshot({ path: info.outputPath("broadcast-selected-zh.png") });
  await publishSessionChange(page, 3);
  await expect(first).toBeChecked();
  await expect(confirm).toBeEnabled();
  await expect(editor).toHaveValue("AC F0");
  await expect(confirm).toHaveAccessibleDescription(
    /每端口 2 字节 · 已选 2 个端口/,
  );
  await publishSessionChange(page, 4, { readOnly: true });
  const remove = panel.getByRole("button", { name: "移除不可用的选择" });
  await remove.press("Enter");
  await expect(second).toBeFocused();
  await expect(second).toBeChecked();
  await expect(confirm).toBeDisabled();
  await expect(confirm).toHaveAccessibleDescription(/请打开至少两个可写会话/);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
