import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { cpus, release } from "node:os";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import type { RawEvent, Query } from "@serial-workbench/contracts";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test("live field chart rolls two million-point channels under an independent Raw reader", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 940, height: 680 });
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-framing/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid framing manifest");
  const [action] = manifest.contributes.parsers;
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (!action || sample?.kind !== "source" || sample.event.kind !== "rx")
    throw new Error("Missing framing and RX fixtures");
  const anchorEvent = sample.event;
  const { hostId, sessionId, sessionEpoch } = anchorEvent;
  const count = 1_000_000;
  const tail = 8;
  const width = 4;
  const payload = Buffer.alloc((count + tail) * width);
  for (let index = 0; index < count + tail; index++) {
    payload.writeUInt16BE(index % 32768, index * width);
    payload.writeUInt16BE(32767 - (index % 32768), index * width + 2);
  }
  const events: Array<Extract<RawEvent, { kind: "rx" }>> = [];
  function push(start: number, end: number) {
    const sequence = String(events.length + 3);
    events.push({
      ...anchorEvent,
      eventSeq: sequence,
      time: { ...anchorEvent.time, sourceMonoNs: sequence },
      payload: {
        bytesBase64: payload.subarray(start, end).toString("base64"),
        byteStart: String(start),
        byteEnd: String(end),
      },
    });
  }
  push(0, 5);
  for (let index = 5; index < count * width; index += 24_001)
    push(index, Math.min(index + 24_001, count * width));
  const initialPages = events.length;
  push(count * width, payload.length);

  const frame = payload.subarray(0, width);
  const framePage = Buffer.from(
    JSON.stringify({
      frames: [
        {
          bytesBase64: frame.toString("base64"),
          source: {
            hostId,
            sessionId,
            sessionEpoch,
            direction: "rx",
            eventStart: "3",
            eventEnd: "4",
            byteStart: "0",
            byteEnd: String(width),
          },
        },
      ],
      incompleteBytes: 1,
    }),
  );
  await seedWorkbenchFixture(page, {
    language: "en",
    framing: {
      action,
      page: {
        fileRef: {
          hostId,
          kind: "plugin_result",
          id: "live-multichannel-anchor",
          revision: "1",
        },
        offset: "0",
        nextOffset: String(framePage.length),
        totalBytes: String(framePage.length),
        bytesBase64: framePage.toString("base64"),
        fingerprint: createHash("sha256").update(framePage).digest("hex"),
        atEnd: true,
      },
    },
  });
  await page.goto("./#/");
  await page.evaluate(
    ({ events, initialPages, identity }) => {
      const tauri: {
        invoke(
          command: string,
          args: Record<string, unknown>,
        ): Promise<unknown>;
      } = Reflect.get(window, "__TAURI_INTERNALS__");
      const original = tauri.invoke.bind(tauri);
      const raw = { available: initialPages, denied: false, reads: 0 };
      Reflect.set(window, "liveChartRaw", raw);
      tauri.invoke = async (command, args = {}) => {
        const request = args.request as
          { method?: string; params?: Query } | undefined;
        if (
          command !== "host_raw_request" ||
          request?.method !== "action.query" ||
          request.params?.actionId !== "stream.read"
        )
          return original(command, args);
        const { target, params } = request.params;
        const start = Number(params.startEventSeq) - 3;
        if (
          !Number.isSafeInteger(start) ||
          start < 0 ||
          start > raw.available ||
          target.hostId !== identity.hostId ||
          target.sessionId !== identity.sessionId ||
          target.sessionEpoch !== identity.sessionEpoch ||
          params.sessionId !== identity.sessionId ||
          params.sessionEpoch !== identity.sessionEpoch ||
          params.maxEvents !== "100" ||
          Number(params.maxBytes) < 35000
        )
          throw new Error("Invalid live chart Raw page request");

        if (raw.denied)
          return {
            ok: false,
            error: {
              code: "PERMISSION_DENIED",
              message: "Fixture revoked content access",
              retryable: false,
            },
          };
        raw.reads++;
        const available = events.slice(
          start,
          Math.min(start + 1, raw.available),
        );
        return {
          ok: true,
          result: {
            kind: "stream_read",
            value: {
              events: available,
              nextEventSeq: String(start + available.length + 3),
              hasMore: start + available.length < raw.available,
            },
          },
        };
      };
    },
    { events, initialPages, identity: { hostId, sessionId, sessionEpoch } },
  );

  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  expect(
    await page.evaluate(
      (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
      events[0]!,
    ),
  ).toBe(1);

  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  await page
    .getByRole("menuitem", { name: en["workbench.tools.framing"] })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en["workbench.tools.framing"],
  });
  await dialog
    .getByRole("textbox", {
      name: en["workbench.framing.fixedLength"],
      exact: true,
    })
    .fill(String(width));
  await dialog
    .getByRole("button", { name: en["workbench.framing.scan"], exact: true })
    .click();
  await expect(
    dialog.getByRole("region", { name: en["workbench.framing.results"] }),
  ).toContainText("00 00 7F FF");
  await dialog.getByRole("textbox", { name: "Field definition" }).fill(
    JSON.stringify({
      version: "1",
      byteLength: width,
      fields: [
        {
          id: "voltage",
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
          unit: "V",
        },
        {
          id: "current",
          kind: "integer",
          byteOffset: 2,
          width: 2,
          order: "big",
          unit: "mA",
        },
      ],
    }),
  );
  await dialog.getByText("Live field chart", { exact: true }).click();
  const chart = dialog
    .locator("details")
    .filter({
      has: page.getByText("Live field chart", { exact: true }),
    })
    .last();
  await page.evaluate(() => {
    const start = performance.now();
    const intervals: number[] = [];
    let previous = 0;
    let handle = 0;
    function next(time: number) {
      if (previous) intervals.push(time - previous);
      previous = time;
      handle = requestAnimationFrame(next);
    }
    handle = requestAnimationFrame(next);
    Reflect.set(window, "finishLiveChartTiming", () => {
      cancelAnimationFrame(handle);
      return {
        elapsedMs: performance.now() - start,
        rafIntervalsMs: intervals,
      };
    });
  });
  await chart
    .getByRole("button", { name: "Start sampling", exact: true })
    .click();
  const countText = chart.getByRole("status");
  await expect(countText).toHaveText("1,000,000 retained / 1,000,000 sampled", {
    timeout: 50_000,
  });
  await expect(
    chart.getByRole("img", { name: "Live trace for voltage" }),
  ).toBeVisible();
  await expect(
    chart.getByRole("img", { name: "Live trace for current" }),
  ).toBeVisible();
  const latest = events[initialPages - 1]!.eventSeq;
  const previous = events[initialPages - 2]!;
  const firstByte = (count - 1) * width;
  const firstEvent =
    BigInt(previous.payload.byteEnd) > BigInt(firstByte)
      ? previous.eventSeq
      : latest;
  const savedOrigin = `Events [${firstEvent}, ${BigInt(latest) + 1n}) · Bytes [${firstByte}, ${count * width})`;
  await expect(chart.getByText(savedOrigin, { exact: true })).toBeVisible();
  const timing = await page.evaluate(() => {
    const finish: () => { elapsedMs: number; rafIntervalsMs: number[] } =
      Reflect.get(window, "finishLiveChartTiming");
    return finish();
  });
  expect(timing.rafIntervalsMs.length).toBeGreaterThan(1);
  await writeFile(
    info.outputPath("live-chart-timing.json"),
    JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        kernel: release(),
        cpu: cpus()[0]?.model,
        browser: page.context().browser()?.version(),
        channels: 2,
        pointsPerChannel: count,
        packedPages: initialPages,
        scope:
          "mock Raw stream.read, real Worker and Chromium animation callbacks",
        ...timing,
      },
      null,
      2,
    ) + "\n",
  );
  await chart
    .getByRole("button", { name: "Pause chart follow", exact: true })
    .click();

  await page.evaluate((available) => {
    Reflect.get(window, "liveChartRaw").available = available;
  }, events.length);
  await expect(countText).toHaveText("1,000,000 retained / 1,000,008 sampled");
  await expect(chart.getByText(savedOrigin, { exact: true })).toBeVisible();
  await chart
    .getByRole("button", { name: "Resume chart follow", exact: true })
    .click();
  const tailEvent = events.at(-1)!.eventSeq;
  await expect(
    chart.getByText(
      `Events [${tailEvent}, ${BigInt(tailEvent) + 1n}) · Bytes [${(count + tail - 1) * width}, ${payload.length})`,
      { exact: true },
    ),
  ).toBeVisible();
  await chart.screenshot({
    path: info.outputPath("live-million-field-chart.png"),
  });

  await page.setViewportSize({ width: 550, height: 560 });
  const cursor = chart.getByRole("slider", {
    name: en["workbench.fieldChart.cursor"],
  });
  await cursor.press("Home");
  await expect(cursor).toBeFocused();
  await expect(cursor).toHaveValue(String(count + tail - 4096));
  await expect
    .poll(() =>
      chart.evaluate((element) => {
        const [first, second] = element.querySelectorAll("figure");
        return (
          first &&
          second &&
          first.getBoundingClientRect().bottom <=
            second.getBoundingClientRect().top &&
          element.scrollWidth <= element.clientWidth
        );
      }),
    )
    .toBe(true);
  await chart.screenshot({
    path: info.outputPath("live-million-field-chart-narrow.png"),
  });

  await page.evaluate(() => {
    Reflect.get(window, "liveChartRaw").denied = true;
  });
  await expect(countText).toHaveText(
    "Live sampling stopped. Check source access.",
  );
  await expect(chart.getByRole("img")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(1);
});
