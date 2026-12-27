import { pasteLines } from "./automation-hex";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { cpus, release } from "node:os";
import { expect, test, type Page } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import type { RawEvent, Query } from "@serial-workbench/contracts";
import { en } from "../../src/i18n/en";
import { auditAccessibility } from "./accessibility";
import { openVerifiedFrame } from "./verified-frame.fixture";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function openChineseChart(page: Page, watchSessionChanges = false) {
  const { dialog, rx } = await openVerifiedFrame(page, [0, 24], {
    fixedOnly: true,
    watchSessionChanges,
    language: "zh",
    theme: "dark",
  });
  const field = "motor_supply_voltage_channel_0123456789_0123456789";
  await dialog.getByRole("textbox", { name: "字段定义", exact: true }).fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: field,
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
          unit: "V",
        },
      ],
    }),
  );
  const summary = page.getByText("实时字段图表", { exact: true });
  await summary.click();
  const chart = dialog.locator("details").filter({ has: summary }).last();
  return { dialog, chart, summary, rx, field };
}

test("alarm preview stays separate from sampling and releases a waiting device when the session changes", async ({
  page,
}, info) => {
  const { dialog, chart, field } = await openChineseChart(page, true);
  const audio = await page.evaluateHandle(() => {
    let opens = 0,
      closes = 0;
    let refuse!: () => void;
    class SilentOutput {
      state = "suspended";
      resume() {
        opens++;
        return new Promise<void>((_, reject) => {
          refuse = () => reject(new Error("Audio output unavailable"));
        });
      }
      close() {
        closes++;
        return Promise.resolve();
      }
    }
    Object.defineProperty(window, "AudioContext", { value: SilentOutput });
    return { refuse: () => refuse(), counts: () => [opens, closes] };
  });
  await chart.getByRole("checkbox", { name: "阈值报警" }).check();
  const limit = chart.getByRole("spinbutton", { name: "报警上限 (V)" });
  const start = chart.getByRole("button", { name: "开始采样" });
  await expect(start).toBeDisabled();
  await expect(limit).not.toHaveAttribute("aria-invalid", "true");
  await expect(limit).toHaveAttribute("aria-required", "true");
  await expect(limit).toHaveAttribute("placeholder", "请输入阈值");
  await expect(chart.getByRole("alert")).toHaveCount(0);
  const channel = chart.getByRole("combobox", { name: "监测字段" });
  const value = channel.locator('[data-slot="select-value"]');
  await expect(value).toHaveText(field);
  const fits = (node: Element) =>
    node.scrollWidth <= node.clientWidth + 1 &&
    node.scrollHeight <= node.clientHeight + 1;
  await expect.poll(() => value.evaluate(fits)).toBe(true);
  await channel.press("Enter");
  const option = page.getByRole("option", { name: field, exact: true });
  await expect(option).toBeVisible();
  await expect.poll(() => option.evaluate(fits)).toBe(true);
  await page.screenshot({ path: info.outputPath("preview-channel.png") });
  await page.keyboard.press("Escape");
  await expect(channel).toBeFocused();
  await limit.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("preview-first.png") });
  const preview = chart.getByRole("button", { name: "试听报警音" });
  await preview.press("Enter");
  await expect(preview).toHaveAttribute("aria-busy", "true");
  await preview.press("Enter");
  await dialog.screenshot({ path: info.outputPath("preview-wait.png") });
  await expect(preview).toHaveAccessibleDescription(/正在试听/);
  expect(await audio.evaluate((state) => state.counts())).toEqual([1, 0]);
  await audio.evaluate((state) => state.refuse());
  await expect(preview).toHaveAttribute("aria-busy", "false");
  await expect(preview).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("preview-denied.png") });
  await expect(preview).toHaveAccessibleDescription(/试听失败/);
  await expect(chart.getByText(/报警事件仍会记录/)).toHaveCount(0);
  await expect(start).toBeDisabled();
  await expect(
    chart.getByRole("checkbox", { name: /窗口可见时播放/ }),
  ).not.toBeChecked();
  await limit.fill("20");
  await expect(start).toBeEnabled();
  await limit.fill("");
  await expect(limit).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await limit.fill("20");
  await preview.press("Enter");
  expect(await audio.evaluate((state) => state.counts())).toEqual([2, 1]);
  await publishSessionChange(page, 2, { sessionEpoch: "2" });
  await expect
    .poll(() => audio.evaluate((state) => state.counts()), { timeout: 2000 })
    .toEqual([2, 2]);
  await audio.evaluate((state) => state.refuse());
  await expect(preview).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual([]);
});

for (const gesture of ["pointer", "Space"] as const) {
  test(`live sampling does not restart when a boundary ends the held stop (${gesture})`, async ({
    page,
  }, info) => {
    const { chart, dialog, rx, field } = await openChineseChart(page);
    await page.evaluate(() => {
      window.workbenchFixture.automationCursorPosition = "3";
    });
    await chart.getByRole("checkbox", { name: "阈值报警" }).check();
    const limit = chart.getByRole("spinbutton", { name: "报警上限 (V)" });
    await limit.fill("20");
    const start = chart.getByRole("button", { name: "开始采样", exact: true });
    const stop = chart.getByRole("button", { name: "停止采样", exact: true });
    const reads = () =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length);
    await start.press("Enter");
    await expect(stop).toBeFocused();
    await expect.poll(reads).toBe(2);
    const original = await page.evaluate(
      () => window.workbenchFixture.rawSubscriptions[0],
    );
    const emit = (items: unknown[]) =>
      page.evaluate((batch) => {
        const fixture = window.workbenchFixture;
        return fixture.emitRaw(batch, undefined, fixture.rawSubscriptions[1]!);
      }, items);
    // 事件 3 已在启动水位内，报警只统计之后的两个样本。
    expect(await emit([rx(3, 0, [0, 24]), rx(4, 2, [0, 25, 0, 26])])).toBe(1);
    const save = chart.getByRole("button", {
      name: "导出报警事件",
      exact: true,
    });
    await expect(save).toBeEnabled();
    await stop.hover();
    if (gesture === "pointer") await page.mouse.down();
    else await page.keyboard.down("Space");
    try {
      const boundary = rx(5, 6, [0, 99]);
      expect(
        await emit([
          {
            ...boundary,
            event: { ...boundary.event, configurationRevision: "2" },
          },
        ]),
      ).toBe(1);
      await expect(chart.getByText("已在来源边界停止采样。")).toBeVisible();
      await expect(start).toBeEnabled();
      await expect(save).toBeEnabled();
    } finally {
      if (gesture === "pointer") await page.mouse.up();
      else await page.keyboard.up("Space");
    }
    await dialog.screenshot({
      path: info.outputPath(`boundary-${gesture}.png`),
    });
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.rawSubscriptions))
      .toEqual([original]);
    await expect(start).toBeFocused();
    await expect(start).toBeEnabled({ timeout: 1500 });
    await expect(save).toBeEnabled();
    const channel = chart.getByRole("checkbox", { name: field + " (V)" });
    await channel.uncheck();
    const previous = chart.getByText(
      "图表保留上次采样。通道更改将在下次采样时生效。",
    );
    await expect(previous).toBeVisible();
    await previous.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: info.outputPath("previous.png") });
    await expect(start).toBeDisabled();
    await channel.check();
    await expect(previous).toHaveCount(0);
    await save.click();
    await expect
      .poll(() =>
        page.evaluate(
          () => window.workbenchFixture.savedTextExports.at(-1)?.content,
        ),
      )
      .toContain(field);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("live sampling rejects a held start after editing the threshold", async ({
  page,
}) => {
  const { chart } = await openChineseChart(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "3";
  });
  await chart.getByRole("checkbox", { name: "阈值报警" }).check();
  const limit = chart.getByRole("spinbutton", { name: "报警上限 (V)" });
  await limit.fill("20");
  const start = chart.getByRole("button", { name: "开始采样", exact: true });
  await start.hover();
  await page.mouse.down();
  try {
    await limit.fill("25");
    await start.hover();
  } finally {
    await page.mouse.up();
  }
  await expect(start).toBeEnabled({ timeout: 1500 });
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(1);
  await expect(limit).toHaveValue("25");
  await expect(limit).toBeFocused();
  await expect(
    chart.getByText("设置已变化，请核对后重新开始采样。"),
  ).toBeVisible();
  await start.press("Enter");
  await expect(
    chart.getByRole("button", { name: "停止采样", exact: true }),
  ).toBeFocused();
});

test("live field chart shows a gap and a paused cursor in a narrow Chinese dark view", async ({
  page,
}, info) => {
  const { dialog, chart, summary, rx, field } = await openChineseChart(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "3";
  });
  await chart.getByRole("button", { name: "开始采样" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(2);
  expect(
    await page.evaluate(
      (items) =>
        window.workbenchFixture.emitRaw(
          items,
          undefined,
          window.workbenchFixture.rawSubscriptions[1]!,
        ),
      [rx(3, 0, [0, 24]), rx(4, 4, [0, 26])],
    ),
  ).toBe(1);
  const plot = chart.getByRole("img", { name: field + " 实时曲线" });
  await expect(plot).toHaveAccessibleDescription(/首个缺口在第 1 帧后/);
  await expect(plot.locator("path[data-chart-samples]")).toHaveAttribute(
    "d",
    /^M[^M]+M[^M]+$/,
  );
  await chart.getByRole("button", { name: "暂停跟随" }).click();
  await expect(chart.getByText("跟随已暂停 · 仍在采样")).toBeVisible();
  await expect(chart.getByText("第 2 帧", { exact: true })).toBeVisible();
  expect(
    await chart.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await plot.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await dialog.screenshot({ path: info.outputPath("live-zh-dark.png") });
  await auditAccessibility(page, info, "live-zh-dark");
  await chart.getByRole("button", { name: "停止采样" }).click();
  await expect(plot).toHaveCount(0);
  // 回到同一份已验证的帧，静态字段图不沿用实时采样的尾值和帧数。
  await summary.click();
  await dialog.getByText("字段曲线", { exact: true }).click();
  const staticChart = dialog.getByRole("region", {
    name: "字段曲线",
    exact: true,
  });
  await staticChart
    .getByRole("button", { name: "绘制字段", exact: true })
    .click();
  const trace = staticChart.getByRole("img", { name: "按帧顺序显示字段值" });
  await expect(trace).toHaveAccessibleDescription(/\(V\).*24.*第 1 帧/);
  await expect(staticChart.getByRole("status")).toHaveText("第 1 帧 · 24 V");
  await expect(
    staticChart.getByRole("checkbox", { name: /最近 32 帧|压缩曲线/ }),
  ).toHaveCount(0);
  await expect(
    staticChart.getByRole("button", { name: "导出 CSV" }),
  ).toHaveAccessibleDescription("导出第 1 帧");
  await trace.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await dialog.screenshot({ path: info.outputPath("field-zh-dark.png") });
  expect(
    await staticChart.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await auditAccessibility(page, info, "field-zh-dark");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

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
  function push(start: number, end: number, skipped = 0) {
    const sequence = String(events.length + 3);
    events.push({
      ...anchorEvent,
      eventSeq: sequence,
      time: { ...anchorEvent.time, sourceMonoNs: sequence },
      payload: {
        bytesBase64: payload.subarray(start, end).toString("base64"),
        byteStart: String(start + skipped),
        byteEnd: String(end + skipped),
      },
    });
  }
  push(0, 5);
  for (let index = 5; index < count * width; index += 24_001)
    push(index, Math.min(index + 24_001, count * width));
  const initialPages = events.length;
  // 新到数据跨过一个帧位。暂停窗口不包含该缺口，恢复跟随后可见。
  // 先留下 1 字节残帧，确认定位期间再补齐，触发最旧样本淘汰。
  const partialEnd = payload.length - width + 1;
  push(count * width, partialEnd, width);
  push(partialEnd, payload.length, width);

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
    sharedSettings: { runInBackground: true },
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
      const host = window.workbenchFixture;
      const stages: string[] = [];
      Reflect.set(window, "liveChartStages", stages);
      let chartId: string | undefined;
      let sent = 2;
      let waitingForCredit = false;
      let available = initialPages;
      let bytesSent = 0n;
      let acknowledged = 4;
      const wireBytesByCursor = new Map<number, bigint>();
      const deliver = () => {
        if (!chartId || waitingForCredit || sent >= available) return;
        waitingForCredit = true;
        const event = events[sent++]!;
        const item = { kind: "source", event };
        bytesSent += BigInt(
          new TextEncoder().encode(JSON.stringify(item)).byteLength,
        );
        wireBytesByCursor.set(Number(event.eventSeq), bytesSent);
        if (host.emitRaw([item], identity.sessionId, chartId) !== 1)
          throw new Error("Chart Raw batch lost its reader");
      };
      Reflect.set(window, "liveChartRaw", {
        prepareAlarm(pages: typeof events) {
          events.splice(2, events.length - 2, ...pages);
          chartId = undefined;
          sent = 2;
          available = sent;
          acknowledged = 4;
          bytesSent = 0n;
          waitingForCredit = false;
          wireBytesByCursor.clear();
        },
        release(count: number) {
          available = count;
          deliver();
        },
        revoke() {
          if (!chartId) throw new Error("No live chart reader");
          if (
            host.endRaw(
              {
                code: "PERMISSION_DENIED",
                message: "Fixture revoked content access",
                retryable: false,
              },
              identity.sessionId,
              chartId,
            ) !== 1
          )
            throw new Error("Chart Raw revocation lost its reader");
        },
      });
      tauri.invoke = async (command, args = {}) => {
        const query = args.request as Query | undefined;
        if (
          command === "host_raw_subscribe" &&
          query?.params.overflowPolicy === "stop"
        ) {
          const after = query.params.after as { position?: string } | undefined;
          stages.push("subscribe:" + after?.position);
          if (
            after?.position !== "4" ||
            query.target.sessionId !== identity.sessionId
          )
            throw new Error(
              "Chart did not subscribe after the verified history",
            );
          const result = await original(command, args);
          if (typeof result !== "string")
            throw new Error("Invalid chart reader identity");
          chartId = result;
          setTimeout(deliver);
          return result;
        }
        const request = args.request as
          { method?: string; params?: Query } | undefined;
        if (
          command !== "host_raw_request" ||
          request?.method !== "action.query"
        )
          return original(command, args);

        const action = request.params?.actionId;
        if (action === "stream.cursor" && host.rawSubscriptions.length === 1)
          host.automationCursorPosition = "4";
        if (action === "stream.read") {
          const page = request.params!;
          stages.push("history:" + page.params.startEventSeq);
          if (
            page.params.startEventSeq !== "3" ||
            page.target.hostId !== identity.hostId ||
            page.params.sessionId !== identity.sessionId ||
            page.params.sessionEpoch !== identity.sessionEpoch
          )
            throw new Error("Invalid chart history request");
          return {
            ok: true,
            result: {
              kind: "stream_read",
              value: {
                events: events.slice(0, 2),
                nextEventSeq: "5",
                hasMore: true,
              },
            },
          };
        }
        if (
          action === "stream.credit" &&
          chartId &&
          request.params?.params.subscriptionId === chartId
        ) {
          const after = request.params.params.ackCursor as { position: string };
          const position = Number(after.position);
          const acknowledgedBytes = wireBytesByCursor.get(position);
          const granted = request.params.params.grantedBytesTotal;
          if (
            position < acknowledged ||
            acknowledgedBytes === undefined ||
            typeof granted !== "string" ||
            BigInt(granted) < bytesSent
          )
            throw new Error("Chart credit did not match the received cursor");
          acknowledged = position;
          if (position === sent + 2) {
            waitingForCredit = false;
            setTimeout(deliver);
          }
          return {
            ok: true,
            result: {
              kind: "stream_credit",
              value: {
                ackCursor: after,
                grantedBytesTotal: granted,
                acknowledgedBytesTotal: String(acknowledgedBytes),
                sentBytesTotal: String(bytesSent),
              },
            },
          };
        }
        return original(command, args);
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
  const definition = JSON.stringify({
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
  });
  const definitionInput = dialog.getByRole("textbox", {
    name: "Field definition",
  });
  await definitionInput.fill(definition);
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
  const sampling = chart.getByRole("button", {
    name: "Start sampling",
    exact: true,
  });
  const stopSampling = chart.getByRole("button", {
    name: "Stop sampling",
    exact: true,
  });
  const pause = chart.getByRole("button", {
    name: "Pause chart follow",
    exact: true,
  });
  const resume = chart.getByRole("button", {
    name: "Resume chart follow",
    exact: true,
  });
  async function holdEnter(button: typeof sampling, next: typeof sampling) {
    await button.focus();
    await page.keyboard.down("Enter");
    try {
      await expect(next).toBeFocused();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(next).toBeFocused();
  }
  await holdEnter(sampling, stopSampling);
  const countText = chart.getByRole("status", { name: "", exact: true });
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "liveChartStages")))
    .toEqual(["history:3", "subscribe:4"]);
  await expect(countText).toHaveText("1,000,000 retained / 1,000,000 sampled", {
    timeout: 50_000,
  });
  await expect(
    chart.getByRole("img", { name: "Live trace for voltage" }),
  ).toBeVisible();
  await expect(
    chart.getByRole("img", { name: "Live trace for current" }),
  ).toBeVisible();
  const coverage = chart.getByText("LTTB selected 640 / 4,096 valid points", {
    exact: true,
  });
  const missing = chart.getByText("Missing frame slots in window 1", {
    exact: true,
  });
  await expect(coverage).toHaveCount(2);
  await expect(
    chart.getByText(/Missing frame slots|Invalid readings/),
  ).toHaveCount(0);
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
          "fixture Raw history and subscription, real Worker and Chromium animation callbacks",
        ...timing,
      },
      null,
      2,
    ) + "\n",
  );
  const cursor = chart.getByRole("slider", {
    name: en["workbench.fieldChart.cursor"],
  });
  const jumpFrame = chart.getByRole("textbox", { name: "Frame number" });
  const jump = chart.getByRole("button", { name: "Jump", exact: true });
  for (const invalid of ["0", "1.5", "1e4", String(count + 1)]) {
    await jumpFrame.fill(invalid);
    await expect(jump).toBeDisabled();
  }
  await holdEnter(pause, resume);
  await expect(resume).toHaveAccessibleDescription(
    en["workbench.fieldChart.pausedSampling"],
  );
  await holdEnter(resume, pause);
  await expect(
    chart.getByText(en["workbench.fieldChart.pausedSampling"]),
  ).toHaveCount(0);
  await pasteLines(jumpFrame, "1\n2");
  await expect(jumpFrame).toHaveValue("1 2");
  await expect(jump).toBeDisabled();
  await jumpFrame.fill("999000");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 1));
  await jumpFrame.press("Enter");
  await expect(cursor).toBeFocused();
  await expect(cursor).toHaveAttribute("aria-valuenow", "998999");
  await expect(jumpFrame).toHaveValue("");
  await expect(chart.locator("[data-chart-origin]")).toContainText(
    "Bytes [3995996, 3996000)",
  );
  await cursor.press("Home");
  await cursor.press("ArrowLeft");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 4097));
  await expect(cursor).toBeFocused();
  await cursor.press("End");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 2050));
  await cursor.press("ArrowRight");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 2049));
  await jumpFrame.fill("1");
  await jump.click();
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await expect(jumpFrame).toHaveValue("");
  await expect(cursor).toBeFocused();
  await cursor.press("ArrowLeft");
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await chart
    .getByRole("button", { name: "Resume chart follow", exact: true })
    .click();
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 1));
  const left = count - 4096;
  const firstVoltage = left % 32768;
  const number = new Intl.NumberFormat("en-US");
  await chart
    .locator('[data-slot="slider"][id$="-cursor"]')
    .click({ position: { x: 0, y: 5 } });
  await expect(cursor).toHaveAttribute("aria-valuenow", String(left));
  await cursor.press("Tab");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(left));
  await chart
    .getByRole("button", { name: "Resume chart follow", exact: true })
    .click();
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 1));
  await chart
    .getByRole("img", { name: "Live trace for voltage" })
    .click({ position: { x: 2, y: 32 } });
  await expect(cursor).toHaveAttribute("aria-valuenow", String(left));
  await expect(cursor).toHaveAttribute(
    "aria-valuetext",
    `Frame ${left + 1} · voltage ${number.format(firstVoltage)} V · current ${number.format(32767 - firstVoltage)} mA`,
  );
  await expect(
    chart.getByText(`Bytes [${left * width}, ${(left + 1) * width})`, {
      exact: false,
    }),
  ).toBeVisible();
  const currentPlot = chart.getByRole("img", {
    name: "Live trace for current",
  });
  const widthPx = await currentPlot.evaluate((element) => element.clientWidth);
  await currentPlot.click({ position: { x: widthPx - 2, y: 32 } });
  await expect(cursor).toHaveAttribute("aria-valuenow", String(count - 1));
  await expect(
    chart.getByRole("button", { name: "Resume chart follow", exact: true }),
  ).toBeEnabled();

  await page.evaluate((available) => {
    Reflect.get(window, "liveChartRaw").release(available);
  }, initialPages + 1);
  await expect(countText).toHaveText("1,000,000 retained / 1,000,007 sampled");
  await expect(missing).toHaveCount(0);
  await expect(chart.getByText(savedOrigin, { exact: true })).toBeVisible();
  await chart
    .getByRole("button", { name: "Resume chart follow", exact: true })
    .click();
  const tailEvent = events[initialPages]!.eventSeq;
  await expect(
    chart.getByText(
      `Events [${tailEvent}, ${BigInt(tailEvent) + 1n}) · Bytes [${(count + tail - 1) * width}, ${payload.length})`,
      { exact: true },
    ),
  ).toBeVisible();
  await expect(missing).toBeVisible();
  await expect(currentPlot).toHaveAccessibleDescription(
    /First gap after frame 1,000,000/,
  );
  await expect(chart.locator("path[data-chart-gaps]")).toHaveCount(2);
  await expect(chart.locator("path[data-chart-samples]")).toHaveCount(0);
  await expect(coverage).toHaveCount(2);
  await chart.screenshot({
    path: info.outputPath("live-million-field-chart.png"),
  });

  await page.setViewportSize({ width: 550, height: 560 });
  await jumpFrame.fill("7");
  await expect(jumpFrame).toHaveAttribute("aria-invalid", "true");
  await expect(jump).toBeDisabled();
  await expect(jumpFrame).toHaveAccessibleDescription(
    "Enter a frame from 8 to 1000007.",
  );
  await jumpFrame.fill("");
  const lastVoltage = (count + tail - 2) % 32768;
  await expect(cursor).toHaveAccessibleName("Frame cursor");
  await expect(cursor).toHaveAttribute(
    "aria-valuetext",
    `Frame ${count + tail - 1} · voltage ${number.format(lastVoltage)} V · current ${number.format(32767 - lastVoltage)} mA`,
  );
  await cursor.press("Home");
  await expect(cursor).toBeFocused();
  await expect(cursor).toHaveAttribute(
    "aria-valuenow",
    String(count + tail - 1 - 4096),
  );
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
  const slider = chart.locator('[id$="-cursor"]');
  await expect(slider).toHaveCSS("outline-style", "solid");
  await expect(slider).toHaveCSS("outline-width", "2px");
  await chart.screenshot({
    path: info.outputPath("live-million-field-chart-narrow.png"),
  });
  await page.emulateMedia({ forcedColors: "active" });
  try {
    const rail = slider.locator('[data-slot="slider-track"]');
    await expect(rail).toHaveCSS("outline-style", "solid");
    await expect(cursor).toBeFocused();
    await expect(slider).toHaveCSS("outline-style", "solid");
    await expect(slider).toHaveCSS("outline-width", "2px");
    await chart.screenshot({
      path: info.outputPath("live-field-chart-contrast.png"),
    });
  } finally {
    await page.emulateMedia({ forcedColors: "none" });
  }

  const reveal = chart.getByRole("button", {
    name: en["workbench.fieldChart.showReceiveBytes"],
  });
  await reveal.click();
  await expect(
    page.getByText(en["workbench.fieldChart.receiveUnavailable"], {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog).toBeVisible();

  // 只补工作台读者的第二块，让曲线滚动窗口中的旧点有可定位的原字节。
  expect(
    await page.evaluate((event) => {
      const host = window.workbenchFixture;
      return host.emitRaw(
        [{ kind: "source", event }],
        event.sessionId,
        host.rawSubscriptions[0],
      );
    }, events[1]!),
  ).toBe(1);
  const windowStart = chart.getByRole("spinbutton", {
    name: en["workbench.fieldChart.liveWindowStart"],
  });
  await windowStart.fill("");
  await windowStart.pressSequentially("12");
  await expect(windowStart).toHaveValue("12");
  await expect(cursor).toHaveAttribute("aria-valuemin", "11");
  await pasteLines(windowStart, "1\n2");
  await expect(windowStart).toHaveAttribute("aria-invalid", "true");
  await expect(cursor).toHaveAttribute("aria-valuemin", "11");
  await windowStart.press("Enter");
  await expect(windowStart).toHaveValue("12");
  await windowStart.fill("1");
  await windowStart.press("Tab");
  await expect(windowStart).toHaveValue("12");
  await expect(cursor).toHaveAttribute("aria-valuemin", "11");
  await windowStart.fill(String(tail));
  await expect(cursor).toHaveAttribute("aria-valuemin", String(tail - 1));
  await expect(missing).toHaveCount(0);
  await cursor.press("Home");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(tail - 1));
  await reveal.click();
  const discard = page.getByRole("button", {
    name: "Discard and continue",
    exact: true,
  });
  await expect(discard).toBeVisible();
  await page.evaluate((available) => {
    Reflect.get(window, "liveChartRaw").release(available);
  }, events.length);
  const expired = chart.getByText(
    en["workbench.fieldChart.liveWindowExpired"],
    { exact: true },
  );
  await expect(expired).toBeVisible();
  // 确认框暂时隐藏了背后的无障碍树，直接核对仍在接收的滑块位置。
  await expect(
    chart.locator('[id$="-cursor"] [role="slider"]'),
  ).toHaveAttribute("aria-valuenow", String(tail));
  await expect(
    chart.getByText(/Missing frame slots|Invalid readings/),
  ).toHaveCount(0);
  await expect(countText).toHaveText("1,000,000 retained / 1,000,008 sampled");
  await discard.click();
  const selected = page.getByLabel(en["workbench.fieldChart.receiveBytes"]);
  await expect(dialog).toBeVisible();
  await expect(selected).toHaveCount(0);
  // 后续启动只读回最初两块。等前一次的独立读者释放再重启。
  const alarmRegion = chart.getByRole("region", { name: "Alarm events" });
  const announcement = chart.getByRole("status", { name: "Alarm events" });
  const previewTone = chart.getByRole("button", {
    name: "Preview alarm tone",
    exact: true,
  });
  async function checkTonePreview() {
    await page.evaluate(() => {
      const calls: unknown[] = [];
      const noop = () => undefined;
      class SilentAudioContext {
        state = "running";
        currentTime = 0;
        createGain() {
          return {
            gain: { setValueAtTime: noop, linearRampToValueAtTime: noop },
            connect: noop,
          };
        }
        createOscillator() {
          return {
            frequency: { value: 0 },
            connect: noop,
            onended: null as (() => void) | null,
            start(at: number) {
              calls.push(["start", this.frequency.value, at]);
            },
            stop(at: number) {
              calls.push(["stop", at]);
              queueMicrotask(() => this.onended?.());
            },
          };
        }
        close() {
          calls.push("close");
          return Promise.resolve();
        }
      }
      Object.defineProperty(window, "AudioContext", {
        value: SilentAudioContext,
      });
      Reflect.set(window, "alarmAudioCalls", calls);
    });
    await previewTone.press("Enter");
    const ended = chart.getByText(en["workbench.alarm.previewEnded"]);
    await expect(ended).toBeVisible();
    await expect(previewTone).toHaveAccessibleDescription(
      en["workbench.alarm.previewEnded"],
    );
    await expect(previewTone).toBeFocused();
    await ended.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("alarm-preview.png") });
  }
  const setWindowFocus = (focused: boolean) =>
    page.evaluate((active) => {
      Object.defineProperty(document, "hasFocus", {
        configurable: true,
        value: () => active,
      });
      window.dispatchEvent(new Event(active ? "focus" : "blur"));
    }, focused);
  const releaseAlarm = (available: number) =>
    page.evaluate((count) => {
      Reflect.get(window, "liveChartRaw").release(count);
    }, available);
  async function restartFromHistory(direction: "high" | "low") {
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await definitionInput.fill(definition);
    await chart.getByText("Live field chart", { exact: true }).click();
    {
      // 历史末尾已有半帧（电压 6001），补齐时不能算作第一个新样本。
      let offset = Number(events[1]!.payload.byteEnd);
      const readings =
        direction === "low"
          ? [[10], [9, 11, 12], [13, 14]]
          : [[11], [12, 9, 8], [7, 6]];
      if (direction === "low")
        readings.push(Array.from({ length: 16 }, () => [9, 9, 14, 14]).flat());
      const pages = readings.map((values, index) => {
        const start = offset;
        const prefix = (width - (start % width)) % width;
        const bytes = Buffer.alloc(prefix + values.length * width);
        values.forEach((value, i) =>
          bytes.writeUInt16BE(value, prefix + i * width),
        );
        offset += bytes.length;
        const sequence = String(5 + index);
        return {
          ...anchorEvent,
          eventSeq: sequence,
          time: { ...anchorEvent.time, sourceMonoNs: sequence },
          payload: {
            bytesBase64: bytes.toString("base64"),
            byteStart: String(start),
            byteEnd: String(offset),
          },
        };
      });
      await page.evaluate((pages) => {
        Reflect.get(window, "liveChartRaw").prepareAlarm(pages);
      }, pages);
      await chart.getByRole("checkbox", { name: "Threshold alarm" }).check();
      if (direction === "high") await checkTonePreview();
      await expect(
        chart.getByRole("checkbox", { name: /Play a tone/ }),
      ).not.toBeChecked();
      const low = direction === "low";
      await chart
        .getByRole("checkbox", { name: en["workbench.alarm.sound"] })
        .check();
      const tray = chart.getByRole("checkbox", {
        name: en["workbench.alarm.tray"],
      });
      await expect(tray).not.toBeChecked();
      if (!low) await tray.check();
      await chart
        .getByRole("checkbox", { name: "Alarm on low values" })
        .setChecked(low);
      const limit = low ? "Low threshold" : "High threshold";
      const threshold = chart.getByRole("spinbutton", { name: limit + " (V)" });
      await threshold.fill("10");
      const voltageChannel = chart.getByRole("checkbox", { name: /voltage/ });
      const start = chart.getByRole("button", { name: "Start sampling" });
      await voltageChannel.uncheck();
      await expect(start).toBeDisabled();
      await expect(chart.getByRole("alert")).toContainText("voltage");
      await voltageChannel.check();
      await expect(
        chart.getByRole("combobox", { name: "Monitored field" }),
      ).toHaveText("voltage");
      await expect(start).toBeEnabled();
      const currentChannel = chart.getByRole("checkbox", { name: /current/ });
      await currentChannel.uncheck();
      await currentChannel.check();
      const monitored = chart.getByRole("combobox", {
        name: "Monitored field",
      });
      const hysteresis = chart.getByRole("spinbutton", {
        name: "Hysteresis (V)",
      });
      await expect(threshold).toHaveValue("10");
      await hysteresis.fill("3");
      await monitored.click();
      await page.getByRole("option", { name: "current", exact: true }).click();
      const currentLimit = chart.getByRole("spinbutton", {
        name: limit + " (mA)",
      });
      await expect(currentLimit).toHaveValue("");
      await expect(currentLimit).not.toHaveAttribute("aria-invalid", "true");
      await expect(chart.getByRole("alert")).toHaveCount(0);
      await expect(
        chart.getByRole("spinbutton", { name: "Hysteresis (mA)" }),
      ).toHaveValue("0");
      await expect(start).toBeDisabled();
      await currentLimit.fill("250");
      await expect(start).toBeEnabled();
      await monitored.click();
      await page.getByRole("option", { name: "voltage", exact: true }).click();
      await expect(threshold).toHaveValue("");
      await expect(start).toBeDisabled();
      await threshold.fill("0.3");
      await hysteresis.fill("0.1");
      const recovery = chart.getByText(
        low ? /Recovery ≥ 0\.4 V/ : /Recovery ≤ 0\.2 V/,
      );
      await expect(recovery).toBeVisible();
      await recovery.screenshot({
        path: info.outputPath(low ? "recovery-low.png" : "recovery-high.png"),
      });
      await threshold.fill("10");
      await hysteresis.fill("3");
      await chart
        .getByRole("spinbutton", { name: "Consecutive samples" })
        .fill("2");
    }
    if (direction === "high") {
      await expect(announcement).toHaveAttribute("aria-atomic", "true");
      await expect(announcement).toHaveText("");
      await announcement.evaluate((node) => {
        Reflect.set(window, "initialAlarmStatus", node);
      });
    }
    await chart
      .getByRole("button", { name: "Start sampling", exact: true })
      .click();
    await expect(cursor).toBeEnabled();
    await expect(previewTone).toHaveCount(0);
    if (direction === "high") {
      await expect(cursor).toHaveAttribute("aria-valuenow", "6000");
      await cursor.focus();
      const held = "Frame 6001 · voltage 6,000 V · current 26,767 mA";
      await expect(cursor).toHaveAttribute("aria-valuetext", held);
      await expect(alarms).toHaveCount(0);
      await releaseAlarm(3);
      await expect(countText).toHaveText("6,003 retained / 6,003 sampled");
      await expect(cursor).toBeFocused();
      await expect(cursor).toHaveAttribute("aria-valuenow", "6000");
      await expect(cursor).toHaveAttribute("aria-valuetext", held);
      await cursor.press("Tab");
      await expect(reveal).toBeFocused();
      await expect(cursor).toHaveAttribute("aria-valuenow", "6000");
      await expect(cursor).toHaveAttribute("aria-valuetext", held);
      await reveal.press("Tab");
      await expect(cursor).toHaveAttribute("aria-valuenow", "6002");
    }
    await chart
      .getByRole("button", { name: "Pause chart follow", exact: true })
      .click();
    await windowStart.fill("1");
    await expect(cursor).toHaveAttribute("aria-valuemin", "0");
    await cursor.press("Home");
    await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  }
  const alarms = alarmRegion.getByRole("listitem");
  await restartFromHistory("high");
  await expect(expired).toHaveCount(0);
  const exportAlarms = chart.getByRole("button", {
    name: "Export alarm events",
    exact: true,
  });
  await expect(alarms).toHaveCount(0);
  await expect(cursor).toBeFocused();
  const tone = [
    ["start", 880, 0],
    ["stop", 0.16],
  ];
  const audioCalls = () =>
    page.evaluate(() => Reflect.get(window, "alarmAudioCalls"));
  const notices = () =>
    page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts);
  await setWindowFocus(false);
  await page.evaluate(() => {
    window.workbenchFixture.backgroundRuleAlertResult = "submitted";
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(announcement).toHaveAttribute("aria-live", "off");
  // 暂停跟随时仍跨页判定连续超限。9、8 均在滞回区，不应提前恢复。
  await releaseAlarm(4);
  await expect(countText).toHaveText("6,006 retained / 6,006 sampled");
  await expect(alarms).toHaveCount(1);
  expect(await audioCalls()).toEqual([...tone, "close"]);
  await expect(
    chart.getByRole("checkbox", { name: /Play a tone/ }),
  ).toBeEnabled();
  await expect(alarms.first()).toContainText(/Alarm.*voltage.*\b12\b/);
  await expect(announcement).toHaveText("Alarm · voltage 12 V");
  await expect(announcement).toHaveAttribute("aria-live", "off");
  const voltage = chart.getByRole("img", { name: "Live trace for voltage" });
  await expect(
    chart.getByText("Latest event · Alarm · Frame 6,004"),
  ).toBeVisible();
  await expect(voltage).not.toHaveClass(/text-destructive/);
  await expect(voltage.locator("circle")).toHaveCount(0);
  await expect(alarms.first()).toContainText("RX [24012, 24016) B");
  await expect(alarms.first().locator("time")).toHaveAttribute(
    "datetime",
    anchorEvent.time.receivedWallTime,
  );
  await expect(alarms.first()).toContainText(
    en["ruleTrigger.backgroundAlert.submitted"],
  );
  expect(await notices()).toEqual(["Alarm · voltage 12 V"]);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await setWindowFocus(true);
  await expect(announcement).toHaveAttribute("aria-live", "polite");
  await expect(announcement).toHaveText("Alarm · voltage 12 V");
  await expect(cursor).toBeFocused();
  await releaseAlarm(5);
  await expect(alarms).toHaveCount(2);
  await expect(announcement).toHaveText("Recovered · voltage 6 V");
  await expect(announcement).toHaveAttribute("aria-live", "polite");
  expect(
    await announcement.evaluate((node) => {
      const original = Reflect.get(window, "initialAlarmStatus");
      Reflect.deleteProperty(window, "initialAlarmStatus");
      Reflect.deleteProperty(document, "hasFocus");
      return node === original;
    }),
  ).toBe(true);
  await expect(cursor).toBeFocused();
  await expect(alarms.first()).toContainText(/Recovered.*voltage.*\b6\b/);
  await expect(alarms.last()).toContainText(/Alarm.*voltage.*\b12\b/);
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await expect(exportAlarms).toHaveAccessibleDescription(
    en["workbench.alarm.exportAll"],
  );
  await exportAlarms.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const report = await page.evaluate(
    () => window.workbenchFixture.savedTextExports[0]!,
  );
  expect(report.name).toMatch(/\.json$/);
  await expect(exportAlarms).toHaveAccessibleDescription(
    /Last save included 2 events through event #2/,
  );
  // 页面倒序，文件按发生顺序供离线复盘，保留原始 RX 的左闭右开范围。
  expect(await notices()).toEqual(["Alarm · voltage 12 V"]);
  const exported = JSON.parse(report.content);
  expect(exported.events[1]).not.toHaveProperty("trayNotification");
  expect(exported).toMatchObject({
    field: "voltage",
    total: 2,
    dropped: 0,
    events: [
      {
        index: 6003,
        trayNotification: "submitted",
        source: {
          hostId,
          instanceEpoch: anchorEvent.instanceEpoch,
          sessionId,
          sessionEpoch,
          configurationRevision: anchorEvent.configurationRevision,
          eventSeq: "6",
          time: { ...anchorEvent.time, sourceMonoNs: "6" },
        },
        active: true,
        value: 12,
        byteStart: "24012",
        byteEnd: "24016",
        eventStart: "6",
        eventEnd: "7",
      },
      {
        index: 6007,
        source: { eventSeq: "7", time: { sourceMonoNs: "7" } },
        active: false,
        value: 6,
        byteStart: "24028",
        byteEnd: "24032",
        eventStart: "7",
        eventEnd: "8",
      },
    ],
  });
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  // Move away before the worker replies. The late preview must not reclaim focus.
  await alarms
    .first()
    .getByRole("button")
    .evaluate((button) => {
      if (!(button instanceof HTMLButtonElement))
        throw new Error("Expected alarm button");
      button.focus();
      button.click();
      button.blur();
    });
  await expect(cursor).not.toHaveAttribute("aria-valuenow", "0");
  await expect(cursor).not.toBeFocused();
  const alarmLink = alarms.last().getByRole("button");
  await alarmLink.press("Enter");
  await expect(cursor).toHaveAttribute("aria-valuenow", "6003");
  await expect(cursor).toBeFocused();
  await expect(cursor).toHaveAttribute(
    "aria-valuetext",
    /^Frame 6004 · voltage 12 V/,
  );
  await expect(countText).toHaveAttribute("aria-live", "off");
  await page.keyboard.press("ArrowLeft");
  await expect(cursor).toHaveAttribute("aria-valuenow", "6002");
  await page.keyboard.press("ArrowRight");
  await expect(cursor).toHaveAttribute("aria-valuenow", "6003");
  await expect(voltage).not.toHaveClass(/text-destructive/);
  await expect(voltage.locator("circle")).toHaveCount(2);
  await expect(voltage.locator("circle title")).toHaveText([
    "Recovered · 6",
    "Alarm · 12",
  ]);
  await chart
    .getByRole("region", { name: "Alarm events" })
    .screenshot({ path: info.outputPath("alarm-history.png") });
  await windowStart.fill("1");
  await expect(cursor).toHaveAttribute("aria-valuemin", "0");
  await cursor.press("Home");
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await reveal.click();
  await expect(discard).toBeVisible();
  await page.evaluate(() => {
    Reflect.get(window, "liveChartRaw").revoke();
  });
  await expect(countText).toHaveText(
    "Live sampling stopped. Check source access.",
  );
  await expect(countText).toHaveAttribute("aria-live", "polite");
  await expect(chart.locator('svg[role="img"]')).toHaveCount(0);
  await expect(alarms).toHaveCount(0);
  await expect(exportAlarms).toHaveCount(0);
  await expect(chart.getByText(/Last save included/)).toHaveCount(0);
  await expect(
    chart.getByText(en["workbench.fieldChart.showReceiveBytes"], {
      exact: true,
    }),
  ).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await discard.click();
  await expect(dialog).toBeVisible();
  await expect(selected).toHaveCount(0);

  // 有效选区仍可交接，第二帧的字节跨两个接收事件。
  await restartFromHistory("low");
  await releaseAlarm(4);
  await expect(alarms).toHaveCount(1);
  await expect(alarms.first()).toContainText(/Alarm.*voltage.*\b9\b/);
  await alarms.first().getByRole("button").click();
  await expect(cursor).toHaveAttribute("aria-valuenow", "6003");
  await expect(voltage).toHaveClass(/text-destructive/);
  await expect(voltage.locator("circle")).toHaveCount(1);
  await windowStart.fill("1");
  await expect(cursor).toHaveAttribute("aria-valuemin", "0");
  await cursor.press("Home");
  await expect(voltage).not.toHaveClass(/text-destructive/);
  await releaseAlarm(5);
  await expect(alarms).toHaveCount(2);
  await expect(alarms.first()).toContainText(/Recovered.*voltage.*\b14\b/);
  // 只在试听和前台下限触发时播放，隐藏、恢复、再次进入前台均不补播。
  expect(await audioCalls()).toEqual([...tone, "close", "close", ...tone]);
  expect(await notices()).toEqual(["Alarm · voltage 12 V"]);
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await chart
    .getByRole("region", { name: "Alarm events" })
    .screenshot({ path: info.outputPath("alarm-low.png") });
  // 手动停止只保留上轮记录。修改下一轮草稿不得改写历史条件或恢复定位。
  await holdEnter(stopSampling, sampling);
  await expect(sampling).toHaveAccessibleDescription(
    en["workbench.alarm.expires"],
  );
  expect(await audioCalls()).toEqual([
    ...tone,
    "close",
    "close",
    ...tone,
    "close",
  ]);
  // 停止后保留本轮开关，用户可在下轮采样前关闭声音。
  const sound = chart.getByRole("checkbox", {
    name: en["workbench.alarm.sound"],
  });
  await expect(sound).toBeChecked();
  await sound.uncheck();
  const stopped = chart.getByText(en["workbench.alarm.stopped"], {
    exact: true,
  });
  await expect(stopped).toBeVisible();
  await expect(alarms).toHaveCount(2);
  await expect(alarmLink).toBeDisabled();
  await expect(alarms.first().getByRole("button")).toBeDisabled();
  await expect(exportAlarms).toBeEnabled();
  await expect(
    chart.getByRole("button", { name: en["workbench.alarm.clear"] }),
  ).toBeEnabled();
  await chart.getByRole("spinbutton", { name: "Low threshold (V)" }).fill("5");
  await expect(
    chart.getByText(
      "Low threshold 10 V · Hysteresis 3 V · Consecutive samples 2",
    ),
  ).toBeVisible();
  await exportAlarms.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(2);
  const stoppedReport = await page.evaluate(
    () => window.workbenchFixture.savedTextExports[1]!,
  );
  expect(JSON.parse(stoppedReport.content)).toMatchObject({
    field: "voltage",
    unit: "V",
    threshold: { field: "voltage", low: 10, hysteresis: 3, consecutive: 2 },
    total: 2,
    dropped: 0,
    events: [
      { index: 6003, active: true, value: 9 },
      { index: 6007, active: false, value: 14 },
    ],
  });
  await expect(exportAlarms).toHaveAccessibleDescription(
    /Last save included 2 events through event #2/,
  );
  await chart
    .getByRole("region", { name: "Alarm events" })
    .screenshot({ path: info.outputPath("alarm-stopped.png") });
  await chart.getByText("Live field chart", { exact: true }).click();
  await expect(stopped).toHaveCount(0);
  await restartFromHistory("low");
  await expect(alarms).toHaveCount(0);
  const plotTop = () =>
    chart.evaluate((el) => {
      const plot = el.querySelector("figure")!;
      const toolbar = el.querySelector("[role=status]:not([aria-label])")!;
      return (
        plot.getBoundingClientRect().top - toolbar.getBoundingClientRect().top
      );
    });
  const beforeEvents = await plotTop();
  await expect(exportAlarms).toHaveCount(0);
  await expect(chart.getByText(/Last save included/)).toHaveCount(0);
  await releaseAlarm(5);
  await expect(alarms).toHaveCount(2);
  await releaseAlarm(6);
  await expect(alarms).toHaveCount(32);
  await expect(
    chart.getByText("Latest event · Recovered · Frame 6,072"),
  ).toBeVisible();
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await expect(chart.getByText("Frame 1", { exact: true })).toBeVisible();
  await countText.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await dialog.screenshot({ path: info.outputPath("full-log.png") });
  expect(Math.abs((await plotTop()) - beforeEvents)).toBeLessThanOrEqual(1);
  await expect(
    chart.getByRole("img", { name: "Live trace for voltage" }),
  ).toBeInViewport({ ratio: 1 });
  await auditAccessibility(page, info, "live-alarm");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await cursor.press("ArrowRight");
  await expect(cursor).toHaveAttribute("aria-valuenow", "1");
  await expect(cursor).toHaveAttribute(
    "aria-valuetext",
    "Frame 2 · voltage 1 V · current 32,766 mA",
  );
  await expect(
    chart.getByText("Events [3, 5) · Bytes [4, 8)", { exact: true }),
  ).toBeVisible();
  await expect(
    chart.locator("figcaption", { hasText: "voltage" }).getByText("1", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    chart.locator("figcaption", { hasText: "current" }).getByText("32,766", {
      exact: true,
    }),
  ).toBeVisible();
  await reveal.click();
  await discard.click();
  await expect(dialog).toHaveCount(0);
  await expect(selected).toContainText("[4, 8)");
  await expect(selected.locator("code")).toHaveText("00 01 7F FE");
});
