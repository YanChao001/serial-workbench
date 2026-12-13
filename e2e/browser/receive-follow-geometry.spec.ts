/// <reference lib="dom" />
import { defaults } from "./json-fixtures";
import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

const samples = [
  {
    scale: 1,
    fontSize: 18,
    lineHeight: 165,
    motion: "reduced",
    systemMotion: "no-preference",
  },
  {
    scale: 1.25,
    fontSize: 18,
    lineHeight: 165,
    motion: "reduced",
    systemMotion: "no-preference",
  },
  {
    scale: 1.5,
    fontSize: 18,
    lineHeight: 165,
    motion: "full",
    systemMotion: "no-preference",
  },
  {
    scale: 2,
    fontSize: 14,
    lineHeight: 150,
    motion: "full",
    systemMotion: "reduce",
  },
] as const;

for (const sample of samples.flatMap((options) => [
  { ...options, staged: false },
  { ...options, staged: true },
])) {
  const content = sample.staged ? "staged" : "numeric";
  test.describe(`receive alignment ${sample.scale}x ${sample.motion}/${sample.systemMotion} ${content}`, () => {
    test.use({
      deviceScaleFactor: sample.scale,
      reducedMotion: sample.systemMotion,
    });
    test("continuous receive keeps the message divider and timestamp on stable pixels", async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1400, height: 925 });
      await seedWorkbenchFixture(page, {
        language: "zh",
        theme: "dark",
        sidebarCollapsed: true,
        motion: sample.motion,
        sharedSettings: {
          terminal: {
            receiveMode: "text",
            sendMode: "text",
            receiveEncoding: "utf-8",
            sendEncoding: "utf-8",
            lineEnding: { kind: "none" },
            typography: {
              ...defaults.terminalTypography,
              fontSize: sample.fontSize,
              lineHeightPercent: sample.lineHeight,
            },
          },
        },
      });
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "打开 Virtual serial", exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      await page.evaluate(() => document.fonts.ready);
      await expect
        .poll(() =>
          page
            .getByRole("log")
            .evaluate((log) => log.scrollHeight <= log.clientHeight),
        )
        .toBe(true);
      const source = workbenchStreamItems().find(
        (item) => item.kind === "source" && item.event.kind === "rx",
      );
      if (source?.kind !== "source") throw new Error("Missing source");
      const frames = await page.evaluate(
        async ({ event, staged }) => {
          const pattern = staged ? "A\x01B0123456789ab\n" : "0123456789";
          const log = document.querySelector<HTMLElement>("[role='log']")!;
          const frames: {
            divider: number;
            timestamp: number;
            remaining: number;
            top: number;
            height: number;
            rowHeight: number;
            bodyHeight: number;
            bodyBottom: number;
            padding: string;
            following: string | undefined;
            computedPadding: string;
            transition: string;
            bytesShown: number;
          }[] = [];
          let bytes = 0;
          let sequence = 10;
          const append = (length: number) => {
            window.workbenchFixture.emitRaw([
              {
                kind: "source",
                event: {
                  ...event,
                  kind: "rx",
                  eventSeq: String(++sequence),
                  time: {
                    ...event.time,
                    sourceMonoNs: String(sequence * 20_000_000),
                    receivedWallTime: new Date(
                      Date.parse(
                        event.time.receivedWallTime ?? "2026-11-13T00:00:00Z",
                      ) +
                        sequence * 20,
                    ).toISOString(),
                  },
                  payload: {
                    bytesBase64: btoa(
                      pattern
                        .repeat(Math.ceil(length / pattern.length))
                        .slice(0, length),
                    ),
                    byteStart: String(bytes),
                    byteEnd: String(bytes + length),
                  },
                },
              },
            ]);
            bytes += length;
          };
          const frame = () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
          append(8192);
          for (let warmup = 0; warmup < 60; warmup++) {
            await frame();
            if (
              log.scrollTop > 0 &&
              log.scrollHeight - log.scrollTop - log.clientHeight <= 1
            )
              break;
          }
          if (
            log.scrollTop === 0 ||
            log.scrollHeight - log.scrollTop - log.clientHeight > 1
          ) {
            throw new Error("Initial overflow did not follow the last row");
          }
          let running = true;
          const record = () => {
            const row = log.querySelector<HTMLElement>(
              ".workbench-stream-row:last-child",
            );
            const time = row?.querySelector("time");
            if (row && time && log.scrollHeight > log.clientHeight) {
              frames.push({
                divider: row.getBoundingClientRect().bottom,
                timestamp: time.getBoundingClientRect().top,
                remaining: log.scrollHeight - log.scrollTop - log.clientHeight,
                top: log.scrollTop,
                height: log.scrollHeight,
                rowHeight: row.getBoundingClientRect().height,
                bodyHeight:
                  log.firstElementChild!.getBoundingClientRect().height,
                bodyBottom:
                  log.firstElementChild!.getBoundingClientRect().bottom,
                padding: (log.firstElementChild as HTMLElement).style
                  .paddingBlockStart,
                following: log.dataset.following,
                computedPadding: getComputedStyle(log.firstElementChild!)
                  .paddingBlockStart,
                transition: getComputedStyle(log.firstElementChild!).transition,
                bytesShown:
                  row.querySelector(".workbench-payload")?.textContent
                    ?.length ?? 0,
              });
            }
            if (running && !staged) requestAnimationFrame(record);
          };
          // 分段追加本身可在动画回调中执行，量取排版后、绘制前的位置。
          const observer = staged ? new ResizeObserver(record) : undefined;
          if (observer) observer.observe(log.firstElementChild!);
          else requestAnimationFrame(record);
          const batches = staged ? 3 : 100;
          for (let index = 0; index < batches; index++) {
            append(staged ? 8192 : 257);
            await frame();
            await frame();
            // 每个长批次都等到分段追加结束。短批次连续发送，只等最后一批。
            if (staged || index === batches - 1) {
              const deadline = performance.now() + 1000;
              while (
                frames.at(-1)?.bytesShown !== bytes &&
                performance.now() < deadline
              )
                await frame();
              if (frames.at(-1)?.bytesShown !== bytes)
                throw new Error("Receive burst did not reach the viewport");
            }
          }
          observer?.disconnect();
          running = false;
          await frame();
          return frames;
        },
        {
          staged: sample.staged,
          event: {
            hostId: source.event.hostId,
            instanceEpoch: source.event.instanceEpoch,
            sessionId: source.event.sessionId,
            sessionEpoch: source.event.sessionEpoch,
            configurationRevision: source.event.configurationRevision,
            time: source.event.time,
          },
        },
      );
      await writeFile(
        info.outputPath("receive-frame-geometry.json"),
        JSON.stringify(frames),
      );
      if (sample.staged) {
        expect(frames.some((frame) => frame.bytesShown % 8192 !== 0)).toBe(
          true,
        );
      } else {
        expect(frames.length).toBeGreaterThan(100);
      }
      expect(
        frames.at(-1)?.bytesShown,
        "the actual receive display must keep growing throughout the sample",
      ).toBe(sample.staged ? 4 * 8192 : 8192 + 100 * 257);
      expect(frames.every((frame) => frame.following === "true")).toBe(true);
      expect(frames.every((frame) => Math.abs(frame.remaining) <= 1)).toBe(
        true,
      );
      await info.attach("receive-frame-geometry", {
        body: JSON.stringify(frames),
        contentType: "application/json",
      });
      await page.screenshot({
        path: info.outputPath("continuous-receive.png"),
      });
      const span = (values: number[]) =>
        Math.max(...values) - Math.min(...values);
      const summary = {
        frames: frames.length,
        dividerRange: span(frames.map((frame) => frame.divider)),
        timestampRange: span(frames.map((frame) => frame.timestamp)),
        remainingRange: span(frames.map((frame) => frame.remaining)),
        scrollFractions: [...new Set(frames.map((frame) => frame.top % 1))],
      };
      await info.attach("receive-geometry-summary", {
        body: JSON.stringify(summary),
        contentType: "application/json",
      });
      console.log(JSON.stringify(summary));
      expect(
        summary.dividerRange,
        "message divider must not oscillate while following",
      ).toBeLessThanOrEqual(0.25);
      expect(
        summary.timestampRange,
        "timestamp must share the stable bottom alignment",
      ).toBeLessThanOrEqual(0.25);
      expect(errors).toEqual([]);
    });
  });
}
