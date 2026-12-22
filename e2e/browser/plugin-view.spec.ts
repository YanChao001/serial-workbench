import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { validateCall } from "../../packages/contracts/src/generated/validators.mjs";
import { buildOfflineTerminal } from "../../scripts/test-fixtures/offline-plugin.mjs";
import { stopMonitor } from "./stop-monitor";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import type {
  RawBatch,
  RawEvent,
  SessionSnapshot,
} from "@serial-workbench/contracts";

const example = "packages/plugin-sdk/examples/reference-terminal";
const shellOrigin = "https://plugin-shell.example";
const assetOrigin = "https://plugin-assets.example";
const identity = "a".repeat(43);

test("paired plugin frame requests dismissal only on a fresh unhandled Escape", async ({
  page,
}) => {
  const script = await readFile(
    "crates/host/src/ipc/browser/plugin_frame.js",
    "utf8",
  );
  await page.route(shellOrigin + "/**", (route) => {
    const frame =
      new URL(route.request().url()).pathname === "/browser-plugin-frame";
    return route.fulfill({
      contentType: "text/html",
      body: frame
        ? `<body><script>${script}</script></body>`
        : `<iframe sandbox="allow-scripts" src="/browser-plugin-frame#${identity}.en.light.locale"></iframe><output></output>`,
    });
  });
  await page.goto(shellOrigin + "/");
  await page.evaluate(() => {
    const frame = document.querySelector("iframe")!;
    const messages: unknown[] = [];
    window.addEventListener("message", (event) => {
      if (event.origin !== "null" || event.source !== frame.contentWindow)
        return;
      messages.push(event.data);
      document.querySelector("output")!.textContent = JSON.stringify(messages);
    });
    frame.contentWindow!.postMessage(
      {
        kind: "signed-view-assets",
        html: '<pre tabindex="0">RX</pre><input type="range">',
        scripts: [],
        styles: [],
      },
      "*",
    );
  });
  const frame = page.frameLocator("iframe");
  const terminal = frame.locator("pre");
  await terminal.focus();
  await terminal.evaluate((el) => {
    el.addEventListener("keydown", (event) => event.preventDefault(), {
      once: true,
    });
  });
  await page.keyboard.down("Escape");
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await terminal.press("Shift+Escape");
  await terminal.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await terminal.press("Escape");
  const escape = { kind: "viewEscape", frameId: identity };
  await expect(page.locator("output")).toHaveText(JSON.stringify([escape]));
  await frame.getByRole("slider").press("Escape");
  await expect(page.locator("output")).toHaveText(
    JSON.stringify([escape, escape]),
  );
});

for (const scheme of ["dark", "light"] as const) {
  test(`signed monitor renderer accepts scoped read-only batches in an opaque iframe (${scheme})`, async ({
    page,
  }, info) => checkMonitor(page, info, scheme));
  test(`paused display retains the selection while receiving bounded data (${scheme})`, async ({
    page,
  }, info) => checkMonitor(page, info, scheme, "hold"));
  test(`stopping the monitor preserves readable data and retires idle polling (${scheme})`, async ({
    page,
  }, info) => checkMonitor(page, info, scheme, "stop"));
}

test("offline SDK terminal ZIP opens the selected session and stops its reader", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await checkMonitor(page, info, "light", "stop", "offline");
});

async function referenceAssets() {
  const [html, css, bundle] = await Promise.all([
    readFile(`${example}/index.html`, "utf8"),
    readFile(`${example}/view.css`, "utf8"),
    build({
      entryPoints: [`${example}/view.ts`],
      bundle: true,
      write: false,
      format: "iife",
    }),
  ]);
  const script = bundle.outputFiles[0]?.text;
  if (!script) throw new Error("Missing terminal view bundle");
  return { html, css, script };
}

async function checkMonitor(
  page: Page,
  info: TestInfo,
  scheme: "dark" | "light",
  finish: "reload" | "stop" | "hold" = "reload",
  source: "reference" | "offline" = "reference",
) {
  if (finish === "stop") await page.clock.install();
  await page.setViewportSize({ width: 360, height: 240 });
  const [shell, shellCss, fixturesJson] = await Promise.all([
    readFile("src-tauri/src/node_view/shell.js", "utf8"),
    readFile("src-tauri/src/node_view/shell.css", "utf8"),
    readFile("packages/contracts/src/generated/fixtures.json", "utf8"),
  ]);
  const fixtures = JSON.parse(fixturesJson) as {
    valid: { name: string; value: unknown }[];
  };
  const session = fixtures.valid.find(
    (fixture) => fixture.name === "session-snapshot",
  )!.value as SessionSnapshot;
  const batch = fixtures.valid.find(
    (fixture) => fixture.name === "raw-source-batch",
  )!.value as RawBatch;
  const overflow = fixtures.valid.find(
    (fixture) => fixture.name === "raw-reader-gap-batch",
  )!.value as RawBatch;
  const tx = fixtures.valid.find((fixture) => fixture.name === "raw-tx-final")!
    .value as RawEvent;
  const item = batch.items[0];
  if (item?.kind !== "source" || item.event?.kind !== "rx")
    throw new Error("Missing RX fixture");
  if (tx.kind !== "tx") throw new Error("Missing TX fixture");
  const gap = overflow.items[0];
  if (gap?.kind !== "reader_gap") throw new Error("Missing reader gap fixture");
  async function offlineAssets() {
    const call = fixtures.valid.find(
      (item) => item.name === "root-call",
    )?.value;
    if (!validateCall(call)) throw new Error("Missing session call");
    const assets = await buildOfflineTerminal(call);
    expect(assets.selection).toEqual({
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
    });
    return assets;
  }
  const {
    html,
    css,
    script: browserScript,
  } = await (source === "offline" ? offlineAssets() : referenceAssets());
  const marker = '<img src="https://unexpected.example/" onerror="alert(1)">';
  item.event.sessionEpoch = session.sessionEpoch;
  const rxLine = `${marker}\n`;
  const txLine = "X\r\n";
  const firstRead = `${marker}\r`;
  item.event.payload.bytesBase64 = Buffer.from(firstRead).toString("base64");
  item.event.payload.byteEnd = String(Buffer.byteLength(firstRead));
  const lineEnd = (BigInt(item.event.payload.byteEnd) + 1n).toString();
  const txPosition = (BigInt(batch.cursor.position) + 1n).toString();
  batch.items.push({
    kind: "source",
    event: {
      ...tx,
      eventSeq: txPosition,
      sessionEpoch: session.sessionEpoch,
      payload: {
        ...tx.payload,
        bytesBase64: Buffer.from(txLine).toString("base64"),
        byteEnd: String(Buffer.byteLength(txLine)),
      },
    },
  });
  batch.cursor.position = txPosition;
  const continuationPosition = (BigInt(txPosition) + 1n).toString();
  const continuation: RawBatch = {
    ...batch,
    previousCursor: batch.cursor,
    cursor: { ...batch.cursor, position: continuationPosition },
    items: [
      {
        kind: "source",
        event: {
          ...item.event,
          eventSeq: continuationPosition,
          payload: {
            ...item.event.payload,
            bytesBase64: "Cg==",
            byteStart: item.event.payload.byteEnd,
            byteEnd: lineEnd,
          },
        },
      },
    ],
  };
  const frame = {
    requestId: "33333333-3333-4333-8333-333333333333",
    channel: "raw",
    body: { type: "rawBatch", batch },
  };
  const afterGap = "serial data after recovery";
  const finalRead = `${afterGap}\r`;
  const missing = {
    start: (BigInt(continuationPosition) + 1n).toString(),
    end: (BigInt(continuationPosition) + 4n).toString(),
  };
  overflow.previousCursor = continuation.cursor;
  overflow.cursor.position = missing.end;
  gap.gap.sessionEpoch = session.sessionEpoch;
  gap.gap.missingEventRange = missing;
  const byteStart = lineEnd;
  overflow.items.push({
    kind: "source",
    event: {
      ...item.event,
      eventSeq: missing.end,
      payload: {
        ...item.event.payload,
        bytesBase64: Buffer.from(finalRead).toString("base64"),
        byteStart,
        byteEnd: (
          BigInt(byteStart) + BigInt(Buffer.byteLength(finalRead))
        ).toString(),
      },
    },
  });
  const payloads = [
    { snapshot: session },
    { frame },
    { frame: { ...frame, body: { ...frame.body, batch: continuation } } },
    { frame: { ...frame, body: { ...frame.body, batch: overflow } } },
  ];
  let pulls = 0;
  let stops = 0;
  let dataReady = false;
  let snapshotRequested = false;
  let releaseSnapshot!: () => void;
  const snapshotResponse = new Promise<void>((resolve) => {
    releaseSnapshot = resolve;
  });
  const unexpected: string[] = [];
  await page.route("https://unexpected.example/**", (route) => {
    unexpected.push(route.request().url());
    return route.abort();
  });
  await page.route(`${shellOrigin}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/index.html") {
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        headers: {
          "content-security-policy": `default-src 'none'; script-src ${shellOrigin}; style-src ${shellOrigin}; frame-src ${assetOrigin}; form-action 'none'`,
        },
        body: `<!doctype html><html lang="zh-CN"><head><meta name="color-scheme" content="${scheme}"><link rel="stylesheet" href="shell.css"><script defer src="shell.js"></script></head>
          <body data-frame="${identity}" data-title-zh="串口 &amp; 监视器" data-title-en="Serial &quot;Monitor&quot; &lt;RX&gt;"><p role="status">Opening plugin view…</p>
          <template><iframe sandbox="allow-scripts" title="Plugin view" referrerpolicy="no-referrer"
            data-src="${assetOrigin}/index.html#${identity}.zh-CN.${scheme}.locale"></iframe></template></body></html>`,
      });
    }
    if (path === "/shell.js")
      return route.fulfill({
        contentType: "application/javascript; charset=utf-8",
        body: shell,
      });
    if (path === "/shell.css")
      return route.fulfill({
        contentType: "text/css; charset=utf-8",
        body: shellCss,
      });
    if (path === "/next.js") {
      if (pulls === 0) {
        snapshotRequested = true;
        await snapshotResponse;
      }
      const ready = pulls === 0 || dataReady;
      if (ready) pulls++;
      const payload = (ready ? payloads.shift() : undefined) ?? { frame: null };
      return route.fulfill({
        contentType: "application/javascript",
        body: `globalThis.swbViewReceive(JSON.parse(${JSON.stringify(JSON.stringify(payload))}));`,
      });
    }
    if (path === "/stop.js") stops += 1;
    return route.fulfill({ contentType: "application/javascript", body: "" });
  });
  await page.route(`${assetOrigin}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const headers = {
      "content-security-policy": `sandbox allow-scripts; default-src 'none'; script-src ${assetOrigin}; style-src ${assetOrigin}; form-action 'none'`,
    };
    if (path === "/index.html")
      return route.fulfill({ headers, contentType: "text/html", body: html });
    if (path === "/view.css")
      return route.fulfill({ headers, contentType: "text/css", body: css });
    if (path === "/view.js")
      return route.fulfill({
        headers,
        contentType: "application/javascript",
        body: browserScript,
      });
    return route.fulfill({ status: 404 });
  });

  const changeShellLanguage = (locale: "en" | "zh-CN") =>
    page.evaluate((language) => {
      const shell = globalThis as typeof globalThis & {
        swbViewSetLocale: (value: typeof language) => void;
      };
      shell.swbViewSetLocale(language);
    }, locale);
  const view = page.frameLocator("iframe");
  const expectTitle = async (title: string) => {
    await expect(page).toHaveTitle(title);
    await expect(page.locator("iframe")).toHaveAttribute("title", title);
  };
  try {
    await page.goto(`${shellOrigin}/index.html`, {
      waitUntil: "domcontentloaded",
    });
    await expect.poll(() => snapshotRequested).toBe(true);
    await expectTitle("串口 & 监视器");
    await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(view.getByRole("button", { name: "停止读取" })).toBeDisabled();
    await expect(view.getByRole("button", { name: "暂停显示" })).toBeDisabled();
    await changeShellLanguage("en");
    await expectTitle('Serial "Monitor" <RX>');
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");
  } finally {
    releaseSnapshot();
  }
  await expect(view.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    `${assetOrigin}/index.html#${identity}.zh-CN.${scheme}.locale`,
  );
  await changeShellLanguage("zh-CN");
  await expectTitle("串口 & 监视器");
  await expect(view.getByRole("status")).toHaveText("等待串口数据…");
  await expect(page.getByRole("status")).toBeHidden();
  const frameBox = await page.locator("iframe").boundingBox();
  expect(frameBox).toEqual({ x: 0, y: 0, width: 360, height: 240 });
  dataReady = true;
  await expect(view.locator("html")).toHaveAttribute("data-theme", scheme);
  await expect(view.locator("html")).toHaveCSS("color-scheme", scheme);
  await expect(view.locator("#receive")).toHaveJSProperty(
    "textContent",
    `${rxLine}[TX] X\n[部分串口数据缺失]\n${afterGap}\n`,
  );
  await expect(view.getByRole("heading")).toHaveCount(0);
  await expect(view.getByRole("status")).toBeHidden();
  await expect(view.locator("#receive img")).toHaveCount(0);
  expect(await view.locator("html").evaluate(() => globalThis.origin)).toBe(
    "null",
  );
  expect(unexpected).toEqual([]);
  await expect.poll(() => pulls).toBeGreaterThanOrEqual(5);

  await changeShellLanguage("en");
  await expect(view.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    view.getByRole("button", { name: "Stop reading" }),
  ).toBeEnabled();
  await changeShellLanguage("zh-CN");
  await expect(view.locator("html")).toHaveAttribute("lang", "zh-CN");

  if (finish === "hold") {
    const output = view.locator("#receive");
    const hold = view.getByRole("button", { name: "暂停显示" });
    await hold.press("Space");
    await expect(view.getByRole("status")).toHaveText("已暂停显示，仍在读取");
    const before = await output.textContent();
    const selected = await output.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
      return document.getSelection()?.toString();
    });
    expect(selected).toContain(afterGap);
    const content = "A".repeat(512) + "\n";
    // 超限两码元，裁剪位置落在代理对中间，应跳过整个字符并保留同批余文。
    const tail = content.repeat(512).slice(0, 256 * 1024 - 5) + "END!";
    let previousCursor = overflow.cursor;
    let offset = BigInt(byteStart) + BigInt(Buffer.byteLength(finalRead));
    const start = pulls;
    const incoming = "X🐟" + tail;
    for (let index = 0; index < incoming.length; index += 32768) {
      const part = incoming.slice(index, index + 32768);
      const cursor = {
        ...previousCursor,
        position: String(BigInt(previousCursor.position) + 1n),
      };
      const bytes = Buffer.from(part);
      const next: RawBatch = {
        ...batch,
        previousCursor,
        cursor,
        items: [
          {
            kind: "source",
            event: {
              ...item.event,
              eventSeq: cursor.position,
              payload: {
                ...item.event.payload,
                bytesBase64: bytes.toString("base64"),
                byteStart: String(offset),
                byteEnd: String(offset + BigInt(bytes.length)),
              },
            },
          },
        ],
      };
      payloads.push({
        frame: { ...frame, body: { ...frame.body, batch: next } },
      });
      previousCursor = cursor;
      offset += BigInt(bytes.length);
    }
    const expected = start + payloads.length;
    await expect.poll(() => pulls).toBeGreaterThan(expected);
    await expect(output).toHaveJSProperty("textContent", before);
    expect(
      await output.evaluate(() => document.getSelection()?.toString()),
    ).toBe(selected);
    await expect(view.locator("#clipped")).toBeHidden();
    expect(stops).toBe(0);
    await changeShellLanguage("en");
    const latest = view.getByRole("button", { name: "Show latest" });
    await expect(latest).toBeFocused();
    const stopButton = view.getByRole("button", { name: "Stop reading" });
    await expect(stopButton).toBeInViewport({ ratio: 1 });
    expect((await latest.boundingBox())?.y).toEqual(
      (await stopButton.boundingBox())?.y,
    );
    await page.screenshot({ path: info.outputPath("terminal-paused-360.png") });
    await page.setViewportSize({ width: 1000, height: 600 });
    await expect(latest).toBeFocused();
    if (scheme === "dark") {
      const check = await stopMonitor(view, "en");
      await check();
    }
    await latest.press("Enter");
    await expect(view.getByText("Latest data only")).toBeVisible();
    await expect(output).toBeInViewport();
    const actual = await output.textContent();
    expect(actual?.length).toBe(tail.length);
    expect(actual === tail).toBe(true);
    await expect
      .poll(() =>
        output.evaluate(
          (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
        ),
      )
      .toBeLessThan(4);
    await page.screenshot({
      path: info.outputPath("terminal-latest-1000.png"),
    });
    if (scheme === "dark") {
      await expect(output).toBeFocused();
      await expect(
        view.getByRole("button", { name: "Pause display" }),
      ).toBeDisabled();
    } else {
      await expect(
        view.getByRole("button", { name: "Pause display" }),
      ).toBeEnabled();
      await stopMonitor(view, "en");
    }
    await expect.poll(() => stops).toBe(1);
    return;
  }

  if (finish === "stop") {
    const zh = scheme === "dark";
    if (!zh) await changeShellLanguage("en");
    const [checkRetained] = await Promise.all([
      stopMonitor(view, zh ? "zh-CN" : "en"),
      page.waitForRequest("**/stop.js?VIEW_STOPPED"),
    ]);
    const before = pulls;
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await page.clock.runFor(10500);
    await checkRetained();
    expect(pulls).toBe(before);
    expect(stops).toBe(1);
    return;
  }

  await view.locator("html").evaluate(() => location.reload());
  const stopped = page.getByRole("status");
  await expect(stopped).toContainText("视图已停止（FRAME_CHANGED）");
  await expect(stopped).toContainText("请关闭此窗口，再从工作台重新打开视图。");
  await expect(page.locator("iframe")).toHaveCount(0);
  const narrow = await stopped.boundingBox();
  if (!narrow) throw new Error("Missing plugin view status geometry");
  expect(narrow.x).toBeGreaterThanOrEqual(16);
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(344);
  expect(narrow.y + narrow.height / 2).toBeCloseTo(120, 0);
  await page.screenshot({
    path: info.outputPath("plugin-window-stopped-360.png"),
  });

  await page.setViewportSize({ width: 1000, height: 600 });
  await changeShellLanguage("en");
  await expect(stopped).toContainText("View stopped (FRAME_CHANGED)");
  await expect(stopped).toContainText(
    "Close this window and reopen the view from the workbench.",
  );
  const wide = await stopped.boundingBox();
  if (!wide) throw new Error("Missing plugin view status at wide width");
  expect(wide.width).toBeLessThanOrEqual(480);
  expect(wide.x + wide.width / 2).toBeCloseTo(500, 0);
  await expect.poll(() => stops).toBe(1);
}
