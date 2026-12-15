/// <reference lib="dom" />
import {
  expect,
  test,
  type Page,
  type Browser,
  type TestInfo,
} from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import {
  binaryBytes,
  burstCount,
  chunkBytes,
  largeBurstSize,
  receiveIntervalMs,
  payloadSelector,
  expectReceiveFollowing,
  startRenderingMeasurement,
  expectRawBytes,
  checkSlowReceive,
} from "./receive-view";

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

const source = workbenchStreamItems().find(
  (item) => item.kind === "source" && item.event.kind === "rx",
);
if (source?.kind !== "source" || source.event.kind !== "rx")
  throw new Error("Expected a receive fixture event");
const receiveEvent = source.event;

function receiveBurstItem(
  bytes: Buffer,
  offset: number,
  index = offset / bytes.length,
) {
  const sequence = 11 + index;
  return {
    kind: "source",
    event: {
      ...receiveEvent,
      eventSeq: String(sequence),
      time: {
        ...receiveEvent.time,
        sourceMonoNs: String(sequence * receiveIntervalMs * 1_000_000),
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

async function openReceiveFixture(page: Page, width = 1240) {
  await page.setViewportSize({ width, height: 760 });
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

test("freezing at the first displayed slice keeps a complete snapshot until resume", async ({
  page,
}) => {
  await openReceiveFixture(page);
  const bytes = Buffer.from("A\x01B0123456789ab\n".repeat(1024));
  const freeze = page.getByRole("button", { name: "Freeze", exact: true });
  const log = page.getByRole("log");
  const payload = page.locator(payloadSelector);
  // 在首段写入后、下一次追加任务前冻结，避免测试进程往返错过这一帧。
  const prefix = await freeze.evaluate(
    (button, { item, payloadSelector }) =>
      new Promise<string>((resolve) => {
        if (!(button instanceof HTMLButtonElement))
          throw new Error("Expected the freeze button");
        const observer = new MutationObserver(() => {
          const text = document.querySelector(payloadSelector)?.textContent;
          if (!text) return;
          observer.disconnect();
          button.click();
          resolve(text);
        });
        observer.observe(document.body, {
          childList: true,
          characterData: true,
          subtree: true,
        });
        window.workbenchFixture.emitRaw([item]);
      }),
    { item: receiveBurstItem(bytes, 0), payloadSelector },
  );
  expect(prefix.length).toBeLessThan(bytes.length);
  expect(bytes.toString().startsWith(prefix)).toBe(true);
  await expect(log).toHaveAttribute("data-following", "false");
  expect(await payload.textContent()).toBe(bytes.toString());

  const top = await log.evaluate((element) => {
    element.scrollTop = element.clientHeight;
    return element.scrollTop;
  });
  expect(top).toBeGreaterThan(0);
  const next = Buffer.alloc(bytes.length, 66);
  await page.evaluate(
    (item) => window.workbenchFixture.emitRaw([item]),
    receiveBurstItem(next, bytes.length),
  );
  await expect(page.locator(".workbench-pending-count")).toBeVisible();
  expect(await log.evaluate((element) => element.scrollTop)).toBe(top);
  expect(await payload.textContent()).toBe(bytes.toString());
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  const all = Buffer.concat([bytes, next]);
  await expect.poll(() => payload.textContent()).toBe(all.toString());
  await expectReceiveFollowing(page);
  await expectRawBytes(page, all);
});

test("staged binary after a readable header follows the last line and keeps the selection", async ({
  page,
}) => {
  await openReceiveFixture(page);
  const header = Buffer.from("Ready\n".repeat(2048));
  const burst = Buffer.from("A\x01B!\r\n".repeat(2048));
  await displayBurst(page, header, 0, header.toString());
  await expectReceiveFollowing(page);
  await page.locator(payloadSelector).evaluate((element) => {
    const start = element.firstChild!;
    document.getSelection()!.setBaseAndExtent(start, 5, start, 0);
  });
  const all = Buffer.concat([header, burst]);
  await displayBurst(page, burst, header.length, all.toString());
  await expectReceiveFollowing(page);
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(
    "Ready",
  );
  await expectRawBytes(page, all);
});

test("selecting the entire receive payload excludes future batches", async ({
  page,
}) => {
  await openReceiveFixture(page);
  await displayBurst(page, Buffer.from("Hello"), 0, "Hello");
  await page.locator(payloadSelector).evaluate((element) => {
    const selection = document.getSelection();
    if (!selection) throw new Error("Expected selectable receive text");
    selection.setBaseAndExtent(element, element.childNodes.length, element, 0);
  });
  const selection = () =>
    page.evaluate(() => document.getSelection()?.toString());
  expect(await selection()).toBe("Hello");
  await displayBurst(page, Buffer.from("World"), 5, "HelloWorld");
  await displayBurst(page, Buffer.from("again"), 10, "HelloWorldagain");
  expect(await selection()).toBe("Hello");
  expect(await selectReceivePayload(page)).toBe("HelloWorldagain");
});

for (const [name, bytes] of [
  ["short multilingual UTF-8", multilingualBytes(1024)],
  ["large multilingual UTF-8", multilingualBytes(largeBurstSize)],
  ["fixed-frame binary in Text mode", binaryBytes()],
] as const) {
  test(`receive layout for ${name} preserves the full payload and selection`, async ({
    browser,
    page,
  }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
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
      const finish = await startRenderingMeasurement(cdp);
      const result = await displayBurst(page, input, offset, expected);
      const metrics = await finish();
      await expectReceiveFollowing(page);
      expect(errors).toEqual([]);
      return { ...result, ...metrics };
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

test("incremental receive wraps like the same text opened in one piece", async ({
  page,
}) => {
  await openReceiveFixture(page);
  const bytes = binaryBytes();
  const decoder = new TextDecoder();
  const step = 4096;
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += step) {
    const part = bytes.subarray(offset, offset + step);
    text += decoder.decode(part, { stream: true });
    await displayBurst(page, part, offset, text);
  }
  await expectCompleteLayout(page, text);
});

for (const lineEnd of ["\n", ""]) {
  test(`binary tail with ${lineEnd ? "sparse line breaks" : "no line breaks"} yields between appends`, async ({
    page,
  }) => {
    await openReceiveFixture(page);
    const first = "A\x01B!".repeat(512) + lineEnd;
    const text = first + "C\x02D!".repeat(8192);
    const bytes = Buffer.from(text);
    // 同一帧可能执行多个续段，按正文实际增长记录，排除其他 DOM 通知。
    const lengths = await page.evaluate(
      ({ item, payloadSelector, length }) =>
        new Promise<number[]>((resolve) => {
          const sizes: number[] = [];
          const observer = new MutationObserver(() => {
            const payload = document.querySelector(payloadSelector);
            const size = payload?.textContent?.length;
            if (!size || size <= (sizes.at(-1) ?? 0)) return;
            sizes.push(size);
            if (size >= length) {
              observer.disconnect();
              resolve(sizes);
            }
          });
          observer.observe(document.body, {
            childList: true,
            characterData: true,
            subtree: true,
          });
          window.workbenchFixture.emitRaw([item]);
        }),
      {
        item: receiveBurstItem(bytes, 0),
        payloadSelector,
        length: text.length,
      },
    );
    expect(lengths[0]).toBe(first.length);
    expect(lengths[1]).toBe(first.length + 4096);
    for (const [index, end] of lengths.entries()) {
      if (index > 0)
        expect(end - lengths[index - 1]!).toBeLessThanOrEqual(12288);
    }
    await expectCompleteLayout(page, text);
    await expectRawBytes(page, bytes);
  });
}

async function expectCompleteLayout(page: Page, text: string) {
  await expectReceiveFollowing(page);
  const heights = await page.locator(payloadSelector).evaluate((payload) => {
    const cell = payload.parentElement!;
    const live = cell.offsetHeight;
    const copy = cell.cloneNode(true) as HTMLElement;
    copy.style.visibility = "hidden";
    copy.querySelector(".workbench-payload")!.textContent = payload.textContent;
    cell.after(copy);
    const fresh = copy.offsetHeight;
    copy.remove();
    return { live, fresh };
  });
  expect(heights.live).toBe(heights.fresh);
  expect(await selectReceivePayload(page)).toBe(text);
}

test("copying a cross-node RX selection after append preserves CRLF and combining marks", async ({
  page,
}) => {
  await openReceiveFixture(page);
  const selected = "温度 e\u0301 🧪\r\n".repeat(512) + "尾";
  const text = "[" + selected + "]";
  const bytes = Buffer.from(text);
  await displayBurst(page, bytes, 0, text);
  const log = page.getByRole("log");
  await log.focus();
  await page.locator(payloadSelector).evaluate((element) => {
    const start = element.firstChild;
    const end = element.lastChild;
    if (!(start instanceof Text) || !(end instanceof Text) || start === end)
      throw new Error("Expected a selection spanning multiple text nodes");
    document.getSelection()!.setBaseAndExtent(start, 1, end, end.length - 1);
  });
  await displayBurst(page, bytes, bytes.length, text + text);
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(
    selected,
  );
  await expectCopyAsText(page, selected);
});

test("backward selection survives staged RX and the closing CRLF", async ({
  page,
}) => {
  await openReceiveFixture(page, 760);
  const selected = "tail-123";
  const first = "A\x01B!".repeat(510) + selected;
  const text = first + "C\x02D!".repeat(4096) + "\r\n";
  const bytes = Buffer.from(text);
  await page.getByRole("log").focus();
  const result = await page.evaluate(
    ({ item, payloadSelector, first, text, selected }) =>
      new Promise<boolean>((resolve, reject) => {
        let tail: Text | undefined;
        const selection = document.getSelection()!;
        const observer = new MutationObserver(() => {
          const payload = document.querySelector(payloadSelector);
          if (!payload?.textContent) return;
          if (!tail) {
            if (
              payload.textContent !== first ||
              !(payload.lastChild instanceof Text)
            ) {
              observer.disconnect();
              reject(new Error("Expected the unfinished first RX slice"));
              return;
            }
            tail = payload.lastChild;
            selection.setBaseAndExtent(
              tail,
              tail.length,
              tail,
              tail.length - selected.length,
            );
          }
          if (payload.textContent.length >= text.length) {
            observer.disconnect();
            resolve(
              payload.textContent === text &&
                selection.anchorNode === tail &&
                selection.focusNode === tail &&
                selection.anchorOffset === first.length &&
                selection.focusOffset === first.length - selected.length &&
                selection.toString() === selected,
            );
          }
        });
        observer.observe(document.body, {
          childList: true,
          characterData: true,
          subtree: true,
        });
        window.workbenchFixture.emitRaw([item]);
      }),
    {
      item: receiveBurstItem(bytes, 0),
      payloadSelector,
      first,
      text,
      selected,
    },
  );
  expect(result).toBe(true);
  await expectReceiveFollowing(page);
  await expectCopyAsText(page, selected);
  await expectRawBytes(page, bytes);
});

async function expectCopyAsText(page: Page, selected: string) {
  await page.getByRole("log").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Text", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toBe(selected);
}

// 跟踪会改变输入事件创建时间，导致浏览器内测得的排队时间偏短。
const receiveTimingTest = test.extend({ trace: "off", screenshot: "off" });

for (const width of [1240, 760]) {
  receiveTimingTest(
    `receiving three fixed-frame bursts preserves typing, pointer input, and raw bytes at ${width}px`,
    async ({ browser, page }, info) => {
      await openReceiveFixture(page, width);
      const bytes = binaryBytes();
      const items = Array.from({ length: burstCount }, (_, index) => {
        const offset = index * largeBurstSize;
        return receiveBurstItem(
          bytes.subarray(offset, offset + largeBurstSize),
          offset,
        );
      });
      await measureBurstInput(page, browser, info, bytes, items);
    },
  );
  // 取自 Intel Mac 和 Windows 受控录制，按字节截取并核对流式解码后的前缀及续段。
  for (const [offset, end, prefixUnits, units] of [
    [38828, 44472, 37959, 5024],
    [28160, 32000, 27731, 3623],
    [18944, 19712, 18735, 768],
    [43008, 45568, 41741, 2257],
    [45824, 49152, 44182, 2978],
  ] as const)
    receiveTimingTest(
      `dense binary continuation of ${units} preserves input and the rendered prefix at ${width}px`,
      async ({ browser, page }, info) => {
        await openReceiveFixture(page, width);
        const bytes = binaryBytes().subarray(0, end);
        const prefix = bytes.subarray(0, offset);
        const decoder = new TextDecoder();
        const text = decoder.decode(prefix, { stream: true });
        expect(text.length).toBe(prefixUnits);
        expect(
          decoder.decode(bytes.subarray(offset), { stream: true }).length,
        ).toBe(units);
        await displayBurst(page, prefix, 0, text);
        await expectReceiveFollowing(page);
        await measureBurstInput(
          page,
          browser,
          info,
          bytes,
          [receiveBurstItem(bytes.subarray(offset), offset, 1)],
          text.length,
        );
      },
    );
}

async function measureBurstInput(
  page: Page,
  browser: Browser,
  info: TestInfo,
  bytes: Buffer,
  items: ReturnType<typeof receiveBurstItem>[],
  initialUnits = 0,
) {
  const draft = page.locator(".workbench-draft");
  const bounds = await draft.boundingBox();
  if (!bounds) throw new Error("Expected the visible send draft");
  await draft.focus();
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

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const finish = await startRenderingMeasurement(cdp);
  const display = page.evaluate(
    async ({ items, expected, payloadSelector, initialUnits }) => {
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
      // 短续段可能在下一帧采样之前就排版完。DOM 一变就通知测试端派发输入。
      let inputTriggerMs: number | undefined;
      if (initialUnits) {
        const payload = document.querySelector(payloadSelector);
        if (!payload) throw new Error("Missing receive prefix");
        const observer = new MutationObserver(() => {
          observer.disconnect();
          inputTriggerMs = performance.now() - started;
          console.info("receive-payload-in-dom");
        });
        observer.observe(payload, {
          subtree: true,
          characterData: true,
          childList: true,
        });
      }
      if (window.workbenchFixture.emitRaw(items) !== 1)
        throw new Error("Expected one live Raw subscriber");
      let previous = started;
      let firstPayloadMs: number | undefined;
      const growth: { frameMs: number; codeUnits: number }[] = [];
      let priorLength = initialUnits;
      while (true) {
        const now = await nextFrame();
        frameIntervals.push(now - previous);
        previous = now;
        const shown =
          document.querySelector(payloadSelector)?.textContent ?? "";
        if (!expected.startsWith(shown) || shown.length < priorLength)
          throw new Error("Receive content changed while catching up");
        if (shown.length > initialUnits && firstPayloadMs === undefined) {
          firstPayloadMs = now - started;
          if (!initialUnits) {
            inputTriggerMs = firstPayloadMs;
            console.info("receive-payload-in-dom");
          }
        }
        if (shown.length > priorLength)
          growth.push({ frameMs: now - started, codeUnits: shown.length });
        priorLength = shown.length;
        if (shown === expected) {
          const after = await nextFrame();
          frameIntervals.push(after - now);
          const [key, pointer] = await inputs;
          return {
            firstPayloadMs,
            inputTriggerMs,
            growth,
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
    { items, expected, payloadSelector, initialUnits },
  );
  const [displayed, keyboardRoundTripMs, pointerRoundTripMs] =
    await Promise.all([
      display,
      roundTrip(() => page.keyboard.press("q")),
      roundTrip(() => page.mouse.click(bounds.x + 6, bounds.y + 6)),
    ]);
  const rendering = await finish();
  await cdp.detach();
  expect(displayed.firstPayloadMs).toBeDefined();
  expect(displayed.inputTriggerMs).toBeDefined();
  expect(displayed.key.eventMs).toBeGreaterThanOrEqual(
    displayed.inputTriggerMs!,
  );
  expect(displayed.pointer.eventMs).toBeGreaterThanOrEqual(
    displayed.inputTriggerMs!,
  );
  await expect(draft).toHaveValue("q");
  await expectReceiveFollowing(page);
  if (initialUnits) {
    await page.getByRole("log").focus();
    await page.locator(payloadSelector).evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const clipboardData = new DataTransfer();
      const copy = new ClipboardEvent("copy", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      });
      element.dispatchEvent(copy);
      const copied = copy.defaultPrevented
        ? clipboardData.getData("text/plain")
        : selection.toString();
      if (copied !== element.textContent)
        throw new Error("Copy lost the final newline");
    });
    await expectCopyAsText(page, expected);
  } else expect(await selectReceivePayload(page)).toBe(expected);

  const payload = await page.locator(payloadSelector).evaluate((element) => {
    const { width, height } = element.getBoundingClientRect();
    return {
      payloadWidth: width,
      payloadHeight: height,
      nodeCount: element.childNodes.length,
      tailUnits: element.lastChild?.textContent?.length,
    };
  });
  if (initialUnits && !expected.includes("\n", initialUnits))
    await expectCompleteLayout(page, expected);
  const rawSha256 = await expectRawBytes(page, bytes);
  const report = {
    platform: process.platform,
    browser: browser.version(),
    viewport: page.viewportSize(),
    bytes: bytes.length,
    rawSha256,
    ...payload,
    initialUnits,
    rendering,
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
}

receiveTimingTest(
  "slow receive view keeps editing, freeze and resume live during continuous delivery",
  async ({ browser, page }, info) => {
    receiveTimingTest.setTimeout(60_000);
    await openReceiveFixture(page);
    const bytes = binaryBytes();
    const items = Array.from({ length: bytes.length / chunkBytes }, (_, i) =>
      receiveBurstItem(
        bytes.subarray(i * chunkBytes, (i + 1) * chunkBytes),
        i * chunkBytes,
      ),
    );
    await checkSlowReceive(page, browser, {
      items,
      workers: info.config.workers,
      tailInput: true,
      report: async (report) => {
        const path = info.outputPath("receive-slow-view.json");
        await writeFile(path, JSON.stringify(report, null, 2));
        await info.attach("receive slow view", {
          path,
          contentType: "application/json",
        });
      },
    });
  },
);
