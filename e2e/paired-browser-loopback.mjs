import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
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

const { rounds: total, intervalSeconds } = fixture.options;
assert.ok(Number.isInteger(total) && total >= 3 && total <= 100);
assert.ok(
  Number.isInteger(intervalSeconds) &&
    intervalSeconds >= 0 &&
    intervalSeconds <= 3600,
);
const waitSeconds = (total - 1) * intervalSeconds;
const waitTime = [
  Math.floor(waitSeconds / 3600),
  Math.floor(waitSeconds / 60) % 60,
  waitSeconds % 60,
]
  .map((part) => String(part).padStart(2, "0"))
  .join(":");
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
  await rounds.fill(String(total));
  await tool
    .getByRole("spinbutton", { name: "Round interval (s)" })
    .fill(String(intervalSeconds));
  if (waitSeconds)
    await expect(
      tool.getByText(`Total wait ${waitTime}, excluding test time.`),
    ).toBeVisible();
  await expect(
    tool.getByText(`Planned transfer of ${total * 256} B.`),
  ).toBeVisible();
  await tool.screenshot({ path: join(output, "preview.png") });
  assert.equal(calls.length, 0);
  await tool.getByRole("button", { name: "Run self-test" }).click();
  // Only allow one interval plus one round without progress, even for long runs.
  const progress = tool.getByText(/^Rounds completed /);
  for (let round = 1; round <= total; round++) {
    await expect
      .poll(
        async () => {
          const status = await progress.textContent({ timeout: 5000 });
          return Number(status?.match(/^Rounds completed (\d+) /)?.[1]);
        },
        { timeout: 25000 + intervalSeconds * 1000 },
      )
      .toBeGreaterThanOrEqual(round);
  }
  await expect(progress).toHaveText(`Rounds completed ${total} / ${total}`);
  await tool
    .getByText(
      `Completed rounds · ${total * 256} B sent · 0 / ${total * 1536} bit errors`,
    )
    .click();
  const history = tool.locator("details[open] li");
  await expect(history).toHaveCount(total);
  const elapsedSeconds = [];
  const runTags = (await history.allTextContents()).map((row, index) => {
    const match =
      /^Elapsed (\d+):(\d{2}):(\d{2}) · ([\da-f]{16}) · 0 \/ 1536 · /.exec(row);
    assert.ok(match, row);
    const elapsed =
      Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    assert.ok(elapsed >= index * intervalSeconds, row);
    elapsedSeconds.push(elapsed);
    return match[4];
  });
  assert.equal(new Set(runTags).size, total);
  const rss = tool.getByText(
    new RegExp("Host RSS · [1-9][0-9]*/" + total + " rounds sampled"),
  );
  await expect(rss).toBeVisible();
  await rss.scrollIntoViewIfNeeded();
  await tool.screenshot({ path: join(output, "summary.png") });
  const memory = await history.evaluateAll((rows) =>
    rows.map((row) => row.querySelector("span[title]")?.title ?? null),
  );
  assert.ok(memory.some((bytes) => bytes !== null));
  for (const bytes of memory) {
    if (bytes !== null) assert.ok(BigInt(bytes) > 0n);
  }
  await expect(
    tool.getByText(`Run ${runTags.at(-1)} · Seed 1 · 64 B per frame`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    tool.getByText(
      "Checked 4 of 4 frames against raw records. CRC-32 matched on 4. Observed 0 repeated echoes.",
      { exact: true },
    ),
  ).toBeVisible();
  const details = tool.locator("details").filter({
    has: page.getByText("Show frame details", { exact: true }),
  });
  await details.locator("summary").click();
  const rows = details.getByRole("listitem");
  await expect(rows).toHaveCount(4);
  const lastRoundFrames = [];
  for (let sequence = 1; sequence <= 4; sequence++) {
    const row = rows.nth(sequence - 1);
    await expect(row).toBeVisible();
    const text = await row.innerText();
    assert.ok(
      text.startsWith(`Frame ${sequence}, 64 B received, compared`),
      text,
    );
    const match =
      /RX sequence (\d+) · CRC-32 TX ([\dA-F]{8}) \/ RX ([\dA-F]{8})\s+(\S+)$/.exec(
        text,
      );
    assert.ok(match, text);
    const [, received, tx, rx, operationId] = match;
    assert.equal(Number(received), sequence);
    assert.equal(rx, tx);
    lastRoundFrames.push({ sequence, operationId, tx, rx });
  }
  assert.equal(new Set(lastRoundFrames.map((row) => row.operationId)).size, 4);
  const download = page.waitForEvent("download");
  await tool.getByRole("button", { name: "Export rounds (JSON)" }).click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "loopback-series.json");
  const content = await readFile(await file.path(), "utf8");
  const exported = JSON.parse(content);
  assert.equal(exported.complete, true);
  assert.equal(exported.plannedRounds, total);
  assert.equal(exported.completedRounds, total);
  assert.equal(exported.settings.intervalSeconds, intervalSeconds);
  const frames = total * 4;
  assert.deepEqual(exported.frameCounts, {
    planned: frames,
    confirmed: frames,
    compared: frames,
    uncompared: 0,
    unconfirmed: 0,
    unreported: 0,
  });
  const timings = exported.rounds.flatMap(({ frameLatencyNs }) => {
    assert.equal(frameLatencyNs.length, 4);
    for (const ns of frameLatencyNs)
      assert.ok(ns === null || (Number.isSafeInteger(ns) && ns >= 0));
    return frameLatencyNs;
  });
  const measured = timings.filter((ns) => ns !== null).sort((a, b) => a - b);
  const quantile = (percent) =>
    measured[Math.ceil((measured.length * percent) / 100) - 1];
  const peak = measured.at(-1);
  const firstPeak = timings.indexOf(peak);
  assert.deepEqual(exported.totals, {
    sentBytes: total * 256,
    comparedBits: total * 1536,
    bitErrors: 0,
    errorRounds: 0,
    firstErrorRound: null,
    firstErrorSequence: null,
    latency: measured.length
      ? {
          frames,
          samples: measured.length,
          p50Ns: quantile(50),
          p95Ns: quantile(95),
          p99Ns: quantile(99),
          peak: {
            round: Math.floor(firstPeak / 4) + 1,
            sequence: (firstPeak % 4) + 1,
            ns: peak,
          },
        }
      : null,
  });
  assert.deepEqual(
    exported.rounds.map((row) => row.runTag),
    runTags,
  );
  assert.equal(
    new Set(exported.rounds.map((row) => row.operationId)).size,
    total,
  );
  for (const [index, row] of exported.rounds.entries()) {
    assert.equal(Math.floor(row.elapsedMs / 1000), elapsedSeconds[index]);
    if (memory[index] !== null) assert.equal(row.rssBytes, memory[index]);
  }
  await writeFile(join(output, "loopback-series.json"), content, {
    flag: "wx",
  });
  assert.equal(calls.length, total);
  assert.equal(new Set(calls.map((call) => call.requestId)).size, total);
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
    JSON.stringify(
      {
        rounds: total,
        intervalSeconds,
        calls,
        runTags,
        lastRoundFrames,
        memory,
        elapsedSeconds,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
} finally {
  await browser.close();
}
