import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";

const [output] = process.argv.slice(2);
assert.ok(output, "Missing loopback evidence directory");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const line = await input[Symbol.asyncIterator]().next();
assert.ok(!line.done, "Missing Host pairing");
const fixture = JSON.parse(line.value);
input.close();
assert.match(fixture.url, /^http:\/\/127\.0\.0\.1:\d+$/);

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    locale: "en-US",
    reducedMotion: "reduce",
  });
  const calls = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const request = JSON.parse(payload).body?.request;
      const call = request?.params;
      if (
        request?.method === "action.invoke" &&
        call?.actionId === "swb.builtin.automation.loopback"
      ) {
        calls.push({
          requestId: call.requestId,
          target: call.target,
          executionMode: call.executionMode,
          params: call.params,
        });
      }
    });
  });
  assert.ok((await page.goto(fixture.url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  await pairing.fill(fixture.pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option", { name: "virtual:echo", exact: true }).click();
  const open = page.getByRole("button", {
    name: "Open virtual:echo",
    exact: true,
  });
  const connected = page.getByRole("button", {
    name: "Close session",
    exact: true,
  });
  await expect(open.or(connected)).toBeVisible();
  if (await open.isVisible()) await open.click();
  await expect(connected).toBeVisible();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Loopback self-test", exact: true })
    .click();
  const tool = page.getByRole("dialog", {
    name: "Loopback self-test",
    exact: true,
  });
  const rounds = tool.getByRole("spinbutton", { name: "Test rounds" });
  await expect(rounds).toHaveValue("1");
  await rounds.fill("3");
  await tool.getByRole("spinbutton", { name: "Round interval (s)" }).fill("1");
  await expect(
    tool.getByText("Total wait 00:00:02, excluding test time."),
  ).toBeVisible();
  await expect(tool.getByText("The test will send 768 B.")).toBeVisible();
  assert.equal(calls.length, 0);
  await tool.getByRole("button", { name: "Run self-test" }).click();
  await expect(tool).toContainText("Rounds completed 3 / 3", {
    timeout: 25000,
  });
  await tool
    .getByText("Completed rounds · 768 B sent · 0 / 4608 bit errors")
    .click();
  const history = tool.locator("details[open] li");
  await expect(history).toHaveCount(3);
  const elapsedSeconds = [];
  const runTags = (await history.allTextContents()).map((row, index) => {
    const match =
      /^Elapsed (\d+):(\d{2}):(\d{2}) · ([\da-f]{16}) · 0 \/ 1536 · /.exec(row);
    assert.ok(match, row);
    const elapsed =
      Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    assert.ok(elapsed >= index, row);
    elapsedSeconds.push(elapsed);
    return match[4];
  });
  assert.equal(new Set(runTags).size, 3);
  await expect(
    tool.getByText(/Host RSS · [1-3]\/3 rounds sampled/),
  ).toBeVisible();
  const memory = await history.evaluateAll((rows) =>
    rows.map((row) => row.querySelector("span[title]")?.title ?? null),
  );
  assert.ok(memory.some((bytes) => bytes !== null));
  for (const bytes of memory) {
    if (bytes !== null) assert.ok(BigInt(bytes) > 0n);
  }
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, 3);
  let cursor = 0n;
  let revision = 0n;
  for (const call of calls) {
    assert.deepEqual(call.target, fixture.target);
    assert.equal(call.executionMode, "independent");
    const { startEventSeq, sessionRevision, ...settings } = call.params;
    assert.ok(BigInt(sessionRevision) > revision);
    revision = BigInt(sessionRevision);
    assert.ok(BigInt(startEventSeq) > cursor);
    cursor = BigInt(startEventSeq);
    assert.deepEqual(settings, {
      seed: 1,
      count: 4,
      frameBytes: 64,
      timeoutMs: 500,
      source: "virtual_echo",
      wired: false,
      configurationRevision: calls[0].params.configurationRevision,
    });
  }
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify({ calls, runTags, memory, elapsedSeconds }, null, 2) + "\n",
    { flag: "wx" },
  );
} finally {
  await browser.close();
}
