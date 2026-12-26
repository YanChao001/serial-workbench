import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect as playwrightExpect } from "@playwright/test";

const expect = playwrightExpect.configure({ timeout: 15_000 });

const [output] = process.argv.slice(2);
assert.ok(output, "Missing device files evidence directory");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const descriptor = await input[Symbol.asyncIterator]().next();
assert.ok(!descriptor.done, "Missing Host pairing");
const { url, pairingCode } = JSON.parse(descriptor.value);
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
const prefix = "swb.reference.device-files.micropython.";
const actions = [];
const requests = new Map();
const results = new Map();
const browser = await chromium.launch({ headless: true });
let stage = "pairing";
try {
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1240, height: 790 },
    reducedMotion: "reduce",
  });
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { requestId, body } = JSON.parse(payload);
      const request = body.request;
      const call = request?.params;
      if (
        request?.method === "action.invoke" &&
        call?.actionId.startsWith(prefix)
      ) {
        const action = {
          action: call.actionId.slice(prefix.length),
          target: call.target,
          params: call.params,
        };
        actions.push(action);
        requests.set(requestId, action);
      }
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const { requestId, body } = JSON.parse(payload);
      const action = requests.get(requestId);
      if (action) {
        if (body.reply?.ok)
          action.operationId = body.reply.result.operation?.operationId;
        else if (body.reply?.error) action.error = body.reply.error.code;
        requests.delete(requestId);
      }
      if (body.reply?.ok !== true) return;
      const result = body.reply.result;
      if (
        result?.kind === "file_read" &&
        result.value.fileRef.kind === "plugin_result"
      ) {
        results.set(result.value.fileRef.id, result.value.fingerprint);
      }
    });
  });

  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/u);
  await pairing.fill(pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/u }).click();
  await expect(pairing).toHaveCount(0, { timeout: 20_000 });

  stage = "open live stream";
  await page
    .getByRole("combobox", { name: /^(Choose device|选择设备)$/u })
    .click();
  await page.getByRole("option", { name: "virtual:echo", exact: true }).click();
  const tab = page.getByRole("tab", { name: "virtual:echo", exact: true });
  const open = page.getByRole("button", {
    name: /^(Open|打开) virtual:echo$/u,
  });
  await open.or(tab).first().waitFor();
  if (await open.isVisible()) await open.click();
  await expect(tab).toBeVisible({ timeout: 15_000 });
  await page
    .getByRole("button", { name: /^(Workspace menu|工作区菜单)$/u })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: /^(File transfer|文件传输)$/u })
    .click();
  const dialog = page.getByRole("dialog", {
    name: /^(File transfer|文件传输)$/u,
  });
  await dialog.getByRole("tab", { name: /^(Device files|设备文件)$/u }).click();
  const tool = dialog.getByRole("tabpanel", {
    name: /^(Device files|设备文件)$/u,
  });
  const path = tool.getByRole("textbox", { name: /^(Device path|设备路径)$/u });
  const idle = tool.getByRole("checkbox", {
    name: /blank MicroPython|空白的 MicroPython/u,
  });
  const list = tool.getByRole("button", { name: /^(List directory|列目录)$/u });
  const file = (name) => tool.getByRole("button", { name, exact: true });
  const clickIdle = async () => {
    await expect(idle).toBeEnabled({ timeout: 15_000 });
    if (!(await idle.isChecked())) await idle.check();
  };
  const submit = async (button, action) => {
    await expect(button).toBeEnabled();
    console.log(JSON.stringify({ stage: "submitting", action }));
    await button.click();
  };

  stage = "list and read";
  await path.fill("/flash");
  await clickIdle();
  assert.equal(actions.length, 0);
  console.log(JSON.stringify({ stage: "ready" }));
  await submit(list, "list");
  await expect(file("wave.bin")).toBeVisible();
  await file("wave.bin").click();
  await tool
    .getByRole("textbox", { name: /^(Bytes to read|读取字节数)$/u })
    .fill("4");
  await submit(
    tool.getByRole("button", { name: /^(Read file|读取文件)$/u }),
    "read",
  );
  await expect(tool.getByText("00 04 FF 0A", { exact: true })).toBeVisible();

  stage = "create with actual browser-selected bytes";
  await tool.getByRole("radio", { name: /^(Create|新建)$/u }).click();
  await path.fill("/flash/new.bin");
  const chooser = page.waitForEvent("filechooser");
  await tool
    .getByRole("button", { name: /^(Select source file|选择源文件)$/u })
    .click();
  await (
    await chooser
  ).setFiles({
    name: "selected.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.of(0xab, 0, 0xfe, 7),
  });
  await expect(
    tool.getByRole("textbox", { name: /^(Local source file|本地源文件)$/u }),
  ).toHaveValue("selected.bin");
  await expect(tool.getByText("4 B", { exact: true })).toBeVisible();
  await clickIdle();
  assert.equal(actions.length, 2);
  await submit(
    tool.getByRole("button", { name: /^(Create device file|新建设备文件)$/u }),
    "create",
  );
  await expect(
    tool.getByText(/Created and verified 4 B|已创建并读回核对 4 B/u),
  ).toBeVisible();

  stage = "delete the selected directory entry";
  await tool.getByRole("radio", { name: /^(Directory|目录)$/u }).click();
  await path.fill("/flash");
  await clickIdle();
  await submit(list, "list");
  const deleteEntry = tool.getByRole("button", {
    name: /^(Delete|删除) new\.bin$/u,
  });
  await deleteEntry.click();
  const confirm = page.getByRole("dialog", {
    name: /^(Delete device file|删除设备文件)$/u,
  });
  const confirmPath = confirm.getByRole("textbox", {
    name: /^(Re-enter the device path|重新输入设备路径)$/u,
  });
  await expect(confirmPath).toBeFocused();
  await confirmPath.fill("/flash/new.bin");
  const remove = confirm.getByRole("button", {
    name: /^(Delete file|删除文件)$/u,
  });
  await expect(remove).toBeDisabled();
  await confirm.getByRole("checkbox").check();
  assert.equal(actions.length, 4);
  await confirm.screenshot({
    path: join(output, "paired-deletion-confirmation.png"),
  });
  await submit(remove, "delete");
  await expect(
    tool.getByText(
      /Deleted \/flash\/new\.bin and verified|已删除 \/flash\/new\.bin/u,
    ),
  ).toBeVisible();

  stage = "verify the current listing and receipts";
  await clickIdle();
  await submit(list, "list");
  await expect(file("wave.bin")).toBeVisible();
  await expect(file("new.bin")).toHaveCount(0);
  assert.deepEqual(
    actions.map(({ action }) => action),
    ["list", "read", "create", "list", "delete", "list"],
  );
  assert.equal(actions[2].params.bytesBase64, "qwD+Bw==");
  assert.equal(actions[4].params.confirmedPath, "/flash/new.bin");
  assert.equal(actions[4].params.soleWriterConfirmed, true);
  for (const action of actions) {
    assert.ok(
      action.operationId,
      "Missing operation ID on the actual connection",
    );
    assert.match(results.get(action.operationId) ?? "", /^[0-9a-f]{64}$/u);
    action.fingerprint = results.get(action.operationId);
  }
  await dialog.screenshot({ path: join(output, "paired-device-files.png") });
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify({ actions }, null, 2),
  );
  console.log(JSON.stringify({ stage: "completed", actions }));
} catch (error) {
  console.error(`Device files acceptance failed while attempting ${stage}`);
  await writeFile(
    join(output, "browser-failure.json"),
    JSON.stringify({ stage, actions }, null, 2),
  );
  throw error;
} finally {
  input.close();
  await browser.close();
}
