/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

const largeBurstSize = 16 * 1024;
const burstCount = 3;
const payloadSelector =
  '.workbench-stream-row[data-direction="rx"]:last-child .workbench-payload';

function multilingualBytes(burstSize: number) {
  const bytes = Buffer.alloc(burstCount * burstSize, 32);
  const line = Buffer.from(
    "SWB 温度 23.5 °C | café e\u0301 | ضغط 10 | עברית | 🧪\n",
  );
  for (
    let offset = 0;
    offset + line.length <= burstSize - 1;
    offset += line.length
  )
    line.copy(bytes, offset);
  // 分块边界落在一个三字节字符内，正文追加仍须沿用同一个解码状态。
  const boundary = Buffer.from("界\n");
  boundary.copy(bytes, burstSize - 1);
  for (
    let offset = burstSize - 1 + boundary.length;
    offset + line.length <= bytes.length;
    offset += line.length
  )
    line.copy(bytes, offset);
  return bytes;
}

function binaryBytes() {
  const bytes = Buffer.alloc(burstCount * largeBurstSize);
  bytes.write("SWBtrace");
  // 与四通道 Host 负载使用相同的固定帧值和字节序。
  for (let sample = 1; sample < bytes.length / 8; sample++) {
    const offset = 8 * sample;
    bytes.writeUInt16BE(sample, offset);
    bytes.writeUInt16BE(0xffff - sample, offset + 2);
    bytes.writeUInt16BE((7 * sample) & 0xffff, offset + 4);
    bytes.writeUInt16BE((31 * sample) & 0xffff, offset + 6);
  }
  return bytes;
}

const source = workbenchStreamItems().find(
  (item) => item.kind === "source" && item.event.kind === "rx",
);
if (source?.kind !== "source" || source.event.kind !== "rx")
  throw new Error("Expected a receive fixture event");
const receiveEvent = source.event;

function receiveBurstItem(bytes: Buffer, offset: number) {
  const sequence = 11 + offset / bytes.length;
  return {
    kind: "source",
    event: {
      ...receiveEvent,
      eventSeq: String(sequence),
      time: {
        ...receiveEvent.time,
        sourceMonoNs: String(sequence * 20_000_000),
      },
      payload: {
        bytesBase64: bytes.toString("base64"),
        byteStart: String(offset),
        byteEnd: String(offset + bytes.length),
      },
    },
  };
}

async function displayBurst(
  page: Page,
  bytes: Buffer,
  offset: number,
  expected: string,
) {
  const item = receiveBurstItem(bytes, offset);
  return page.evaluate(
    async ({ item, expected, payloadSelector }) => {
      const payload = () =>
        document.querySelector(payloadSelector)?.textContent;
      const nextFrame = () => new Promise<number>(requestAnimationFrame);
      let previous = await nextFrame();
      const started = previous;
      const frameIntervals = [];
      const initial = payload() ?? "";
      let firstPayloadObservedMs: number | undefined;
      let firstPayloadNextFrameMs: number | undefined;
      if (window.workbenchFixture.emitRaw([item]) !== 1)
        throw new Error("Expected one live Raw subscriber");
      while (true) {
        const now = await nextFrame();
        frameIntervals.push(now - previous);
        if (firstPayloadObservedMs !== undefined)
          firstPayloadNextFrameMs ??= now - started;
        const shown = payload() ?? "";
        if (shown.length > initial.length) {
          firstPayloadObservedMs ??= now - started;
          if (!expected.startsWith(shown))
            throw new Error("The visible receive payload is not a prefix");
        }
        if (shown === expected) {
          // 再采一帧，把正文提交后的布局和绘制包含在测量内。
          const after = await nextFrame();
          frameIntervals.push(after - now);
          return {
            frameIntervals,
            firstPayloadObservedMs,
            firstPayloadNextFrameMs: firstPayloadNextFrameMs ?? after - started,
            payloadObservedMs: now - started,
            fullPayloadNextFrameMs: after - started,
          };
        }
        if (now - started > 10_000)
          throw new Error(
            "The full receive payload did not reach the viewport",
          );
        previous = now;
      }
    },
    { item, expected, payloadSelector },
  );
}

async function openReceiveFixture(page: Page) {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sharedSettings: {
      terminal: {
        receiveMode: "text",
        sendMode: "text",
        receiveEncoding: "utf-8",
        sendEncoding: "utf-8",
        lineEnding: { kind: "none" },
        typography: defaults.terminalTypography,
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page.evaluate(() => document.fonts.ready);
}

function selectReceivePayload(page: Page) {
  return page.locator(payloadSelector).evaluate((element) => {
    const selection = window.getSelection();
    if (!selection) throw new Error("Expected selectable receive text");
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
}

async function expectReceiveFollowing(page: Page) {
  const log = page.getByRole("log");
  await expect(log).toHaveAttribute("data-following", "true");
  await expect
    .poll(() =>
      log.evaluate(
        (element) =>
          element.scrollHeight - element.scrollTop - element.clientHeight,
      ),
    )
    .toBeLessThanOrEqual(1);
}

for (const [name, bytes] of [
  ["short multilingual UTF-8", multilingualBytes(1024)],
  ["large multilingual UTF-8", multilingualBytes(largeBurstSize)],
  ["fixed-frame binary in Text mode", binaryBytes()],
] as const) {
  test(`receive layout for ${name} preserves the full payload and selection`, async ({
    browser,
    page,
  }, info) => {
    const burstSize = bytes.length / burstCount;
    await openReceiveFixture(page);

    const firstBytes = bytes.subarray(0, burstSize);
    const secondBytes = bytes.subarray(burstSize, 2 * burstSize);
    const thirdBytes = bytes.subarray(2 * burstSize);
    const decoder = new TextDecoder();
    const firstText = decoder.decode(firstBytes, { stream: true });
    const secondText =
      firstText + decoder.decode(secondBytes, { stream: true });
    const allText = secondText + decoder.decode(thirdBytes, { stream: true });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const measure = async (input: Buffer, offset: number, expected: string) => {
      await page.evaluate(
        () => new Promise((resolve) => setTimeout(resolve, 120)),
      );
      const { metrics: before } = await cdp.send("Performance.getMetrics");
      const result = await displayBurst(page, input, offset, expected);
      const { metrics: after } = await cdp.send("Performance.getMetrics");
      const delta = (name: string) => {
        const start = before.find((entry) => entry.name === name)?.value;
        const end = after.find((entry) => entry.name === name)?.value;
        if (start === undefined || end === undefined)
          throw new Error(`Chromium did not return ${name}`);
        return end - start;
      };
      return {
        ...result,
        layoutCount: delta("LayoutCount"),
        layoutMs: 1000 * delta("LayoutDuration"),
        styleMs: 1000 * delta("RecalcStyleDuration"),
      };
    };

    const first = await measure(firstBytes, 0, firstText);
    await page.locator(payloadSelector).evaluate((element) => {
      const node = document
        .createTreeWalker(element, NodeFilter.SHOW_TEXT)
        .nextNode();
      const selection = window.getSelection();
      if (!(node instanceof Text) || !selection)
        throw new Error("Expected selectable receive text");
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 3);
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const append = await measure(secondBytes, burstSize, secondText);
    const continueAppend = await measure(thirdBytes, 2 * burstSize, allText);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      allText.slice(0, 3),
    );
    expect(await selectReceivePayload(page)).toBe(allText);
    await expectReceiveFollowing(page);
    await cdp.detach();
    const geometry = await page.locator(payloadSelector).evaluate((element) => {
      const log = element.closest('[role="log"]')!;
      return {
        rowHeight: element
          .closest(".workbench-stream-row")!
          .getBoundingClientRect().height,
        scrollHeight: log.scrollHeight,
        scrollTop: log.scrollTop,
      };
    });

    const report = {
      name,
      platform: process.platform,
      browser: browser.version(),
      viewport: page.viewportSize(),
      burstSize,
      first,
      append,
      continueAppend,
      geometry,
    };
    await writeFile(
      info.outputPath("receive-layout-cost.json"),
      JSON.stringify(report, null, 2),
    );
    await info.attach("receive layout cost", {
      body: JSON.stringify(report),
      contentType: "application/json",
    });
  });
}

test("receiving three fixed-frame bursts preserves typing, pointer input, and raw bytes", async ({
  browser,
  page,
}, info) => {
  await openReceiveFixture(page);
  const draft = page.locator(".workbench-draft");
  const bounds = await draft.boundingBox();
  if (!bounds) throw new Error("Expected the visible send draft");
  await draft.focus();

  const bytes = binaryBytes();
  const items = Array.from({ length: burstCount }, (_, index) => {
    const offset = index * largeBurstSize;
    return receiveBurstItem(
      bytes.subarray(offset, offset + largeBurstSize),
      offset,
    );
  });
  const expected = new TextDecoder().decode(bytes, { stream: true });
  const started = page.waitForEvent("console", {
    predicate: (message) => message.text() === "receive-payload-in-dom",
  });
  const roundTrip = async (dispatch: () => Promise<void>) => {
    await started;
    const sent = performance.now();
    await dispatch();
    return performance.now() - sent;
  };

  const display = page.evaluate(
    async ({ items, expected, payloadSelector }) => {
      const draft = document.querySelector(".workbench-draft");
      if (!draft) throw new Error("Expected the visible send draft");
      const nextFrame = () => new Promise<number>(requestAnimationFrame);
      const started = await nextFrame();
      const frameIntervals: number[] = [];
      const trackInput = (kind: "keydown" | "pointerdown") =>
        new Promise<{
          eventMs: number;
          deliveredMs: number;
          nextFrameMs: number;
        }>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error("Missing " + kind)),
            10000,
          );
          draft.addEventListener(
            kind,
            (event) => {
              clearTimeout(timeout);
              if (!event.isTrusted) {
                reject(new Error("Expected trusted " + kind));
                return;
              }
              const deliveredMs = performance.now() - started;
              const eventMs = event.timeStamp - started;
              void nextFrame().then(() => {
                resolve({
                  eventMs,
                  deliveredMs,
                  nextFrameMs: performance.now() - started,
                });
              });
            },
            { once: true },
          );
        });
      const inputs = Promise.all([
        trackInput("keydown"),
        trackInput("pointerdown"),
      ]);
      if (window.workbenchFixture.emitRaw(items) !== 1)
        throw new Error("Expected one live Raw subscriber");
      let previous = started;
      let firstPayloadMs: number | undefined;
      let priorLength = 0;
      while (true) {
        const now = await nextFrame();
        frameIntervals.push(now - previous);
        previous = now;
        const shown =
          document.querySelector(payloadSelector)?.textContent ?? "";
        if (!expected.startsWith(shown) || shown.length < priorLength)
          throw new Error("Receive content changed while catching up");
        if (shown.length > 0 && firstPayloadMs === undefined) {
          firstPayloadMs = now - started;
          // Queue both trusted inputs before the paint following DOM insertion.
          console.info("receive-payload-in-dom");
        }
        priorLength = shown.length;
        if (shown === expected) {
          const after = await nextFrame();
          frameIntervals.push(after - now);
          const [key, pointer] = await inputs;
          return {
            firstPayloadMs,
            fullPayloadMs: now - started,
            fullPayloadNextFrameMs: after - started,
            frameIntervals,
            key,
            pointer,
          };
        }
        if (now - started > 10000)
          throw new Error("Incomplete receive content");
      }
    },
    { items, expected, payloadSelector },
  );
  const [displayed, keyboardRoundTripMs, pointerRoundTripMs] =
    await Promise.all([
      display,
      roundTrip(() => page.keyboard.press("q")),
      roundTrip(() => page.mouse.click(bounds.x + 6, bounds.y + 6)),
    ]);
  expect(displayed.firstPayloadMs).toBeDefined();
  expect(displayed.key.eventMs).toBeGreaterThanOrEqual(
    displayed.firstPayloadMs!,
  );
  expect(displayed.pointer.eventMs).toBeGreaterThanOrEqual(
    displayed.firstPayloadMs!,
  );
  await expect(draft).toHaveValue("q");
  await expectReceiveFollowing(page);
  expect(await selectReceivePayload(page)).toBe(expected);

  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
  const renderedBytes = async () =>
    Buffer.from(
      (
        await terminal
          .getByRole("log")
          .locator("[data-hex-source]")
          .allTextContents()
      )
        .join("")
        .replace(/\s/g, ""),
      "hex",
    );
  await expect
    .poll(async () => (await renderedBytes()).length)
    .toBe(bytes.length);
  const rawSha256 = createHash("sha256")
    .update(await renderedBytes())
    .digest("hex");
  expect(rawSha256).toBe(expectedSha256);
  const report = {
    platform: process.platform,
    browser: browser.version(),
    viewport: page.viewportSize(),
    bytes: bytes.length,
    rawSha256,
    keyboardRoundTripMs,
    pointerRoundTripMs,
    ...displayed,
  };
  await writeFile(
    info.outputPath("receive-burst-input.json"),
    JSON.stringify(report, null, 2),
  );
  await info.attach("receive burst input", {
    body: JSON.stringify(report),
    contentType: "application/json",
  });
});
