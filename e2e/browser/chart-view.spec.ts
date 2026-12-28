import { expectGuardedEnter, holdEnter, repeatEnterAfterTab } from "./keyboard";
import { summaryKeys } from "./plugin-frame";
import { pasteLines } from "./automation-hex";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { checkDisplayScale } from "./display-scale";
import { build } from "esbuild";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";
import { session as fixtureSession } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { readFile } from "node:fs/promises";
import {
  buildOfflineChart,
  chartPage,
  shippedChart,
  unsignedChart,
} from "../../scripts/test-fixtures/chart-assets.mjs";
import type {
  DerivedReadResult,
  SessionSnapshot,
} from "@serial-workbench/contracts";

const shellOrigin = "https://chart-shell.example";
const assetOrigin = "https://chart-assets.example";
const identity = "b".repeat(43);

async function chartFixture(
  page: Page,
  load: typeof shippedChart = unsignedChart,
  options: { dark?: boolean; desktop?: boolean } = {},
) {
  const layout = options.desktop
    ? await readFile("src-tauri/src/node_view/shell.css", "utf8")
    : "";
  const [shell, fixturesText, assets] = await Promise.all([
    readFile("src-tauri/src/node_view/shell.js", "utf8"),
    readFile("packages/contracts/src/generated/fixtures.json", "utf8"),
    load(),
  ]);
  const fixtures = JSON.parse(fixturesText) as {
    valid: { name: string; value: unknown }[];
  };
  const session = fixtures.valid.find(({ name }) => name === "session-snapshot")
    ?.value as SessionSnapshot;
  const { html, css, script, parserId, parserVersion } = assets;
  if (!session || !script) throw new Error("Missing chart bootstrap data");
  const sample = (
    position: string,
    value: number | string,
  ): DerivedReadResult["samples"][number] => ({
    position,
    value,
    provenance: {
      sources: [
        {
          hostId: "host",
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
          eventStart: position,
          eventEnd: String(BigInt(position) + 1n),
          direction: "rx",
          byteStart: "0",
          byteEnd: "2",
        },
      ],
      parserId,
      parserVersion,
      configurationDigest: "0".repeat(64),
      quality: ["complete", "transformed"],
      unit: "V",
    },
  });
  const read = (
    previousPosition: string,
    after: string,
    samples: DerivedReadResult["samples"],
    hasMore = false,
  ) => ({
    derived: {
      previousPosition,
      after,
      reply: {
        ok: true,
        result: {
          kind: "stream_derived_read",
          value: {
            operationId: "chart-operation",
            instanceEpoch: "1",
            samples,
            nextPosition: samples.at(-1)!.position,
            hasMore,
          },
        },
      },
    },
  });
  const payloads: (
    { snapshot: SessionSnapshot } | { error: string } | ReturnType<typeof read>
  )[] = [{ snapshot: session }];
  let pulled = 0;
  await page.route(`${shellOrigin}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/shell.js")
      return route.fulfill({
        contentType: "application/javascript; charset=utf-8",
        body: shell,
      });
    if (path === "/stop.js")
      return route.fulfill({ contentType: "application/javascript", body: "" });
    if (path === "/next.js") {
      const payload = payloads.shift() ?? null;
      pulled++;
      return route.fulfill({
        contentType: "application/javascript",
        body: `globalThis.swbViewReceive(${JSON.stringify(payload)});`,
      });
    }
    return route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Plugin view</title><style>${layout}</style>
      <script defer src="shell.js"></script><body data-frame="${identity}"${load === shippedChart ? " data-chart-scale" : ""}><p role="status"></p><template>
      <iframe sandbox="allow-scripts" title="Plugin view" style="${options.desktop ? "" : "width:760px;height:430px;border:0"}" data-src="${assetOrigin}/index.html#${identity}.en.${options.dark ? "dark" : "light"}.locale"></iframe>
      </template></body></html>`,
    });
  });
  await page.route(`${assetOrigin}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = {
      "content-security-policy": `sandbox allow-scripts; default-src 'none'; script-src ${assetOrigin}; style-src ${assetOrigin}`,
    };
    if (path === "/index.html")
      return route.fulfill({ headers, contentType: "text/html", body: html });
    if (path === "/view.css")
      return route.fulfill({ headers, contentType: "text/css", body: css });
    if (path === "/view.js")
      return route.fulfill({
        headers,
        contentType: "application/javascript",
        body: script,
      });
    return route.fulfill({ status: 404 });
  });
  const open = async () => {
    await page.goto(`${shellOrigin}/index.html`);
    return page.frameLocator('iframe[title="Plugin view"]');
  };
  return { session, sample, read, payloads, open, pulls: () => pulled };
}

async function deliverLate(page: Page, late: unknown) {
  await page.evaluate((payload) => {
    const shell: object = window;
    if (
      !("swbViewReceive" in shell) ||
      typeof shell.swbViewReceive !== "function"
    )
      throw Error("Missing chart delivery");
    shell.swbViewReceive(JSON.parse(payload));
    document.dispatchEvent(new Event("visibilitychange"));
  }, JSON.stringify(late));
}

async function switchToChinese(page: Page) {
  await page.evaluate(() => {
    const shellWindow: object = window;
    if (
      !("swbViewSetLocale" in shellWindow) ||
      typeof shellWindow.swbViewSetLocale !== "function"
    )
      throw new Error("Missing chart locale bridge");
    shellWindow.swbViewSetLocale("zh-CN");
  });
}

async function holdPlot(plot: Locator) {
  // 先让初始尺寸稳定，再仅控制隔离图表的绘制时机。仍由真实壳逐页等待确认。
  return plot.evaluateHandle(async (canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Missing plot");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing plot context");
    await document.fonts.ready;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
    const frames = new Map<number, FrameRequestCallback>();
    let next = 0;
    window.requestAnimationFrame = (callback) => {
      frames.set(++next, callback);
      return next;
    };
    window.cancelAnimationFrame = (id) => {
      frames.delete(id);
    };
    let points = 0;
    const arc = context.arc.bind(context);
    context.arc = (...args) => {
      points++;
      arc(...args);
    };
    let resets = 0;
    const observer = new MutationObserver((entries) => {
      resets += entries.length;
    });
    observer.observe(canvas, { attributeFilter: ["width", "height"] });
    return {
      read: () => ({ pending: frames.size, points, resets }),
      flush() {
        // 在不会有折线的左上角标记旧帧，检查复用时完整清屏。
        context.fillRect(0, 0, 4, 4);
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback(performance.now());
        return context.getImageData(0, 0, 1, 1).data[3];
      },
      close() {
        window.dispatchEvent(new Event("pagehide"));
        observer.disconnect();
      },
    };
  });
}

for (const load of [shippedChart, unsignedChart]) {
  test(`idle chart follows display density changes at fixed layout size (${load.name})`, async ({
    page,
  }) => {
    const { sample, read, payloads, open } = await chartFixture(page, load);
    const view = await open();
    const plot = view.locator("#plot");
    await expect(plot).toBeVisible();
    payloads.push(read("0", "0", [sample("1", 0.5), sample("2", 1.25)]));
    const rows = view.locator("#values tr");
    await expect(rows).toHaveText(["10.5", "21.25"]);
    const layout = await plot.evaluate((node) => [
      node.clientWidth,
      node.clientHeight,
    ]);
    const pixels = () =>
      plot.evaluate((node) => {
        if (!(node instanceof HTMLCanvasElement))
          throw new Error("Missing plot");
        const { width, height } = node.getBoundingClientRect();
        return {
          ratio: devicePixelRatio,
          layout: [node.clientWidth, node.clientHeight],
          correct:
            node.width === Math.ceil(width * devicePixelRatio) &&
            node.height === Math.ceil(height * devicePixelRatio),
        };
      });
    await expect.poll(pixels).toMatchObject({ correct: true });
    await checkDisplayScale(page, [1.25, 2, 1], async (ratio) => {
      await expect.poll(pixels).toEqual({ ratio, layout, correct: true });
      if (ratio === 2)
        await plot.screenshot({
          path: test.info().outputPath("chart-2x.png"),
        });
      await expect(rows).toHaveText(["10.5", "21.25"]);
    });
  });

  test(`hidden and closed charts release the display density check (${load.name})`, async ({
    page,
  }) => {
    const { open } = await chartFixture(page, load);
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1000);
    const view = await open();
    const plot = view.locator("#plot");
    await expect(plot).toBeVisible();
    await page.clock.runFor(100);
    const owner = load === shippedChart ? page.locator("body") : plot;
    const probe = await owner.evaluateHandle(() => {
      let reads = 0;
      const scale = devicePixelRatio;
      Object.defineProperty(window, "devicePixelRatio", {
        get() {
          reads++;
          return scale;
        },
      });
      return {
        reads: () => reads,
        hide(value: boolean) {
          Object.defineProperty(document, "hidden", {
            value,
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        },
        close() {
          window.dispatchEvent(new Event("pagehide"));
        },
      };
    });
    await probe.evaluate((p) => p.hide(true));
    await page.clock.runFor(2100);
    expect(await probe.evaluate((p) => p.reads())).toBe(0);
    await probe.evaluate((p) => p.hide(false));
    await page.clock.runFor(1100);
    const visible = await probe.evaluate((p) => p.reads());
    expect(visible).toBeGreaterThan(0);
    await probe.evaluate((p) => {
      p.close();
      p.hide(false);
    });
    await page.clock.runFor(2100);
    expect(await probe.evaluate((p) => p.reads())).toBe(visible);
    await probe.dispose();
  });
}

for (const load of [shippedChart, unsignedChart]) {
  test(`host keeps chart disclosures separate in ${load.name}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 600 });
    const { sample, read, open, payloads } = await chartFixture(page, load, {
      desktop: true,
    });
    payloads.push(read("0", "0", [sample("1", 12), sample("2", 24)]));
    await page.addInitScript({ path: summaryKeys });
    const view = await open();
    const samples = view.locator("#samples");
    const stats = view.locator("#statistics-label");
    const panels = view.locator("details[open]");
    await expect(view.locator("#values tr")).toHaveCount(2);
    await repeatEnterAfterTab(page, samples, stats);
    await expect(panels).toHaveCount(1);
    await expect(view.locator("#values")).toBeVisible();
    await expect(stats).toBeFocused();
    await page.screenshot({ path: info.outputPath("chart-host-held.png") });
    await expectGuardedEnter(stats);
    await stats.press("Space");
    await expect(panels).toHaveCount(2);
    await holdEnter(page, stats);
    await expect(panels).toHaveCount(1);
    await samples.click();
    await expect(panels).toHaveCount(0);
  });
}

test("chart disclosures need a fresh activation after pausing", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 600 });
  const { sample, read, open, payloads } = await chartFixture(
    page,
    unsignedChart,
    { desktop: true },
  );
  payloads.push(read("0", "0", [sample("1", 12), sample("2", 24)]));
  const view = await open();
  const samples = view.locator("#samples");
  const stats = view.locator("#statistics-label");
  const openPanels = view.locator("details[open]");
  await expect(view.locator("#values tr")).toHaveCount(2);
  await repeatEnterAfterTab(page, view.locator("#follow"), samples);
  await expect(openPanels).toHaveCount(0);
  await repeatEnterAfterTab(page, samples, stats);
  await expect(openPanels).toHaveCount(1);
  await expect(view.locator("#values")).toBeVisible();
  await samples.press("Space");
  await page.keyboard.press("Tab");
  await expect(openPanels).toHaveCount(0);
  await expect(stats).toBeFocused();
  await page.screenshot({ path: info.outputPath("chart-held.png") });
  await switchToChinese(page);
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  for (const title of [samples, stats]) {
    await expectGuardedEnter(title);
    await holdEnter(page, title);
    await expect(openPanels).toHaveCount(1);
    await expect(title).toBeFocused();
    await title.press("Space");
    await expect(openPanels).toHaveCount(0);
  }
  await expect(view.locator("#cursor")).toBeEnabled();
});

test("a paused chart keeps the same sample, statistics channel and gap scope when regrouped", async ({
  page,
}, info) => {
  const { sample, read, open, payloads, pulls, session } = await chartFixture(
    page,
    unsignedChart,
    { dark: true },
  );
  payloads.push(
    read(
      "0",
      "0",
      [1, 2, 3, 4].map((i) => sample(String(i), i)),
    ),
  );
  const view = await open();
  const frame = page.locator("iframe");
  await frame.evaluate((e) => {
    e.style.width = "340px";
    e.style.height = "550px";
  });
  const channels = view.locator("#channels");
  const follow = view.locator("#follow");
  const cursor = view.locator("#cursor");
  const stats = view.locator("#channel-stats");
  const readout = view.locator("#readout");
  await expect(view.locator("#source")).toContainText(
    session.sessionId + " @ " + session.sessionEpoch,
  );
  await expect(follow).toBeEnabled();
  await follow.focus();
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(readout).toHaveText(/#4 /);
  await channels.selectOption("2");
  await expect(view.locator("#scope")).toHaveText("Paused · Cycles 1–2");
  await expect(readout.locator("[data-anchor]")).toContainText("CH2 #4");
  await expect(cursor).toHaveAccessibleName("Sample cursor");
  await expect(cursor).toHaveAttribute("aria-valuetext", /CH1 #3.*CH2 #4/);
  await expect(view.locator("#plot")).toBeInViewport({ ratio: 1 });
  await frame.screenshot({ path: info.outputPath("paused-narrow.png") });
  await view.locator("#statistics-label").click();
  await stats.selectOption("1");
  await channels.selectOption("3");
  await expect(stats).toHaveValue("1");
  await expect(view.locator("#statistics dd").first()).toHaveText("2 V");
  await channels.selectOption("1");
  await expect(readout).toContainText("#4 · 4 V");
  await channels.selectOption("2");
  await cursor.press("Home");
  await channels.selectOption("1");
  await expect(readout).toContainText("#2 · 2 V");
  const n = pulls();
  payloads.push(read("4", "6", [sample("7", 7)]));
  await expect.poll(pulls).toBeGreaterThanOrEqual(n + 2);
  await switchToChinese(page);
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(view.getByRole("status")).toHaveText("4 个样本");
  await expect(view.locator("#statistics dd").last()).toHaveText("0 / 4 (0%)");
  await expect(view.locator("#scope")).toHaveText("已暂停 · 序号 1–4");
  await expect(readout).toContainText("#2 · 2 V");
  await follow.click();
  await expect(cursor).toBeDisabled();
  await expect(view.getByRole("status")).toHaveText(
    "5 个样本 · 早期数据已过期",
  );
  await expect(view.locator("#statistics dd").last()).toContainText("2 / 7");
  payloads.push(
    read(
      "7",
      "7",
      Array.from({ length: 128 }, (_, i) => sample(String(i + 8), i)),
    ),
  );
  await expect(view.getByRole("status")).toHaveText("128 个样本");
  await expect(view.locator("#statistics dd").last()).toHaveText(
    "0 / 128 (0%)",
  );
  await view.locator("#samples").click();
  await expect(view.locator("#statistics-label")).toBeVisible();
  expect(
    await view
      .locator("#values")
      .evaluate((el) => el.closest("details")!.clientHeight),
  ).toBeLessThan(270);
  expect(
    await view.locator("html").evaluate((el) => el.scrollWidth),
  ).toBeLessThanOrEqual(340);
});

for (const load of [shippedChart, unsignedChart]) {
  test(
    "chart disconnect removes old values and reopening uses a new snapshot (" +
      load.name +
      ")",
    async ({ page }, info) => {
      await page.setViewportSize({ width: 520, height: 470 });
      const { open, session, read, sample, payloads } = await chartFixture(
        page,
        load,
        { desktop: true },
      );
      payloads.push(read("0", "0", [sample("1", 0.000001)]));
      const view = await open();
      const precision = page.locator("#chart-precision");
      await expect(view.locator("#values td").last()).toHaveText(
        load === shippedChart ? "0" : "0.000001",
      );
      if (load === shippedChart) {
        await expect(precision).toHaveText(en["plugins.chartPrecision"]);
        await switchToChinese(page);
        await expect(precision).toContainText("微伏级读数");
        await view.locator("#samples").click();
        await expect(precision).toBeInViewport({ ratio: 1 });
        await page.screenshot({
          path: info.outputPath("shipped-precision.png"),
        });
      } else await expect(precision).toHaveCount(0);
      const stopped = page.waitForRequest("**/stop.js?CONNECTION");
      await page.route(shellOrigin + "/next.js", (route) => route.abort(), {
        times: 1,
      });
      await stopped;
      await expect(page.locator("iframe")).toHaveCount(0);
      await expect(precision).toHaveCount(0);
      await switchToChinese(page);
      const stoppedStatus = page.getByRole("status");
      await expect(stoppedStatus.locator("code")).toHaveText("CONNECTION");
      await expect(stoppedStatus).toContainText("视图与工作台的连接已中断");
      await expect(stoppedStatus).toContainText(
        "请关闭此窗口，再从工作台重新打开视图。",
      );
      payloads.push({ snapshot: session }, read("0", "0", [sample("1", 42)]));
      await page.reload();
      await expect(view.locator("#values tr")).toHaveText(["142"]);
    },
  );
}

for (const [error, title, localized] of [
  ["VIEW_CLOSED", "The workbench closed this view.", "工作台已结束此视图"],
  ["FUTURE_VIEW_ERROR", "Plugin view stopped.", "插件视图已停止"],
] as const) {
  test(
    "plugin shell explains " +
      error +
      " and preserves the code across locale changes",
    async ({ page }) => {
      const { open, payloads } = await chartFixture(page, shippedChart, {
        desktop: true,
      });
      payloads.push({ error });
      await open();
      const status = page.getByRole("status");
      await expect(status.locator("strong")).toHaveText(title);
      await expect(status.locator("code")).toHaveText(error);
      await expect(page.locator("iframe, #chart-precision")).toHaveCount(0);
      await switchToChinese(page);
      await expect(status.locator("strong")).toHaveText(localized);
      await expect(status.locator("code")).toHaveText(error);
    },
  );
}

for (const [step, code, reason] of [
  ["page", "FRAME_UNAVAILABLE", "等待插件页面就绪超时"],
  ["session", "SESSION_TIMEOUT", "等待工作台返回会话信息超时"],
  ["early stop", "STOPPED_BEFORE_SESSION", "插件在收到会话信息前已停止"],
  ["batch", "UNACKNOWLEDGED", "插件确认数据超时，读取已停止"],
] as const) {
  test(
    "plugin window waits for " + step + " without exposing an unready view",
    async ({ page }, info) => {
      await page.clock.install();
      await page.setViewportSize({ width: 335, height: 204 });
      let requests = 0;
      const stops: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname === "/stop.js") stops.push(url.search);
        if (url.pathname === "/next.js") requests++;
      });
      const { open, read, sample, payloads, session } = await chartFixture(
        page,
        () => ({
          ...unsignedChart(),
          script:
            step === "page"
              ? "/* no handshake */"
              : `
          const frameId = location.hash.slice(1).split(".")[0];
          const channel = new MessageChannel();
          channel.port1.onmessage = ({ data }) => {
            if (data.reply) document.querySelector("#status").textContent = "Data received";
          };
          parent.postMessage(frameId, "*", [channel.port2]);
      `,
        }),
        { desktop: true },
      );
      if (step === "batch") payloads.push(read("0", "0", [sample("1", 42)]));
      else if (step !== "page")
        await page.route(shellOrigin + "/next.js", (route) =>
          route.fulfill({
            contentType: "application/javascript",
            body: "/* delayed reply */",
          }),
        );
      const requested =
        step === "session" || step === "early stop"
          ? page.waitForRequest(shellOrigin + "/next.js")
          : undefined;
      const view = await open();
      await requested;
      const status = page.getByRole("status");
      if (step === "batch") {
        await expect(view.getByRole("status")).toHaveText("Data received");
        await view.locator("#samples").focus();
      } else if (step === "early stop") {
        await view.locator("html").evaluate(() =>
          parent.postMessage(
            {
              frameId: location.hash.slice(1).split(".")[0],
              kind: "viewStopped",
            },
            "*",
          ),
        );
      } else {
        await page.screenshot({
          path: info.outputPath("waiting-" + step + ".png"),
        });
        await expect(page.locator("iframe")).toBeHidden();
        await expect(status).toHaveText(
          step === "page" ? "Opening plugin view…" : "Checking the session…",
        );
        await page.keyboard.press("Tab");
        await expect(page.locator("iframe")).not.toBeFocused();
      }
      await switchToChinese(page);
      await page.clock.runFor(10500);
      await expect(status.locator("code")).toHaveText(code);
      await expect(status.locator("strong")).toHaveText(reason);
      await expect(page.locator("iframe")).toHaveCount(0);
      if (step === "batch") await expect(status).toBeFocused();
      await page.screenshot({
        path: info.outputPath("timeout-" + code + ".png"),
      });
      await deliverLate(page, { snapshot: session });
      await page.clock.runFor(10500);
      await expect(status.locator("code")).toHaveText(code);
      await expect.poll(() => stops).toEqual(["?" + code]);
      expect(requests).toBe(step === "page" ? 0 : step === "batch" ? 2 : 1);
    },
  );
}

test("chart counts stay quiet while only the focused view announces gaps", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  const status = view.getByRole("status");
  const notice = status.locator("[aria-live]");
  const channels = view.locator("#channels");
  await channels.focus();
  await expect(status).toHaveAttribute("aria-live", "off");
  await expect(notice).toHaveAttribute("aria-live", "polite");
  payloads.push(read("0", "0", [sample("1", 1)]));
  await expect(status).toHaveText("1 sample");
  await expect(notice).toBeEmpty();
  payloads.push(read("1", "2", [sample("3", 2)]));
  await expect(notice).toHaveText("Earlier data expired");
  await page.evaluate(() => {
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
  });
  await expect(notice).toHaveAttribute("aria-live", "off");
  payloads.push(read("3", "3", [sample("4", 3)]));
  await switchToChinese(page);
  await expect(status).toHaveText("3 个样本 · 早期数据已过期");
  await expect(notice).toHaveAttribute("aria-live", "off");
  await channels.focus();
  await expect(notice).toHaveAttribute("aria-live", "polite");
  await expect(notice).toHaveText("早期数据已过期");
});

test("derived pages advance while only the latest plot waits for a frame", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  const plot = view.locator("#plot");
  await expect(plot).toBeVisible();
  const probe = await holdPlot(plot);
  const readPlot = () => probe.evaluate((p) => p.read());
  payloads.push(
    read("0", "0", [sample("1", 0.5)]),
    read("1", "1", [sample("2", 1.25)]),
    read("2", "3", [sample("4", -2)]),
  );
  await expect(view.getByRole("status")).toContainText("3 samples");
  await expect(view.locator("#values tr")).toHaveText(["10.5", "21.25", "4-2"]);
  await expect(view.locator("#statistics dd").first()).toHaveText("-2 V");
  expect(await readPlot()).toEqual({ pending: 1, points: 0, resets: 0 });
  expect(await probe.evaluate((p) => p.flush())).toBe(0);
  expect(await readPlot()).toEqual({ pending: 0, points: 3, resets: 0 });
  payloads.push(read("4", "4", [sample("5", 3)]));
  await expect(view.getByRole("status")).toContainText("4 samples");
  expect(await readPlot()).toEqual({ pending: 1, points: 3, resets: 0 });
  expect(await probe.evaluate((p) => p.flush())).toBe(0);
  expect(await readPlot()).toEqual({ pending: 0, points: 7, resets: 0 });
  payloads.push(read("5", "5", [sample("6", 2)]));
  await expect(view.getByRole("status")).toContainText("5 samples");
  expect(await readPlot()).toEqual({ pending: 1, points: 7, resets: 0 });
  await probe.evaluate((p) => p.close());
  expect(await readPlot()).toEqual({ pending: 0, points: 7, resets: 0 });
  await probe.dispose();
});

test("chart batches a sustained feed and only updates coverage for invalid pages", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  const plot = view.locator("#plot");
  await expect(plot).toBeVisible();
  const probe = await holdPlot(plot);
  const rows = view.locator("#values tr");
  const stats = view.locator("#statistics dd");
  let position = 0;
  const feed = (valid: boolean, hasMore = true) => {
    const previous = String(position);
    const samples = Array.from({ length: 32 }, () => {
      position++;
      return sample(String(position), valid ? position % 10 : "invalid");
    });
    payloads.push(read(previous, previous, samples, hasMore));
  };
  for (let frame = 1; frame <= 8; frame++) {
    for (let batch = 0; batch < 4; batch++) feed(true);
    await expect(rows.last().locator("td").first()).toHaveText(
      String(position),
    );
    await expect(rows.first().locator("td").first()).toHaveText(
      String(position - 127),
    );
    await expect(rows).toHaveCount(128);
    await expect(stats.last()).toHaveText("0 / 128 (0%)");
    expect(await probe.evaluate((p) => p.read())).toEqual({
      pending: 1,
      points: (frame - 1) * 128,
      resets: 0,
    });
    await probe.evaluate((p) => p.flush());
  }
  const last = position;
  feed(false);
  await expect(stats.last()).toHaveText("32 / 160 (20%)");
  await expect(rows.last().locator("td").first()).toHaveText(String(last));
  expect(await probe.evaluate((p) => p.read())).toEqual({
    pending: 0,
    points: 1024,
    resets: 0,
  });
  feed(true);
  const restored = position;
  // 无效页不能撤掉前一页尚未执行的有效绘制。
  feed(false, false);
  await expect(rows.last().locator("td").first()).toHaveText(String(restored));
  await expect(stats.last()).toHaveText("64 / 192 (33.33%)");
  expect(await probe.evaluate((p) => p.read())).toEqual({
    pending: 1,
    points: 1024,
    resets: 0,
  });
  await probe.evaluate((p) => p.flush());
  expect(await probe.evaluate((p) => p.read())).toEqual({
    pending: 0,
    points: 1152,
    resets: 0,
  });
  await probe.dispose();
});

test("one deferred draw reflects eviction, gaps and locale across three acknowledged pages", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  const plot = view.locator("#plot");
  await expect(plot).toBeVisible();
  const probe = await holdPlot(plot);
  const path = await recordPlot(plot);
  const samples = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      sample(String(first + i), first + i),
    );
  payloads.push(
    read("0", "0", samples(1, 64)),
    read("64", "64", samples(65, 64)),
    read("128", "129", samples(130, 2)),
  );
  const rows = view.locator("#values tr");
  await expect(rows.last()).toHaveText("131131");
  await switchToChinese(page);
  await expect(view.getByRole("status")).toContainText("128 个样本");
  await expect(rows).toHaveCount(128);
  await expect(rows.first()).toHaveText("33");
  await expect(view.locator("#statistics dd").first()).toHaveText("3 V");
  await expect(view.locator("#statistics")).toContainText("1 / 129 (0.78%)");
  expect(await probe.evaluate((p) => p.read())).toMatchObject({
    pending: 1,
    points: 0,
  });
  await probe.evaluate((p) => p.flush());
  expect(await probe.evaluate((p) => p.read())).toMatchObject({
    pending: 0,
    points: 128,
  });
  const starts = await path.evaluate((commands) =>
    commands.slice(-128).flatMap((point, i) => (point.start ? [i] : [])),
  );
  expect(starts).toEqual([0, 126]);
  await path.dispose();
  await probe.dispose();
});

for (const failure of [
  "locale",
  "page",
  "async locale",
  "async session",
] as const) {
  test(`SDK retires an idle or unacknowledged reader on ${failure} callback failure`, async ({
    page,
  }) => {
    // 第三方视图仅显示错误，不主动请求停止。
    const bundle = await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
          import { connectDerivedView } from "@serial-workbench/plugin-sdk/web";
          const failure = ${JSON.stringify(failure)};
          let rejectSession;
          connectDerivedView({
            onSession(snapshot) {
              document.body.dataset.lease = snapshot.lease.kind;
              if (failure === "async session") return Promise.reject(new Error(failure));
              if (failure === "async locale") return new Promise((_, reject) => { rejectSession = reject; });
            },
            onLocale() {
              if (failure === "async locale") return Promise.reject(new Error(failure));
              throw new Error("locale");
            },
            async onPage() { throw new Error("page"); },
            onError(error) {
              document.body.textContent = error.message;
              rejectSession?.(new Error("late session error"));
            },
          });
        `,
      },
      bundle: true,
      write: false,
      format: "iife",
    });
    const { session, open, pulls, payloads, sample, read } = await chartFixture(
      page,
      () => ({
        ...unsignedChart(),
        script: bundle.outputFiles[0]!.text,
      }),
    );
    session.lease = {
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
      leaseId: "trial",
      actorId: "workbench",
      ownerOperationId: "trial-operation",
      kind: "configuration_trial",
      state: "active",
      executionMode: "interactive",
      expiresAtMonoNs: "1000000000",
    };
    await page.clock.install();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const stops: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/stop.js") stops.push(url.search);
    });
    const view = await open();
    await expect(view.locator("body")).toHaveAttribute(
      "data-lease",
      "configuration_trial",
    );
    if (failure !== "async session") {
      await expect.poll(pulls).toBeGreaterThan(1);
      if (failure === "page") payloads.push(read("0", "0", [sample("1", 42)]));
      else await switchToChinese(page);
    }
    await expect(view.locator("body")).toHaveText(failure, { timeout: 3000 });
    await expect
      .poll(() => stops, { timeout: 3000 })
      .toEqual(["?VIEW_STOPPED"]);
    const before = pulls();
    await page.clock.runFor(10500);
    expect(pulls()).toBe(before);
    expect(stops).toEqual(["?VIEW_STOPPED"]);
    await expect(view.locator("body")).toHaveText(failure);
    expect(errors).toEqual([]);
  });
}

test("closing only the chart frame retires the shell and ignores a late page", async ({
  page,
}) => {
  const { sample, read, payloads, open, pulls } = await chartFixture(page);
  await page.clock.install();
  const view = await open();
  const plot = view.locator("#plot");
  await expect(plot).toBeVisible();
  const probe = await holdPlot(plot);
  payloads.push(
    read(
      "0",
      "0",
      Array.from({ length: 128 }, (_, i) => sample(String(i + 1), i)),
    ),
  );
  await expect(view.locator("#values tr")).toHaveCount(128);
  await expect(view.getByRole("status")).toContainText("128 samples");
  expect(await probe.evaluate((p) => p.read())).toMatchObject({
    pending: 1,
    points: 0,
  });
  const stopped = page.waitForRequest("**/stop.js?VIEW_STOPPED", {
    timeout: 3000,
  });
  await probe.evaluate((p) => p.close());
  await stopped;
  const before = pulls();
  const late = read("128", "128", [sample("129", 42)]);
  await deliverLate(page, late);
  await page.clock.runFor(10500);
  await expect(view.getByRole("status")).toHaveText("Chart reading stopped");
  await expect(view.locator("#values tr").last().locator("td")).toHaveText([
    "128",
    "127",
  ]);
  expect(await probe.evaluate((p) => p.read())).toEqual({
    pending: 0,
    points: 0,
    resets: 0,
  });
  expect(pulls()).toBe(before);
  await probe.dispose();
});

test("a failed deferred draw stops the chart reader", async ({ page }) => {
  const { sample, read, payloads, open, pulls } = await chartFixture(page);
  await page.clock.install();
  const view = await open();
  const stopped = page.waitForRequest("**/stop.js?VIEW_STOPPED");
  await view.locator("#plot").evaluate((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Missing plot");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing plot context");
    context.arc = () => {
      throw new Error("Plot failed");
    };
  });
  payloads.push(read("0", "0", [sample("1", 2)]));
  await expect(view.getByRole("status").locator("[aria-live]")).toHaveText(
    "Chart reading stopped",
  );
  await stopped;
  await expect(view.locator("#scope")).toContainText("reopen the chart");
  await expect(view.locator("#follow")).toBeDisabled();
  const count = pulls();
  await page.clock.runFor(500);
  expect(pulls()).toBe(count);
  await expect(view.locator("#values tr")).toHaveText(["12"]);
});

test("chart renders only retained samples and marks expired positions in the isolated view", async ({
  page,
}, info) => {
  const { sample, read, payloads, open, pulls } = await chartFixture(page);
  payloads.push(
    read("0", "2", [sample("3", 1.25)]),
    read("3", "4", [sample("5", -2)]),
    read("5", "5", [sample("6", "invalid")]),
  );
  const view = await open();
  await expect(view.getByRole("status")).toHaveText(
    /2 samples.*Earlier data expired/,
  );
  expect(await view.locator("html").evaluate(() => globalThis.origin)).toBe(
    "null",
  );
  await expect(
    view.getByRole("img", { name: "Voltage by sample position" }),
  ).toBeVisible();
  await view.getByText("Sample values").click();
  await expect(view.locator("tbody tr")).toHaveText(["31.25", "5-2"]);
  await view.getByText("Statistics", { exact: true }).click();
  await expect(view.getByText("4 / 6 (66.67%)", { exact: true })).toBeVisible();
  await expect(view.getByText("1.0875 V", { exact: true })).toBeVisible();
  await expect.poll(pulls).toBeGreaterThanOrEqual(5);
  await page.screenshot({ path: info.outputPath("voltage-trace.png") });

  // 选中仍在窗口内的最小值。后续跨页淘汰其他点，不应打断复制。
  const minimum = view.locator("#statistics dd").first();
  await expect(minimum).toHaveText("-2 V");
  await minimum.evaluate((element) => {
    const selection = document.getSelection();
    if (!selection) throw new Error("Expected selectable statistics");
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const selected = () =>
    minimum.evaluate(() => document.getSelection()?.toString());
  expect(await selected()).toBe("-2 V");

  payloads.push(
    read(
      "6",
      "6",
      Array.from({ length: 64 }, (_, index) =>
        sample(String(index + 7), index),
      ),
    ),
    read(
      "70",
      "70",
      Array.from({ length: 63 }, (_, index) =>
        sample(String(index + 71), index + 64),
      ),
    ),
  );
  await expect(view.getByRole("status")).toContainText("128 samples");
  await expect(
    view.getByText("1 / 129 (0.78%)", { exact: true }),
  ).toBeVisible();
  await expect(view.locator("tbody tr").first()).toHaveText("5-2");
  await expect(minimum).toHaveText("-2 V");
  expect(await selected()).toBe("-2 V");

  await switchToChinese(page);
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(view.getByText("最小值", { exact: true })).toBeVisible();
  await expect(minimum).toHaveText("-2 V");
  await expect(
    view.getByText("1 / 129 (0.78%)", { exact: true }),
  ).toBeVisible();
  await expect(view.getByRole("status")).toContainText("128 个样本");

  // 最小值本身被淘汰后，统计、缺点率和表格都应按新窗口更新。
  payloads.push(read("133", "133", [sample("134", 127)]));
  await expect(minimum).toHaveText("0 V");
  await expect(view.locator("tbody tr")).toHaveCount(128);
  await expect(view.locator("tbody tr").first()).toHaveText("70");
  await expect(view.locator("tbody tr").last()).toHaveText("134127");
  await expect(view.getByText("0 / 128 (0%)", { exact: true })).toBeVisible();
});

async function recordPlot(plot: Locator) {
  // 记录实际路径，每次重绘只取最后一组样本，排除先画的网格。
  return plot.evaluateHandle((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Missing plot");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing plot context");
    const commands: { x: number; y: number; start: boolean }[] = [];
    const move = context.moveTo.bind(context);
    const line = context.lineTo.bind(context);
    context.moveTo = (x, y) => {
      commands.push({ x, y, start: true });
      move(x, y);
    };
    context.lineTo = (x, y) => {
      commands.push({ x, y, start: false });
      line(x, y);
    };
    return commands;
  });
}

for (const load of [shippedChart, unsignedChart]) {
  const candidate = load === unsignedChart;
  test(`${candidate ? "candidate" : "shipped"} chart resumes one idle poll after a brief hide`, async ({
    page,
  }) => {
    const { sample, read, payloads, open, pulls } = await chartFixture(
      page,
      load,
    );
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1000);
    const view = await open();
    const visibility = async (hidden: boolean) =>
      page.evaluate((value) => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    const idle = async (count: number) => {
      await expect.poll(pulls).toBe(count);
      await expect(page.locator('script[src="next.js"]')).toHaveCount(0);
    };
    await idle(2);
    await visibility(true);
    await page.clock.runFor(40);
    expect(pulls()).toBe(2);
    await visibility(false);
    await idle(3);
    payloads.push(read("0", "0", [sample("1", 1)]));
    // 旧定时器在 100ms 到期，恢复后的唯一轮询应在 140ms 到期。
    await page.clock.runFor(60);
    expect(pulls()).toBe(3);
    await expect(page.locator('script[src="next.js"]')).toHaveCount(0);
    await page.clock.runFor(40);
    await expect(view.locator("#values tr")).toHaveCount(1);
    await idle(5);
    await visibility(true);
    await page.clock.runFor(500);
    expect(pulls()).toBe(5);
    await visibility(false);
    await idle(6);
    // 子页已经显示第二页，但壳尚未收到确认。恢复可见不能越过该确认。
    const ack = await view.locator("#plot").evaluateHandle(() => {
      const send = MessagePort.prototype.postMessage;
      let release: (() => void) | undefined;
      MessagePort.prototype.postMessage = function (
        this: MessagePort,
        value: unknown,
      ) {
        if (value !== "2") return send.call(this, value, {});
        MessagePort.prototype.postMessage = send;
        release = () => send.call(this, value, {});
      };
      return () => {
        if (!release) throw Error("Expected the second chart acknowledgement");
        release();
      };
    });
    payloads.push(
      read("1", "1", [sample("2", 2)], true),
      read("2", "2", [sample("3", 3)]),
    );
    await page.clock.runFor(100);
    await expect(view.locator("#values tr")).toHaveCount(2);
    await visibility(true);
    await visibility(false);
    await page.clock.runFor(500);
    expect(pulls()).toBe(7);
    await ack.evaluate((release) => release());
    await ack.dispose();
    await expect(view.locator("#values tr")).toHaveCount(3);
    await idle(9);
  });
  for (const expired of [false, true]) {
    test(`${candidate ? "candidate" : "shipped"} chart renders parser output across three pages${expired ? " with an expired sample" : ""}`, async ({
      page,
    }) => {
      const { session, read, payloads, open, pulls } = await chartFixture(
        page,
        load,
      );
      const { samples } = await chartPage(session);
      const view = await open();
      const plot = view.locator("#plot");
      await expect(plot).toBeVisible();
      const probe = candidate ? await holdPlot(plot) : undefined;
      const path = await recordPlot(plot);
      // 原始 RX 连续。仅模拟派生位置 2 在首批确认后过期。
      payloads.push(
        read("0", "0", samples.slice(0, 1), true),
        read("1", expired ? "2" : "1", samples.slice(expired ? 2 : 1, 3), true),
        read("3", "3", samples.slice(3)),
      );
      const values = view.locator("#values tr td:last-child");
      // 封存版表格最多五位小数，候选保留微伏。两版统计均使用原值。
      const expected = [
        "12.5",
        ...(expired ? [] : ["-0.25"]),
        ...(candidate ? ["0.000001", "-0.000002"] : ["0", "-0"]),
      ];
      await expect(values).toHaveText(expected);
      await expect(view.locator("#values tr td:first-child")).toHaveText(
        expired ? ["1", "3", "4"] : ["1", "2", "3", "4"],
      );
      const delivered = pulls();
      await expect.poll(pulls).toBeGreaterThan(delivered);
      const stats = view.locator("#statistics dd");
      await expect(stats.first()).toHaveText(
        expired ? "-0.000002 V" : "-0.25 V",
      );
      await expect(stats.last()).toHaveText(
        expired ? "1 / 4 (25%)" : "0 / 4 (0%)",
      );
      await switchToChinese(page);
      await expect(view.locator("#statistics dt").last()).toHaveText("缺点");
      await expect(values).toHaveText(expected);
      if (probe) {
        expect(await probe.evaluate((p) => p.read())).toMatchObject({
          pending: 1,
          points: 0,
        });
        await probe.evaluate((p) => p.flush());
        expect(await probe.evaluate((p) => p.read())).toMatchObject({
          pending: 0,
          points: expected.length,
        });
        await probe.dispose();
      }
      const starts = () =>
        path.evaluate(
          (points, count) => points.slice(-count).map((point) => point.start),
          expected.length,
        );
      await expect
        .poll(starts)
        .toEqual(expired ? [true, true, false] : [true, false, false, false]);
      await path.dispose();
      if (candidate) {
        await view.locator("#channels").selectOption("2");
        await view.locator("#follow").click();
        await expect(view.locator("#readout")).toContainText(
          "CH1 #3 · 0.000001 V · 字节 [9007199254741006, 9007199254741015)",
        );
        await expect(view.locator("#readout")).toContainText(
          "CH2 #4 · -0.000002 V · 字节 [9007199254741015, 9007199254741025)",
        );
        await view.locator("#statistics-label").click();
        await view.locator("#channel-stats").selectOption("1");
        await expect(stats.last()).toHaveText(
          expired ? "1 / 2 (50%)" : "0 / 2 (0%)",
        );
        await expect(stats.first()).toHaveText(
          expired ? "-0.000002 V" : "-0.25 V",
        );
        await view.locator("#cursor").press("Home");
        await expect(view.locator("#readout")).toContainText(
          expired ? "CH2 —" : "CH2 #2",
        );
      }
    });
  }
}

test("offline SDK chart ZIP plots its own parser output across locales", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const { assets, pageFor, manifest, archiveSha256, length } =
    await buildOfflineChart();
  const launcher = await page.context().newPage();
  await seedWorkbenchFixture(launcher, {
    language: "en",
    existingSessionEpoch: "1",
    watchDeviceDirectory: true,
    secondDevice: { ...fixtureDevice, deviceId: "recorded-bench" },
    replay: {
      session: {
        ...fixtureSession("recorded"),
        deviceId: "recorded-bench",
        readOnly: true,
      },
      files: {},
      page: {
        records: [],
        readerGeneration: "1",
        nextRecord: "0",
        atEnd: true,
      },
    },
    extraActions: [
      ...manifest.contributes.parsers,
      ...manifest.contributes.actions,
    ],
    plugin: {
      archive: {
        reference: {
          kind: "file",
          id: "offline-voltage",
          hostId: "workbench-gui-host",
        },
        name: "voltage.zip",
        length,
        mime: "application/zip",
      },
      initiallyInstalled: true,
      queueView: true,
      installation: {
        manifest,
        archiveSha256,
        enabled: true,
        verifiedSource: null,
        executionTrust: {
          archiveSha256,
          permissions: manifest.permissions,
          verifiedSource: null,
        },
      },
    },
  });
  await launcher.setViewportSize({ width: 420, height: 760 });
  await launcher.goto("./#/plugins");
  await launcher
    .getByRole("button", { name: /Bench voltage.*Enabled/ })
    .click();
  const start = launcher.getByRole("textbox", {
    name: en["plugins.chartStart"],
  });
  const source = launcher.getByRole("combobox", {
    name: en["plugins.viewSession"],
  });
  await expect(start).toBeDisabled();
  await source.press("Enter");
  const live = "Virtual serial · device · session / 1";
  const recorded = "Virtual serial · recorded-bench · recorded / 1";
  await expect(
    launcher.getByRole("option", { name: recorded, exact: true }),
  ).toBeVisible();
  const option = launcher.getByRole("option", { name: live, exact: true });
  await expect(option).toBeVisible();
  await launcher.screenshot({ path: info.outputPath("chart-sources.png") });
  await launcher.keyboard.press("Home");
  await expect(launcher.getByRole("option").first()).toBeFocused();
  if (!(await option.evaluate((node) => node === document.activeElement)))
    await launcher.keyboard.press("ArrowDown");
  await expect(option).toBeFocused();
  await launcher.keyboard.press("Enter");
  await expect(source).toHaveText(live);
  await expect(source).toBeFocused();
  await pasteLines(start, "1\n2");
  await expect(start).toHaveValue("1 2");
  await expect(start).toHaveAttribute("aria-invalid", "true");
  await start.fill("11");
  const count = launcher.getByRole("textbox", {
    name: en["plugins.chartCount"],
  });
  await pasteLines(count, "1\n2");
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await count.fill("129");
  const launch = launcher.getByRole("button", { name: en["plugins.openView"] });
  await expect(launch).toBeDisabled();
  await expect(
    launcher.getByRole("button", { name: en["plugins.exportChartCsv"] }),
  ).toHaveCount(0);
  await count.fill("4");
  await launcher.evaluate(
    (device) => window.workbenchFixture.publishDeviceDirectory([device]),
    fixtureDevice,
  );
  await expect(source).toHaveText("Virtual serial · session / 1");
  await expect(count).toBeFocused();
  await expect(count).toHaveValue("4");
  await expect(start).toHaveValue("11");
  await start.press("Tab");
  await expect(count).toBeFocused();
  await count.press("Tab");
  await expect(launch).toBeFocused();
  await expect(launch).toBeInViewport();
  await expect(start).toBeInViewport();
  await launcher.screenshot({ path: info.outputPath("chart-sampling.png") });
  const stop = launcher.getByRole("button", {
    name: en["plugins.stopWaiting"],
  });
  const resume = launcher.getByRole("button", {
    name: en["plugins.resumeWaiting"].replace(
      "{action}",
      en["plugins.openView"],
    ),
  });
  await launcher.keyboard.down("Enter");
  await expect(stop).toBeFocused();
  await launcher.keyboard.down("Enter");
  await launcher.keyboard.up("Enter");
  await expect(stop).toBeFocused();
  await expect(launcher.getByText(en["plugins.waitingForTask"])).toBeVisible();
  await launcher.keyboard.down("Enter");
  await expect(resume).toBeFocused();
  await launcher.keyboard.down("Enter");
  await launcher.keyboard.up("Enter");
  await expect(resume).toBeFocused();
  await expect(count).toBeEnabled();
  await expect(launcher.getByText(en["plugins.waitStopped"])).toBeVisible();
  await launcher.keyboard.press("Escape");
  await expect(launcher.getByRole("dialog")).toHaveCount(0);
  await launcher.evaluate(async () => {
    const fixture = window.workbenchFixture;
    const task = fixture.queuedView;
    if (!task) throw new Error("Missing queued view");
    await fixture.emitPeerOperations([
      { ...task, state: "running", revision: "2" },
    ]);
  });
  await launcher
    .getByRole("button", { name: /Bench voltage.*Enabled/ })
    .click();
  await expect(source).toHaveText("Virtual serial · session / 1");
  await expect(start).toHaveValue("11");
  await expect(count).toHaveValue("4");
  await count.press("Tab");
  await expect(resume).toBeFocused();
  await expect(resume).toBeInViewport();
  await launcher.screenshot({ path: info.outputPath("chart-resume.png") });
  expect(
    await launcher.evaluate(() => window.workbenchFixture.openedNodeViews),
  ).toEqual([]);
  await launcher.keyboard.press("Space");
  await expect
    .poll(() =>
      launcher.evaluate(() => window.workbenchFixture.openedNodeViews),
    )
    .toMatchObject([
      {
        id: manifest.id + ".view",
        presentation: {
          locale: "en",
          titles: { en: "Bench voltage", zh: "Bench voltage" },
        },
      },
    ]);
  const calls = await launcher.evaluate(
    () => window.workbenchFixture.invocations,
  );
  const samplingCalls = calls.filter(
    (item) => item.actionId === assets.parserId,
  );
  expect(samplingCalls).toHaveLength(1);
  expect(samplingCalls[0]!.target).toMatchObject({
    sessionId: "session",
    sessionEpoch: "1",
  });
  const params = samplingCalls[0]!.params;
  expect(params).toEqual({ startEventSeq: "11", sampleCount: 4 });
  if (
    typeof params.startEventSeq !== "string" ||
    typeof params.sampleCount !== "number"
  )
    throw new Error("Missing sample range");
  await launcher.close();
  const { session, read, payloads, open } = await chartFixture(
    page,
    () => assets,
  );
  const { samples } = await pageFor(session, {
    startEventSeq: params.startEventSeq,
    sampleCount: params.sampleCount,
  });
  const view = await open();
  const plot = view.locator("#plot");
  const path = await recordPlot(plot);
  payloads.push(read("0", "0", samples));
  const values = view.locator("#values tr td:last-child");
  const expected = ["12.5", "-0.25", "0.000001", "-0.000002"];
  await expect(values).toHaveText(expected);
  await expect
    .poll(() => path.evaluate((points) => points.slice(-4).map((p) => p.start)))
    .toEqual([true, false, false, false]);
  await path.dispose();
  await view.locator("#follow").click();
  await view.locator("#cursor").press("Home");
  const readout = view.locator("#readout");
  const span = "[9007199254740993, 9007199254741000)";
  await expect(readout).toHaveText(`#1 · 12.5 V · Bytes ${span}`);
  await view.locator("#cursor").press("End");
  await view.locator("#channels").selectOption("2");
  await view.locator("#channels").selectOption("1");
  await expect(readout).toContainText("#4 · -0.000002 V");
  await view.locator("#cursor").press("Home");
  await switchToChinese(page);
  await expect(plot).toHaveAccessibleName("按序号显示电压");
  await expect(readout).toHaveText(`#1 · 12.5 V · 字节 ${span}`);
  await expect(values).toHaveText(expected);
  await view.locator("#samples").click();
  const frame = page.locator('iframe[title="Plugin view"]');
  await frame.evaluate((element) => {
    element.style.height = "640px";
  });
  await frame.screenshot({ path: info.outputPath("offline-chart.png") });
});

test("shipped chart acknowledges both pages and retains a visible sample gap across locales", async ({
  page,
}) => {
  const { session, sample, read, payloads, open, pulls } = await chartFixture(
    page,
    shippedChart,
  );
  session.capabilities = {
    ...session.capabilities,
    rts: false,
    driverRs485: {
      rs422: false,
      txRts: true,
      afterRts: false,
      rxDuringTx: false,
      beforeMs: 7,
      afterMs: 1500,
    },
  };
  const view = await open();
  const path = await recordPlot(view.locator("#plot"));
  payloads.push(
    read("0", "0", [sample("1", 1.25), sample("2", -2), sample("3", 3)]),
    read("3", "4", [sample("5", 0.5), sample("6", 2.25)]),
  );
  await expect(view.getByRole("status")).toHaveText(
    /5 samples.*Earlier data expired/,
  );
  // 只有视图确认最后一页后，壳才会继续请求下一页。
  const delivered = pulls();
  await expect.poll(pulls).toBeGreaterThan(delivered);
  const rows = view.locator("#values tr");
  await expect(rows).toHaveText(["11.25", "2-2", "33", "50.5", "62.25"]);
  await expect(view.locator("#statistics dd").last()).toHaveText(
    "1 / 6 (16.67%)",
  );
  const segments = () =>
    path.evaluate((commands) => commands.slice(-5).map((point) => point.start));
  const expected = [true, false, false, true, false];
  await expect.poll(segments).toEqual(expected);
  await path.evaluate((commands) => {
    commands.length = 0;
  });
  await switchToChinese(page);
  await expect(view.getByRole("status")).toHaveText(/5 个样本.*早期数据已过期/);
  await expect(view.locator("#statistics dt").last()).toHaveText("缺点");
  await expect(view.locator("#statistics dd").last()).toHaveText(
    "1 / 6 (16.67%)",
  );
  await expect.poll(segments).toEqual(expected);
  await path.dispose();
});

test("interleaved ramp and sine share a cursor without shifting the missing channel", async ({
  page,
}, info) => {
  const { sample, read, payloads, open, pulls } = await chartFixture(page);
  const batch = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const position = first + i;
      const group = Math.ceil(position / 2);
      const reading = sample(
        String(position),
        position % 2 ? group : Math.round(10 * Math.sin((group * Math.PI) / 4)),
      );
      const source = reading.provenance.sources[0]!;
      source.byteStart = String((position - 1) * 8);
      source.byteEnd = String(position * 8);
      return reading;
    });
  // 第 10 组只保留 CH1。跨页后第 21 个位置必须仍归入 CH1。
  payloads.push(read("0", "0", batch(1, 19)), read("19", "20", batch(21, 20)));
  const view = await open();
  const frame = page.locator('iframe[title="Plugin view"]');
  await frame.evaluate((element) => {
    element.style.width = "420px";
    element.style.height = "620px";
  });
  const follow = view.locator("#follow");
  const cursor = view.locator("#cursor");
  const readout = view.locator("#readout");
  const plot = view.locator("#plot");
  await expect(view.locator("#values tr")).toHaveCount(39);
  const probe = await holdPlot(plot);
  const path = await recordPlot(plot);
  const draw = async (count: number) => {
    await probe.evaluate((p) => p.flush());
    return path.evaluate((commands, n) => commands.splice(0).slice(-n), count);
  };
  await view.locator("#channels").selectOption("2");
  const points = await draw(39);
  expect(points.flatMap((p, i) => (p.start ? [i] : []))).toEqual([0, 20, 29]);
  const ramp = points.slice(0, 20);
  const sine = points.slice(20);
  expect(sine.map((p) => p.x)).toEqual(
    ramp.filter((_, i) => i !== 9).map((p) => p.x),
  );
  expect(ramp[0]!.y).toBeGreaterThan(ramp.at(-1)!.y);
  expect(sine[1]!.y).toBeCloseTo(ramp[9]!.y);
  await follow.click();
  await expect(cursor).toHaveAttribute("max", "19");
  await cursor.press("Home");
  for (let i = 0; i < 9; i++) await cursor.press("ArrowRight");
  await expect(cursor).toHaveValue("9");
  await expect(readout).toContainText(/CH1.*#19.*10 V.*CH2.*—/);
  await cursor.press("ArrowRight");
  await expect(readout).toContainText(/CH1.*#21.*11 V.*CH2.*#22.*7 V/);
  await view.locator("#zoom").selectOption("16");
  await expect(view.locator("#scope")).toHaveText("Paused · Cycles 3–18");
  const zoomed = await draw(31);
  expect(zoomed.flatMap((p, i) => (p.start ? [i] : []))).toEqual([0, 16, 23]);
  await expect(cursor).toHaveValue("10");
  expect(
    await view.locator("html").evaluate((el) => el.scrollWidth),
  ).toBeLessThanOrEqual(420);
  await frame.screenshot({ path: info.outputPath("interleaved-420.png") });
  const before = pulls();
  payloads.push(read("40", "40", batch(41, 2)));
  await expect.poll(pulls).toBeGreaterThanOrEqual(before + 2);
  await expect(readout).toContainText(/#21.*#22/);
  await follow.click();
  await expect(cursor).toBeDisabled();
  const resumed = await draw(41);
  expect(resumed.flatMap((p, i) => (p.start ? [i] : []))).toEqual([0, 21, 30]);
  await follow.click();
  await expect(readout).toContainText(/CH1.*#41.*21 V.*CH2.*#42/);
  await path.dispose();
  await probe.dispose();
});

test("candidate chart keeps paused readings through eviction and resumes the newest samples", async ({
  page,
}, info) => {
  const { sample, read, payloads, open, pulls } = await chartFixture(page);
  const batch = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) =>
      sample(String(first + i), 100 + first + i),
    );
  payloads.push(read("0", "0", batch(1, 24)), read("24", "25", batch(26, 8)));
  const view = await open();
  const follow = view.locator("#follow");
  const cursor = view.locator("#cursor");
  const zoom = view.locator("#zoom");
  const readout = view.locator("#readout");
  const rows = view.locator("#values tr");
  const stats = view.locator("#statistics dd");
  await expect(rows).toHaveCount(32);
  await expect(follow).toHaveText("Pause");
  await expect(cursor).toBeDisabled();
  await follow.click();
  await expect(follow).toHaveText("Resume");
  await cursor.press("End");
  for (let i = 0; i < 7; i++) await cursor.press("ArrowLeft");
  await expect(cursor).toHaveValue("24");
  await expect(readout).toContainText("#26 · 126 V");
  await expect(readout).toContainText("Bytes [0, 2)");
  await cursor.press("ArrowLeft");
  await expect(cursor).toHaveValue("23");
  await expect(readout).toContainText(/\b24\b.*124 V/);

  const plot = view.locator("#plot");
  const path = await recordPlot(plot);
  const starts = (count: number) =>
    path.evaluate(
      (commands, n) =>
        commands.slice(-n).flatMap((point, i) => (point.start ? [i] : [])),
      count,
    );
  const probe = await holdPlot(plot);
  await zoom.selectOption("16");
  await probe.evaluate((p) => p.flush());
  // 每个有效样本画一个点，暂停时另画一个游标圆环。
  expect(await probe.evaluate((p) => p.read().points)).toBe(17);
  expect(await starts(16)).toEqual([0, 9]);
  await zoom.selectOption("0");
  await probe.evaluate((p) => p.flush());
  const frozen = await probe.evaluate((p) => p.read());
  expect(frozen.points).toBe(17 + 33);
  expect(await starts(32)).toEqual([0, 24]);
  await page
    .locator('iframe[title="Plugin view"]')
    .screenshot({ path: info.outputPath("paused.png") });
  await expect(stats.first()).toHaveText("101 V");
  await expect(stats.last()).toContainText("1 / 33");

  // 暂停显示仍须逐页确认。新窗口淘汰全部旧点，并在序号 98 留下另一个缺口。
  const before = pulls();
  payloads.push(
    read("33", "33", batch(34, 64), true),
    read("97", "98", batch(99, 64), true),
    read("162", "162", batch(163, 1)),
  );
  await expect.poll(pulls).toBeGreaterThanOrEqual(before + 4);
  expect(await probe.evaluate((p) => p.read())).toEqual(frozen);
  await expect(rows.first()).toHaveText("1101");
  await expect(rows.last()).toHaveText("33133");
  await expect(stats.first()).toHaveText("101 V");
  await expect(stats.last()).toContainText("1 / 33");
  await switchToChinese(page);
  await expect(view.locator("#plot")).toHaveAttribute("aria-label", /电压/);
  await expect(cursor).toHaveValue("23");
  await expect(readout).toContainText(/\b24\b.*124 V/);
  await expect(rows).toHaveCount(32);

  await follow.click();
  await expect(cursor).toBeDisabled();
  await expect(rows).toHaveCount(128);
  await expect(rows.first()).toHaveText("35135");
  await expect(rows.last()).toHaveText("163263");
  await expect(stats.first()).toHaveText("135 V");
  await expect(stats.last()).toContainText("1 / 129");
  await probe.evaluate((p) => p.flush());
  expect(await probe.evaluate((p) => p.read().points)).toBe(
    frozen.points + 128,
  );
  expect(await starts(128)).toEqual([0, 63]);
  await path.dispose();
  await probe.dispose();
});

test("expired positions leave the ramp and sine visible without drawing across a gap", async ({
  page,
}, info) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  await view.getByText("Statistics", { exact: true }).click();
  const plot = view.locator("#plot");
  const path = await recordPlot(plot);
  payloads.push(
    read(
      "0",
      "1000000",
      Array.from({ length: 64 }, (_, i) => sample(String(1000001 + i), i / 63)),
    ),
    read(
      "1000064",
      "1000065",
      Array.from({ length: 64 }, (_, i) =>
        sample(String(1000066 + i), Math.sin((i * Math.PI) / 32)),
      ),
    ),
  );
  await expect(view.getByRole("status")).toHaveText(
    /128 samples.*Earlier data expired/,
  );
  await expect(view.locator("#statistics dd").last()).toContainText(
    "1,000,001 / 1,000,129",
  );
  await expect
    .poll(() =>
      path.evaluate((commands) =>
        commands.slice(-128).flatMap((point, i) => (point.start ? [i] : [])),
      ),
    )
    .toEqual([0, 64]);
  const points = await path.evaluate((commands) => commands.slice(-128));
  const width = await plot.evaluate(
    (canvas) => canvas.getBoundingClientRect().width,
  );
  expect(points[127]!.x - points[0]!.x).toBeGreaterThan(width * 0.75);
  expect(points[64]!.x - points[63]!.x).toBeCloseTo(
    2 * (points[1]!.x - points[0]!.x),
  );
  expect(points[0]!.y).toBeGreaterThan(points[63]!.y);
  expect(points[80]!.y).toBeCloseTo(points[63]!.y);
  expect(points[112]!.y).toBeGreaterThan(points[64]!.y);
  await page
    .locator('iframe[title="Plugin view"]')
    .screenshot({ path: info.outputPath("retained-trace.png") });
  await path.dispose();
});

test("isolated chart shows the population deviation of adjacent samples across pages", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  await view.getByText("Statistics", { exact: true }).click();
  const deviation = view.locator("#statistics dd").nth(3);
  payloads.push(read("0", "0", [sample("1", 1 - Number.EPSILON / 2)]));
  await expect(deviation).toHaveText("0 V");
  payloads.push(read("1", "1", [sample("2", 1)]));
  await expect(deviation).toHaveText("5.5511151E-17 V");
  await switchToChinese(page);
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(deviation).toHaveText("5.5511151E-17 V");
});

test("isolated chart keeps a small mean when opposite voltages cancel across pages", async ({
  page,
}) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  await view.getByText("Statistics", { exact: true }).click();
  payloads.push(
    read("0", "0", [sample("1", -1_000_000), sample("2", 1e-12)]),
    read("2", "2", [sample("3", 1_000_000)]),
  );
  const mean = view.locator("#statistics dd").nth(2);
  await expect(mean).toHaveText("3.3333333E-13 V");
  await switchToChinese(page);
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(mean).toHaveText("3.3333333E-13 V");
});

// 保留沙箱内的真实绘制，仅记录当前帧中画布文字的墨迹边界。
function observeAxisLabels(plot: Locator) {
  return plot.evaluateHandle((canvas) => {
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Missing plot");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing plot context");
    const calls: {
      text: string;
      left: number;
      right: number;
      top: number;
      bottom: number;
      width: number;
      height: number;
      lang: string;
    }[] = [];
    const clear = context.clearRect.bind(context);
    context.clearRect = (...args) => {
      calls.length = 0;
      clear(...args);
    };
    const fill = context.fillText.bind(context);
    context.fillText = (...args) => {
      fill(...args);
      const [text, x, y, maxWidth] = args;
      const bounds = context.measureText(text);
      const scale = Math.min(1, (maxWidth ?? bounds.width) / bounds.width);
      const { width, height } = canvas.getBoundingClientRect();
      calls.push({
        text,
        left: x - bounds.actualBoundingBoxLeft * scale,
        right: x + bounds.actualBoundingBoxRight * scale,
        top: y - bounds.actualBoundingBoxAscent,
        bottom: y + bounds.actualBoundingBoxDescent,
        width,
        height,
        lang: document.documentElement.lang,
      });
    };
    return calls;
  });
}

test("long sample positions stay distinct in a narrow plot and share a row again after widening", async ({
  page,
}, info) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  const frame = page.locator('iframe[title="Plugin view"]');
  await frame.evaluate((element) => {
    element.style.width = "320px";
  });
  const first = "18446744073709551612";
  const last = "18446744073709551613";
  const labels = await observeAxisLabels(view.locator("#plot"));
  const readPositions = () =>
    labels.evaluate((calls) =>
      calls.filter(({ text }) => /^\d{20}$/.test(text)),
    );
  const check = async (lang: string, wide: boolean, positions: string[]) => {
    await expect
      .poll(async () =>
        (await readPositions()).map((c) => [c.text, c.lang, c.width > 500]),
      )
      .toEqual(positions.map((p) => [p, lang, wide]));
    const ticks = await readPositions();
    for (const tick of ticks) {
      expect(tick.left).toBeGreaterThanOrEqual(0);
      expect(tick.right).toBeLessThanOrEqual(tick.width);
      expect(tick.bottom).toBeLessThanOrEqual(tick.height);
    }
    const [a, b] = ticks;
    if (a && b) {
      if (wide) {
        expect(a.right).toBeLessThan(b.left);
        expect(Math.abs(a.top - b.top)).toBeLessThan(2);
      } else expect(a.bottom).toBeLessThan(b.top);
    }
  };
  payloads.push(
    read("0", "18446744073709551611", [sample(first, 1.2345678901234567)]),
  );
  await check("en", false, [first]);
  payloads.push(read(first, first, [sample(last, 1.234567890123457)]));
  await check("en", false, [first, last]);
  await switchToChinese(page);
  await check("zh-CN", false, [first, last]);
  await frame.screenshot({ path: info.outputPath("long-positions.png") });
  await frame.evaluate((element) => {
    element.style.width = "760px";
  });
  await check("zh-CN", true, [first, last]);
  await labels.dispose();
});

test("isolated chart preserves microvolt samples, statistics and axis labels across locales", async ({
  page,
}, info) => {
  const { sample, read, payloads, open } = await chartFixture(page);
  const view = await open();
  await view.getByText("Sample values").click();
  await view.getByText("Statistics", { exact: true }).click();

  const labels = await observeAxisLabels(view.locator("#plot"));
  const values = view.locator("#values tr td:nth-child(2)");
  payloads.push(read("0", "0", [sample("1", 0.000001)]));
  await expect(values).toHaveText(["0.000001"]);
  payloads.push(read("1", "1", [sample("2", 0.000002)]));

  const check = async (lang: "en" | "zh-CN") => {
    await expect(view.locator("html")).toHaveAttribute("lang", lang);
    await expect(values).toHaveText(["0.000001", "0.000002"]);
    const stats = view.locator("#statistics dd");
    await expect(stats.nth(0)).toHaveText("0.000001 V");
    await expect(stats.nth(1)).toHaveText("0.000002 V");
    // 每次重绘的最后两个标签是横轴首尾序号。等待当前语言的双点画面。
    await expect
      .poll(() =>
        labels.evaluate((calls) =>
          calls.slice(-2).map(({ lang, text }) => [lang, text]),
        ),
      )
      .toEqual([
        [lang, "1"],
        [lang, "2"],
      ]);
    const ticks = await labels.evaluate((calls) => calls.slice(-7, -2));
    expect(ticks.map(({ text }) => Number(text))).toEqual([
      1e-6, 1.25e-6, 1.5e-6, 1.75e-6, 2e-6,
    ]);
    for (const tick of ticks) expect(tick.left).toBeGreaterThanOrEqual(0);
  };
  const frame = page.locator('iframe[title="Plugin view"]');
  await check("en");
  await frame.screenshot({ path: info.outputPath("microvolts-en.png") });
  await frame.evaluate((element) => {
    element.style.width = "420px";
  });
  await switchToChinese(page);
  await check("zh-CN");
  expect(
    await view.locator("html").evaluate((element) => element.scrollWidth),
  ).toBeLessThanOrEqual(420);
  await frame.screenshot({ path: info.outputPath("microvolts-zh.png") });
  await labels.dispose();
});
