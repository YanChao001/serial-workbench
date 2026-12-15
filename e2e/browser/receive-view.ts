/// <reference lib="dom" />
import {
  expect,
  type CDPSession,
  type Browser,
  type Page,
} from "@playwright/test";
import { createHash } from "node:crypto";

export const largeBurstSize = 16 * 1024;
export const burstCount = 3;
export const receiveIntervalMs = 20;
export const payloadSelector =
  '.workbench-stream-row[data-direction="rx"]:last-child .workbench-payload';
export const chunkBytes = 256;

export function binaryBytes() {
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

// 对照组只替换非打印字节，保留批次边界、行宽控制和定位前缀。
export function receiveBytes(printable: boolean) {
  const bytes = binaryBytes();
  if (printable) {
    for (const [index, byte] of bytes.entries()) {
      if (byte !== 9 && byte !== 10 && byte !== 13 && (byte < 32 || byte > 126))
        bytes[index] = 46;
    }
  }
  return bytes;
}

export async function expectReceiveFollowing(page: Page) {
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

export async function startRenderingMeasurement(cdp: CDPSession) {
  const { metrics: before } = await cdp.send("Performance.getMetrics");
  return async () => {
    const { metrics: after } = await cdp.send("Performance.getMetrics");
    const delta = (name: string) => {
      const start = before.find((entry) => entry.name === name)?.value;
      const end = after.find((entry) => entry.name === name)?.value;
      if (start === undefined || end === undefined)
        throw new Error(`Chromium did not return ${name}`);
      return end - start;
    };
    return {
      layoutCount: delta("LayoutCount"),
      layoutMs: 1000 * delta("LayoutDuration"),
      styleMs: 1000 * delta("RecalcStyleDuration"),
      scriptMs: 1000 * delta("ScriptDuration"),
      taskMs: 1000 * delta("TaskDuration"),
    };
  };
}

export async function expectRawBytes(page: Page, bytes: Buffer) {
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
  const payload = terminal.getByRole("log").locator("[data-hex-source]");
  await expect
    .poll(async () => {
      const hex = (await payload.allTextContents()).join("").replace(/\s/g, "");
      // Buffer.from 遇到非 HEX 或半字节会静默截断，不能把正确前缀当作完整显示。
      if (hex.length !== bytes.length * 2) return `HEX length: ${hex.length}`;
      if (/[^0-9a-f]/i.test(hex)) return "Invalid HEX";
      return createHash("sha256").update(Buffer.from(hex, "hex")).digest("hex");
    })
    .toBe(expectedSha256);
  return expectedSha256;
}

type FrameProgress = { deliveries: number; codeUnits: number };

// 先保存每帧的长度，收取结束后沿实际交付边界流式解码，避免热路径复制全文。
export function receiveBacklog(
  bytes: Uint8Array,
  samples: {
    framesMs: number[];
    frameProgress: FrameProgress[];
    deliveries: { elapsedMs: number; throughBytes: number }[];
    controls: { action: string; deliveredMs: number }[];
    fullPayloadMs?: number;
    fullPayloadNextFrameMs?: number;
  },
) {
  const { framesMs, frameProgress, deliveries, controls } = samples;
  const freeze = controls.find((c) => c.action === "Freeze")?.deliveredMs;
  const resume = controls.find((c) => c.action === "Resume")?.deliveredMs;
  if (
    freeze === undefined ||
    resume === undefined ||
    !(freeze >= 0 && resume >= freeze) ||
    !frameProgress.length ||
    frameProgress.length + 1 !== framesMs.length ||
    framesMs.at(-2) !== samples.fullPayloadMs ||
    framesMs.at(-1) !== samples.fullPayloadNextFrameMs
  )
    throw new Error("Incomplete receive frame timeline");
  const peaks: Record<"live" | "frozen" | "resumed", number | null> = {
    live: null,
    frozen: null,
    resumed: null,
  };
  const decoder = new TextDecoder();
  let offset = 0;
  let arrived = 0;
  let count = 0;
  let shown = 0;
  for (const [i, frame] of frameProgress.entries()) {
    const time = framesMs[i]!;
    if (
      !Number.isFinite(time) ||
      time < (framesMs[i - 1] ?? 0) ||
      !Number.isInteger(frame.deliveries) ||
      frame.deliveries < count ||
      frame.deliveries > deliveries.length ||
      (deliveries[frame.deliveries]?.elapsedMs ?? Infinity) < time
    )
      throw new Error("Inconsistent receive delivery count at frame " + i);
    while (count < frame.deliveries) {
      const { throughBytes, elapsedMs } = deliveries[count]!;
      if (
        !Number.isInteger(throughBytes) ||
        throughBytes <= offset ||
        throughBytes > bytes.length ||
        !(
          elapsedMs >= (deliveries[count - 1]?.elapsedMs ?? 0) &&
          elapsedMs <= time
        )
      )
        throw new Error("Invalid receive delivery " + count);
      arrived += decoder.decode(bytes.subarray(offset, throughBytes), {
        stream: true,
      }).length;
      offset = throughBytes;
      count++;
    }
    if (
      !Number.isInteger(frame.codeUnits) ||
      frame.codeUnits < shown ||
      frame.codeUnits > arrived
    )
      throw new Error("Invalid receive text length at frame " + i);
    shown = frame.codeUnits;
    if (!count) continue;
    const phase = time < freeze ? "live" : time < resume ? "frozen" : "resumed";
    peaks[phase] = Math.max(peaks[phase] ?? 0, arrived - shown);
  }
  if (
    count !== deliveries.length ||
    offset !== bytes.length ||
    shown !== arrived
  )
    throw new Error("Receive backlog did not drain");
  return peaks;
}

type ReceiveOptions = {
  items?: unknown[];
  ready?: () => void;
  workers?: number;
  tailInput?: boolean;
  traceTextChanges?: boolean;
  printable?: boolean;
  report?: (data: Record<string, unknown>) => Promise<void>;
};

export async function checkSlowReceive(
  page: Page,
  browser: Browser,
  options: ReceiveOptions,
) {
  const { items } = options;
  const bytes = receiveBytes(options.printable === true);
  const expected = new TextDecoder().decode(bytes, { stream: true });
  const totalChunks = bytes.length / chunkBytes;
  const draft = page.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  const freeze = page.getByRole("button", { name: "Freeze", exact: true });
  const resume = page.getByRole("button", { name: "Resume", exact: true });
  // 冻结和恢复共用同一按钮。在降速前定位，避免供数期间反复遍历整页的可访问性树。
  const [toggle, editor] = await Promise.all([
    freeze.elementHandle(),
    draft.elementHandle(),
  ]);
  await editor.focus();
  // 投递期间避免额外读取布局。后续按实际事件目标确认点击仍落在草稿框。
  const tailBox = options.tailInput ? await draft.boundingBox() : undefined;
  if (tailBox === null) throw new Error("Missing receive test draft");

  const cpuThrottle = 4;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
  await cdp.send("Performance.enable");
  const finishRendering = await startRenderingMeasurement(cdp);
  // 按来源时钟安排投递，不等正文渲染或操作完成。记录实际到达时间，浏览器定时器也会受降速影响。
  const probe = await page.evaluateHandle(
    ({
      items,
      totalChunks,
      chunkBytes,
      interval,
      payloadSelector,
      expected,
      firstText,
      traceTextChanges,
    }) => {
      const started = performance.now();
      const deliveries: {
        elapsedMs: number;
        subscribers?: number;
        throughBytes: number;
      }[] = [];
      let throughBytes = 0;
      let discontinuity = false;
      function receive(event: Event) {
        const { byteStart, byteEnd } = (
          event as CustomEvent<{ byteStart: number; byteEnd: number }>
        ).detail;
        if (byteStart !== throughBytes || byteEnd <= byteStart)
          discontinuity = true;
        throughBytes = byteEnd;
        deliveries.push({
          elapsedMs: performance.now() - started,
          throughBytes,
        });
      }
      const count = () => throughBytes / chunkBytes;
      const controls: {
        action: string;
        chunks: number;
        eventMs: number;
        deliveredMs: number;
        nextFrameMs?: number;
      }[] = [];
      const tailControls: typeof controls = [];
      const freezeFocus: {
        checkMs: number;
        startMs: number;
        endMs: number;
        focused: boolean;
      }[] = [];
      let resumeFocus:
        { startMs: number; endMs: number; focused: boolean } | undefined;
      let measuringTail = false;
      const record = (event: Event) => {
        // 先记捕获回调入口，查找目标和识别操作的时间属于送达之后。
        const deliveredMs = performance.now() - started;
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const draft = event.target.matches(".workbench-draft");
        const action = draft
          ? event.type
          : event.target.closest("button")?.getAttribute("aria-label");
        if (measuringTail) {
          if (!draft || (action !== "keydown" && action !== "pointerdown"))
            return;
        } else if (
          action !== "input" &&
          action !== "Freeze" &&
          action !== "Resume"
        )
          return;
        const sample: (typeof controls)[number] = {
          action,
          chunks: count(),
          eventMs: event.timeStamp - started,
          deliveredMs,
        };
        (measuringTail ? tailControls : controls).push(sample);
        requestAnimationFrame(() => {
          sample.nextFrameMs = performance.now() - started;
        });
      };
      document.addEventListener("input", record, true);
      document.addEventListener("click", record, true);
      let timer: number | undefined;
      if (items) {
        timer = window.setInterval(() => {
          const item = items[deliveries.length]!;
          const subscribers = window.workbenchFixture.emitRaw([item]);
          throughBytes += chunkBytes;
          deliveries.push({
            throughBytes,
            elapsedMs: performance.now() - started,
            subscribers,
          });
          if (deliveries.length === items.length) clearInterval(timer);
        }, interval);
      } else {
        window.addEventListener("swb-test-receive", receive);
      }
      // 同一帧里，观察回调可能早于正文追加。分别记录首批入 DOM 和帧回调看到它的时刻。
      const log = document.querySelector('[role="log"][data-following]');
      if (!log) throw new Error("Missing receive log");
      let firstTextMs: number | undefined;
      let onFirstText: (() => void) | undefined;
      let firstTextFrameMs: number | undefined;
      // 仅单目标诊断记录正文变动通知的时点，不在热路径读回全文或测量布局。
      const textChangesMs: number[] = [];
      const firstBatch = new MutationObserver((records) => {
        if (
          traceTextChanges &&
          records.some(({ target }) => {
            const parent =
              target instanceof Element ? target : target.parentElement;
            return parent?.matches(payloadSelector);
          })
        )
          textChangesMs.push(performance.now() - started);
        if (firstTextMs !== undefined) return;
        if (
          !log
            .querySelector(payloadSelector)
            ?.textContent?.startsWith(firstText)
        )
          return;
        firstTextMs = performance.now() - started;
        onFirstText?.();
        onFirstText = undefined;
        if (!traceTextChanges) firstBatch.disconnect();
        else if (!textChangesMs.length) textChangesMs.push(firstTextMs);
      });
      firstBatch.observe(log, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      const framesMs: number[] = [];
      const frameProgress: FrameProgress[] = [];
      const textProgress: { elapsedMs: number; codeUnits: number }[] = [];
      let fullPayloadMs: number | undefined;
      let fullPayloadNextFrameMs: number | undefined;
      const observe = () => {
        const now = performance.now() - started;
        framesMs.push(now);
        if (fullPayloadMs !== undefined) {
          fullPayloadNextFrameMs = now;
          return;
        }
        if (firstTextMs !== undefined && firstTextFrameMs === undefined)
          firstTextFrameMs = now;
        const payload = document.querySelector(payloadSelector);
        let codeUnits = 0;
        for (let node = payload?.firstChild; node; node = node.nextSibling) {
          if (node instanceof Text) codeUnits += node.length;
        }
        frameProgress.push({ deliveries: deliveries.length, codeUnits });
        if (count() === totalChunks) {
          const text = payload?.textContent;
          if (text != null && textProgress.at(-1)?.codeUnits !== text.length)
            textProgress.push({ elapsedMs: now, codeUnits: text.length });
          if (text === expected) fullPayloadMs = now;
        }
        frame = requestAnimationFrame(observe);
      };
      let frame = requestAnimationFrame(observe);
      return {
        count,
        focusFreeze(
          toggle: HTMLElement | SVGElement,
          editor: HTMLElement | SVGElement,
          prefix: string,
        ): boolean {
          // waitForFunction 必须同步返回布尔值。首批正文先到时，继续等草稿前缀。
          const focus = () => {
            const checkMs = performance.now() - started;
            if (
              !(editor instanceof HTMLTextAreaElement) ||
              editor.value !== prefix ||
              !document
                .querySelector(payloadSelector)
                ?.textContent?.includes("SWBtrace")
            )
              return false;
            if (
              document.activeElement === toggle &&
              freezeFocus.at(-1)?.focused
            )
              return true;
            const startMs = performance.now() - started;
            toggle.focus();
            const endMs = performance.now() - started;
            const focused = document.activeElement === toggle;
            freezeFocus.push({ checkMs, startMs, endMs, focused });
            return focused;
          };
          if (firstTextMs !== undefined) return focus();
          // 正文后到时直接在首次变动通知里切焦，避免下一轮排版阻塞。
          onFirstText = focus;
          return false;
        },
        focusResume(
          button: HTMLElement | SVGElement,
          editor: HTMLElement | SVGElement,
        ) {
          // 恢复时就切回草稿框。沿用当前页面时钟，不额外轮询或等待一帧。
          button.addEventListener("click", () => editor.focus(), {
            once: true,
          });
          const startMs = performance.now() - started;
          button.focus();
          resumeFocus = {
            startMs,
            endMs: performance.now() - started,
            focused: document.activeElement === button,
          };
        },
        beginTail() {
          if (count() < totalChunks * 0.75) return false;
          measuringTail = true;
          document.addEventListener("keydown", record, true);
          document.addEventListener("pointerdown", record, true);
          return true;
        },
        complete: () =>
          fullPayloadNextFrameMs !== undefined &&
          tailControls.every((sample) => sample.nextFrameMs !== undefined),
        stop() {
          clearInterval(timer);
          firstBatch.disconnect();
          onFirstText = undefined;
          window.removeEventListener("swb-test-receive", receive);
          cancelAnimationFrame(frame);
          document.removeEventListener("input", record, true);
          document.removeEventListener("click", record, true);
          document.removeEventListener("keydown", record, true);
          document.removeEventListener("pointerdown", record, true);
          return {
            pageStartMs: started,
            deliveries,
            discontinuity,
            controls,
            freezeFocus,
            resumeFocus,
            tailControls,
            framesMs,
            frameProgress,
            textProgress,
            ...(traceTextChanges && { textChangesMs }),
            firstTextMs,
            firstTextFrameMs,
            fullPayloadMs,
            fullPayloadNextFrameMs,
          };
        },
      };
    },
    {
      items,
      totalChunks,
      chunkBytes,
      traceTextChanges: options.traceTextChanges,
      interval: receiveIntervalMs,
      payloadSelector,
      expected,
      firstText: new TextDecoder().decode(bytes.subarray(0, chunkBytes), {
        stream: true,
      }),
    },
  );
  const prefix = items ? "sta" : "s";
  const during = items ? "" : "tat";
  const suffix = items ? "tus" : "us";
  let rawSha256: string | undefined;
  let rendering: Awaited<ReturnType<typeof finishRendering>> | undefined;
  const stop = () => probe.evaluate((probe) => probe.stop());
  let samples: Awaited<ReturnType<typeof stop>>;
  let report: Record<string, unknown>;
  try {
    options.ready?.();
    // 首批到达即可在已聚焦的发送栏输入，不能等接收区排版完才开始测响应。
    await page.waitForFunction((probe) => probe.count() > 0, probe, {
      polling: receiveIntervalMs,
      timeout: 10000,
    });
    await Promise.all([
      page.keyboard.type(prefix),
      page.waitForFunction(
        ({ probe, toggle, editor, prefix }) =>
          probe.focusFreeze(toggle, editor, prefix),
        { probe, toggle, editor, prefix },
        { timeout: 5000, polling: receiveIntervalMs },
      ),
    ]);
    await page.keyboard.press("Space");
    // 在页面同一时点取冻结正文和已送达批数，避免跨进程读取期间收到下一批。
    const [snapshot] = await Promise.all([
      probe.evaluate(
        (probe, { selector, editor }) => {
          const text = document.querySelector(selector)?.textContent;
          const chunks = probe.count();
          editor.focus();
          return { text, chunks };
        },
        { selector: payloadSelector, editor },
      ),
      expect(resume).toHaveAttribute("aria-pressed", "true"),
      expect(draft).toHaveValue(prefix),
    ]);
    expect(snapshot.text).toContain("SWBtrace");
    await Promise.all([
      page.keyboard.type(during),
      expect(page.locator(".workbench-pending-count")).toBeVisible(),
    ]);
    // 同一轮确认冻结期间仍有新批次、草稿输入已生效且接收正文未变，再切焦一次。
    await page.waitForFunction(
      ({ probe, toggle, editor, selector, snapshot, value }) => {
        if (
          probe.count() <= snapshot.chunks ||
          !(editor instanceof HTMLTextAreaElement) ||
          editor.value !== value
        )
          return false;
        if (document.querySelector(selector)?.textContent !== snapshot.text)
          throw new Error("Receive text changed while frozen");
        probe.focusResume(toggle, editor);
        return true;
      },
      {
        probe,
        toggle,
        editor,
        selector: payloadSelector,
        snapshot,
        value: prefix + during,
      },
      { polling: receiveIntervalMs, timeout: 10000 },
    );
    await page.keyboard.press("Space");
    await page.keyboard.type(suffix);
    if (tailBox) {
      // 核对投递进度和开启事件采样在同一轮完成，避免额外往返错过末段输入。
      await expect
        .poll(() => probe.evaluate((probe) => probe.beginTail()), {
          timeout: 15000,
          intervals: [50],
        })
        .toBe(true);
      await page.keyboard.type("x");
      await page.mouse.click(
        tailBox.x + tailBox.width / 2,
        tailBox.y + tailBox.height / 2,
      );
    }
    await expect(freeze).toHaveAttribute("aria-pressed", "false");
    await expect
      .poll(() => probe.evaluate((probe) => probe.complete()), {
        timeout: 25000,
      })
      .toBe(true);
    await expectReceiveFollowing(page);
    await expect(draft).toHaveValue(
      prefix + during + suffix + (options.tailInput ? "x" : ""),
    );
    rendering = await finishRendering();
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    rawSha256 = await expectRawBytes(page, bytes);
  } finally {
    samples = await stop();
    await probe.dispose();
    await toggle.dispose();
    await editor.dispose();
    await cdp.detach();
    // 与长草稿诊断同口径。100 ms 仅作参考，性能验收另跑 T06。
    const referenceMs = 100;
    const first = samples.deliveries[0]?.elapsedMs;
    const last = samples.deliveries.at(-1)?.elapsedMs;
    report = {
      scope:
        (items ? "Synthetic Chromium RX." : "Paired Chromium RX.") +
        " Input timings separate event queueing from delivery to the next animation callback.",
      payloadKind: options.printable ? "printable" : "binary",
      expectedCodeUnits: expected.length,
      deliverySpanMs:
        first !== undefined && last !== undefined ? last - first : undefined,
      firstBatchToTextMs:
        first !== undefined && samples.fullPayloadMs !== undefined
          ? samples.fullPayloadMs - first
          : undefined,
      lastBatchToTextMs:
        last !== undefined && samples.fullPayloadMs !== undefined
          ? samples.fullPayloadMs - last
          : undefined,
      lastBatchToNextFrameMs:
        last !== undefined && samples.fullPayloadNextFrameMs !== undefined
          ? samples.fullPayloadNextFrameMs - last
          : undefined,
      platform: process.platform,
      browser: browser.version(),
      viewport: page.viewportSize(),
      workers: options.workers ?? 1,
      cpuThrottle,
      bytes: bytes.length,
      chunkBytes,
      receiveIntervalMs,
      rendering,
      atFreeze: samples.controls.find((item) => item.action === "Freeze")
        ?.chunks,
      atResume: samples.controls.find((item) => item.action === "Resume")
        ?.chunks,
      rawSha256,
      referenceMs,
      inputAtOrAboveReference: samples.controls.filter(
        ({ action, deliveredMs, nextFrameMs }) =>
          action === "input" &&
          nextFrameMs !== undefined &&
          nextFrameMs - deliveredMs >= referenceMs,
      ).length,
      // 保留原有送达后计数，同时核对用户事件在队列中的等待。
      inputFromEventAtOrAboveReference: samples.controls.filter(
        ({ action, eventMs, nextFrameMs }) =>
          action === "input" &&
          nextFrameMs !== undefined &&
          nextFrameMs - eventMs >= referenceMs,
      ).length,
      ...samples,
    };
    try {
      if (rawSha256)
        report.peakBacklogCodeUnits = receiveBacklog(bytes, samples);
    } finally {
      await options.report?.(report);
    }
  }
  expect(samples.discontinuity).toBe(false);
  expect(samples.firstTextMs).toBeDefined();
  expect(samples.firstTextFrameMs).toBeGreaterThanOrEqual(samples.firstTextMs!);
  const focus = samples.freezeFocus.at(-1);
  if (!focus?.focused) throw new Error("Missing freeze focus timing");
  expect(focus.checkMs).toBeLessThanOrEqual(focus.startMs);
  expect(focus.startMs).toBeLessThanOrEqual(focus.endMs);
  expect(focus.endMs).toBeLessThanOrEqual(
    samples.controls[prefix.length]!.deliveredMs,
  );
  const resumeFocus = samples.resumeFocus;
  if (!resumeFocus?.focused) throw new Error("Missing resume focus timing");
  expect(resumeFocus.startMs).toBeLessThanOrEqual(resumeFocus.endMs);
  expect(resumeFocus.endMs).toBeLessThanOrEqual(
    samples.controls[prefix.length + 1 + during.length]!.deliveredMs,
  );
  if (items)
    expect(
      samples.deliveries.every(({ subscribers }) => subscribers === 1),
    ).toBe(true);
  expect(samples.controls.map(({ action }) => action)).toEqual([
    ...Array<string>(prefix.length).fill("input"),
    "Freeze",
    ...Array<string>(during.length).fill("input"),
    "Resume",
    ...Array<string>(suffix.length).fill("input"),
  ]);
  for (const { action, chunks, nextFrameMs } of samples.controls) {
    expect(chunks, action).toBeGreaterThan(0);
    expect(chunks, action).toBeLessThan(totalChunks);
    expect(nextFrameMs, action).toBeDefined();
  }
  if (options.tailInput) {
    expect(samples.tailControls.map(({ action }) => action)).toEqual([
      "keydown",
      "pointerdown",
    ]);
    for (const sample of samples.tailControls) {
      expect(sample.chunks).toBeGreaterThanOrEqual(totalChunks * 0.75);
      expect(sample.nextFrameMs).toBeDefined();
      expect(sample.eventMs, sample.action).toBeLessThan(
        samples.fullPayloadMs!,
      );
    }
  }
  return report;
}
