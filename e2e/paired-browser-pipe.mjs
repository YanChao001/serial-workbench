import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { chromium, expect as playwrightExpect } from "@playwright/test";

const expect = playwrightExpect.configure({ timeout: 15000 });
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const line = await input[Symbol.asyncIterator]().next();
input.close();
assert.ok(!line.done, "Missing Host fixture");
const { url, pairingCode, deviceId } = JSON.parse(line.value);
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
assert.ok(pairingCode && deviceId);
const windows = process.platform === "win32";
const directory = windows ? null : await mkdtemp("/tmp/swb-pipe-");
const endpoint = windows ? "swb-test-" + randomUUID() : directory + "/peer";
const request = "PIPE-PING";
const reply = "PIPE-PONG";
let peer;
let eof = false;
let received = "";
let peerError;
const server = createServer((socket) => {
  if (peer) {
    peerError = "unexpected second connection";
    socket.destroy();
    return;
  }
  peer = socket;
  socket.on("error", (error) => {
    peerError = error.code ?? "socket error";
  });
  socket.on("end", () => {
    eof = true;
  });
  socket.on("data", (chunk) => {
    received += chunk.toString("latin1");
    if (received === request) socket.write(reply);
  });
});
let browser;
let stage = "listen";
try {
  server.listen(windows ? "\\\\.\\pipe\\" + endpoint : endpoint);
  await once(server, "listening");
  stage = "pair";
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1240, height: 790 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(15000);
  const opens = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const request = JSON.parse(payload).body?.request;
      if (
        request?.method === "action.invoke" &&
        request.params.actionId === "device.open"
      ) {
        const call = request.params;
        opens.push({
          id: call.target.id,
          endpoint: call.params.transportParams?.endpoint,
        });
      }
    }),
  );
  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/u);
  await pairing.fill(pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/u }).click();
  await expect(pairing).toHaveCount(0);
  stage = "choose reference.pipe.transport";
  await page
    .getByRole("combobox", { name: /^(Choose device|选择设备)$/u })
    .click();
  await page
    .getByRole("option")
    .filter({ has: page.locator('[title="reference.pipe.transport"]') })
    .click();
  stage = "open local pipe";
  await page
    .getByRole("button", { name: /^(Open Local pipe|打开 本机管道)$/u })
    .click();
  const dialog = page.getByRole("dialog", { name: /^(Local pipe|本机管道)$/u });
  await dialog
    .getByRole("textbox", {
      name: /^(Pipe name or socket path|管道名或套接字路径)$/u,
    })
    .fill(endpoint);
  await dialog.getByRole("button", { name: /^(Open|打开)$/u }).click();
  await expect(dialog).toBeHidden();
  const close = page.getByRole("button", {
    name: /^(Close session|关闭会话)$/u,
  });
  await expect(close).toBeEnabled();
  assert.deepEqual(opens, [{ id: deviceId, endpoint }]);
  stage = "send";
  await page
    .getByRole("textbox", { name: /发送草稿|Send draft/u })
    .fill(request);
  await page.getByRole("button", { name: /^(发送|Send)$/u }).click();
  await expect.poll(() => received).toBe(request);
  stage = "display peer reply";
  await expect(
    page
      .locator('.workbench-stream-row[data-direction="rx"]')
      .filter({ hasText: reply }),
  ).toHaveCount(1);
  stage = "close session";
  await close.click();
  await expect.poll(() => eof).toBe(true);
  await expect(close).toBeHidden();
  assert.equal(received, request);
  assert.equal(peerError, undefined);
  process.stdout.write(
    JSON.stringify({ opened: true, received: true, closed: true, deviceId }) +
      "\n",
  );
} catch (error) {
  const reason =
    stage === "pair"
      ? "Unable to pair"
      : String(error).replaceAll(pairingCode, "[redacted]");
  console.error(stage, reason);
  process.exitCode = 1;
} finally {
  peer?.destroy();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  if (directory) await rmdir(directory);
  await browser?.close();
}
