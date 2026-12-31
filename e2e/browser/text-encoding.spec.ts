/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import iconv from "iconv-lite";

async function choose(page: Page, label: string, value: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
function receive(bytes: Uint8Array): unknown[] {
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  return [bytes.slice(0, 1), bytes.slice(1)].map((part, index) => ({
    kind: "source",
    event: {
      ...source.event,
      kind: "rx",
      eventSeq: String(index + 11),
      payload: {
        bytesBase64: Buffer.from(part).toString("base64"),
        byteStart: String(index),
        byteEnd: String(index + part.length),
      },
    },
  }));
}
test("changing the UI language preserves independent GBK receive and UTF-8 send settings", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: false });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await choose(page, en["workbench.receiveEncoding"], "GBK");
  await page
    .getByRole("textbox", { name: en["workbench.draft"], exact: true })
    .fill("你好");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.locator("#settings-language").getByRole("combobox").click();
  await page.locator('[role="option"][lang="zh-CN"]').click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.getByRole("link", { name: "收发调试", exact: true }).click();
  await expect(
    page.getByRole("combobox", {
      name: zhCN["workbench.receiveEncoding"],
      exact: true,
    }),
  ).toHaveText("GBK");
  await expect(
    page.getByRole("combobox", {
      name: zhCN["workbench.sendEncoding"],
      exact: true,
    }),
  ).toHaveText("UTF-8");
  await expect(
    page.getByRole("textbox", { name: zhCN["workbench.draft"], exact: true }),
  ).toHaveValue("你好");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBeGreaterThan(0);
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    receive(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3])),
  );
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).toHaveText("你好");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page
    .getByRole("region", { name: zhCN["workbench.send"], exact: true })
    .getByRole("button", { name: zhCN["workbench.send"], exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([Buffer.from("你好", "utf8").toString("base64")]);
});

for (const sample of [
  { language: "zh", theme: "dark", width: 1400, height: 925 },
  { language: "en", theme: "light", width: 880, height: 600 },
] as const)
  test(`encoding controls send exact GBK, reinterpret RX, search and save choices (${sample.language})`, async ({
    page,
  }, info) => {
    const words = sample.language === "zh" ? zhCN : en;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, { ...sample, sidebarCollapsed: true });
    await page.goto("./#/");
    const sender = page.getByRole("region", {
      name: words["workbench.send"],
      exact: true,
    });
    const input = sender.getByRole("textbox", {
      name: words["workbench.draft"],
      exact: true,
    });
    await choose(page, words["workbench.sendEncoding"], "GBK");
    await input.fill("你好");
    await expect(
      sender.getByRole("note", { name: words["workbench.draftByteCount"] }),
    ).toHaveText("4 B");
    await page
      .getByRole("button", {
        name: `${words["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect(
      sender.getByRole("combobox", { name: words["workbench.sendEncoding"] }),
    ).toHaveText("GBK");
    await sender.getByRole("radio", { name: "HEX", exact: true }).click();
    await expect(input).toHaveValue("C4 E3 BA C3");
    await sender
      .getByRole("radio", { name: words["workbench.text"], exact: true })
      .click();
    await expect(input).toHaveValue("你好");
    await sender
      .getByRole("button", { name: words["workbench.send"], exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.at(-1)))
      .toBe("xOO6ww==");
    await choose(page, words["workbench.receiveEncoding"], "GBK");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBeGreaterThan(0);
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      receive(new Uint8Array([0xc4, 0xe3, 0xba, 0xc3])),
    );
    await expect(
      page.locator('[data-direction="rx"] .workbench-stream-content'),
    ).toHaveText("你好");
    await page
      .getByRole("button", { name: words["workbench.search"], exact: true })
      .click();
    await page
      .getByRole("textbox", { name: words["workbench.search"], exact: true })
      .fill("你好");
    await expect(
      page.locator(".workbench-stream-search").getByRole("status"),
    ).toContainText("1/1");
    await page
      .getByRole("textbox", { name: words["workbench.search"], exact: true })
      .press("Escape");
    await choose(page, words["workbench.receiveEncoding"], "UTF-8");
    await expect(
      page.locator('[data-direction="rx"] .workbench-stream-content'),
    ).not.toHaveText("你好");
    await choose(page, words["workbench.receiveEncoding"], "GBK");
    await page
      .getByRole("button", {
        name: words["workbench.tools.saveCurrentLayout"],
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.workspaceWrites.at(-1)?.views[0]
              ?.sendEncoding,
        ),
      )
      .toBe("gbk");
    expect(
      await page.evaluate(
        () =>
          window.workbenchFixture.workspaceWrites.at(-1)?.views[0]
            ?.receiveEncoding,
      ),
    ).toBe("gbk");
    const codecBox = await sender
      .getByRole("combobox", { name: words["workbench.sendEncoding"] })
      .boundingBox();
    const hexBox = await sender
      .getByRole("radio", { name: "HEX", exact: true })
      .boundingBox();
    expect(codecBox!.x - hexBox!.x - hexBox!.width).toBeLessThan(16);
    expect(Math.abs(codecBox!.y - hexBox!.y)).toBeLessThan(2);
    await page.screenshot({
      path: info.outputPath("text-encoding-controls.png"),
    });
    await input.fill("你好😀");
    await expect(
      sender.getByRole("button", {
        name: words["workbench.send"],
        exact: true,
      }),
    ).toBeDisabled();
    await expect(input).toHaveValue("你好😀");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: words["workbench.unrepresentableEncoding"] }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

for (const fail of [false, true]) {
  test(`manual receive encoding survives a ${fail ? "failed" : "late"} detector`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      language: "en",
      sidebarCollapsed: true,
    });
    const chunk = "**/assets/encoding-detection-*.js";
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route(chunk, async (route) => {
      requests++;
      await gate;
      if (fail) await route.abort();
      else await route.continue();
    });
    const label = en["workbench.receiveEncoding"];
    const field = page.getByRole("combobox", { name: label, exact: true });
    const message = page.getByText(en["workbench.encodingLoadFailed"], {
      exact: true,
    });
    const text = "串口工作台测试数据".repeat(20);
    try {
      await page.goto("./#/");
      await page
        .getByRole("button", { name: "Open Virtual serial", exact: true })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBeGreaterThan(0);
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        receive(Buffer.from(text)),
      );
      await expect(
        page.locator('[data-direction="rx"] .workbench-stream-content'),
      ).toHaveText(text);
      expect(requests).toBe(0);
      await choose(page, label, en["workbench.encodingAuto"]);
      await expect.poll(() => requests).toBe(1);
      await expect(field).toHaveText(en["workbench.encodingPending"]);
      if (fail) {
        release();
        await expect(message).toBeVisible();
        await expect(field).toHaveText(en["workbench.encodingFallback"]);
        await field.press("Enter");
        await expect(page.getByRole("listbox")).toContainText(
          en["workbench.encodingLoadFailed"],
        );
        await page.keyboard.press("Escape");
        await expect(field).toBeFocused();
      }
      await choose(page, label, "Latin-1");
      if (!fail) {
        const completed = page.waitForResponse(chunk);
        release();
        await completed;
      }
    } finally {
      release();
    }
    await expect(field).toHaveText("Latin-1");
    await expect(message).toBeHidden();
    await expect(
      page.locator('[data-direction="rx"] .workbench-stream-content'),
    ).not.toHaveText(text);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("open receive menu keeps the focused codec when candidates arrive", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 340, height: 490 });
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chunk = "**/assets/encoding-detection-*.js";
  let pending = false;
  await page.route(chunk, async (route) => {
    pending = true;
    await gate;
    await route.continue();
  });
  const text =
    "这是串口工作台的中文编码识别测试，我们正在发送接收数据并检查设备连接状态。".repeat(
      5,
    );
  const bytes = iconv.encode(text, "gbk");
  const field = page.getByRole("combobox", {
    name: en["workbench.receiveEncoding"],
  });
  const option = page.getByRole("option", { name: "GB18030", exact: true });
  const menu = page.getByRole("listbox");
  try {
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await page.evaluate(
      (events: unknown[]) => window.workbenchFixture.emitRaw(events),
      receive(bytes),
    );
    await expect(page.locator("[data-direction=rx]")).toBeVisible();
    await field.press("Enter");
    await expect.poll(() => pending).toBe(true);
    await expect(
      page.getByRole("option", { name: "UTF-8", exact: true }),
    ).toBeFocused();
    await page.keyboard.type("gb1");
    await expect(option).toBeFocused();
    await expect(menu).toContainText(en["workbench.encodingLoading"]);
    const before = await option.boundingBox();
    await menu.screenshot({ path: info.outputPath("codec-wait.png") });
    release();
    await expect(option).toHaveAccessibleDescription(/^Byte distribution/);
    await expect(option).toBeFocused();
    await expect(option).toBeInViewport({ ratio: 1 });
    await menu.screenshot({ path: info.outputPath("codec-result.png") });
    expect(await option.boundingBox()).toEqual(before);
    await page.keyboard.down("Enter");
    await expect(field).toHaveText("GB18030");
    await expect(field).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(menu).toHaveCount(0);
    await page.keyboard.up("Enter");
    await expect(
      page.locator('[data-direction="rx"] .workbench-stream-content'),
    ).toHaveText(text);
    await field.press("Enter");
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("option", { name: "Big5", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toBeFocused();
    await expect(field).toHaveText("GB18030");
    expect(
      await field
        .locator('[data-slot="select-value"]')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  } finally {
    release();
  }
});

test("a Chinese receive menu keeps its last option reachable when the first bytes arrive", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 452 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: zhCN["workbench.open"] + " Virtual serial",
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const field = page.getByRole("combobox", {
    name: zhCN["workbench.receiveEncoding"],
  });
  const menu = page.getByRole("listbox");
  const last = menu.getByRole("option", { name: "UTF-16 BE" });
  await field.press("Enter");
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText(zhCN["workbench.encodingSampleBytes"]);
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  // Chromium 对滚动位置取整，24 px 选项底边可能相差不足半个像素。
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await page.screenshot({ path: info.outputPath("codec-before-bom.png") });
  const initialY = (await last.boundingBox())!.y;
  const bytes = Buffer.from("\ufeff串口测试\n", "utf16le");
  await page.evaluate(
    (events: unknown[]) => window.workbenchFixture.emitRaw(events),
    receive(bytes),
  );
  const utf16 = menu.getByRole("option", { name: "UTF-16 LE" });
  await expect(utf16).toHaveAccessibleDescription(
    zhCN["workbench.encodingEvidenceBom"],
  );
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await expect(last.getByText("UTF-16 BE", { exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(
    Math.abs((await last.boundingBox())!.y - initialY),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("codec-last.png") });
  await last.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
  });
  await expect(last).toBeFocused();
  await page.keyboard.press("Home");
  await expect(
    menu.getByRole("option", { name: zhCN["workbench.encodingAuto"] }),
  ).toBeFocused();
  await expect(menu).toContainText("串口测试\\n");
  await menu.screenshot({ path: info.outputPath("codec-bom-zh.png") });
  expect(
    await menu.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveText(
    zhCN["workbench.encodingAutoShort"] + " · UTF-16 LE",
  );
  await page
    .locator(".workbench-receive-toolbar")
    .screenshot({ path: info.outputPath("codec-trigger.png") });
  expect(
    await field
      .locator('[data-slot="select-value"]')
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(field).toHaveAttribute("title", /UTF-16 LE/);
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).toHaveText("串口测试");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("auto receive detection handles split GBK data and UTF-16 sends include an encoded line ending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await choose(
    page,
    en["workbench.receiveEncoding"],
    en["workbench.encodingAuto"],
  );
  await expect(
    page.getByRole("combobox", { name: en["workbench.receiveEncoding"] }),
  ).toHaveText(en["workbench.encodingPending"]);
  const receiveEncoding = page.getByRole("combobox", {
    name: en["workbench.receiveEncoding"],
  });
  await receiveEncoding.click();
  const empty = page.getByRole("listbox");
  await expect(
    empty.getByRole("option", {
      name: en["workbench.encodingAuto"],
      exact: true,
    }),
  ).toBeFocused();
  await expect(empty).not.toContainText(en["workbench.encodingSampleBytes"]);
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBeGreaterThan(0);
  const text =
    "这是串口工作台的中文编码识别测试，我们正在发送接收数据并检查设备连接状态。".repeat(
      5,
    );
  const bytes = iconv.encode(text, "gbk");
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    receive(bytes),
  );
  await expect(
    page.getByRole("combobox", { name: en["workbench.receiveEncoding"] }),
  ).toHaveText("Auto · GB18030");
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).toHaveText(text);
  const subscriptions = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions.length,
  );
  await choose(page, en["workbench.receiveEncoding"], "Latin-1");
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).not.toHaveText(text);
  await receiveEncoding.click();
  await expect(
    page.getByText("Detected candidates", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText(`Sample bytes ${bytes.length}`, { exact: true }),
  ).toBeVisible();
  const gb18030 = page.getByRole("option", { name: "GB18030", exact: true });
  await expect(gb18030).toHaveAccessibleDescription(
    /^Byte distribution \d+\/100$/,
  );
  const menu = page.getByRole("listbox");
  const prefix = bytes.subarray(0, 12);
  const hex = prefix.toString("hex").toUpperCase().match(/../g)?.join(" ");
  await expect(menu).toContainText(`HEX ${hex} …`);
  await expect(
    menu.getByRole("option", { name: "Latin-1", exact: true }),
  ).toContainText(prefix.toString("latin1"));
  await expect(gb18030).toContainText(text.slice(0, 6));
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).not.toHaveText(text);
  await gb18030.click();
  await expect(
    page.locator('[data-direction="rx"] .workbench-stream-content'),
  ).toHaveText(text);
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(subscriptions);
  await page
    .getByRole("button", { name: en["workbench.search"], exact: true })
    .click();
  const search = page.getByRole("textbox", {
    name: en["workbench.search"],
    exact: true,
  });
  const status = page.locator(".workbench-stream-search").getByRole("status");
  await search.fill("串口");
  await expect(status).toContainText("1/5");
  await search.press("Enter");
  await expect(status).toContainText("2/5");
  await choose(page, en["workbench.receiveEncoding"], "GBK");
  await expect(receiveEncoding).toHaveText("GBK");
  await expect(status).toContainText("2/5");
  await search.press("Enter");
  await expect(status).toContainText("3/5");
  await search.press("Escape");
  await choose(
    page,
    en["workbench.receiveEncoding"],
    en["workbench.encodingAuto"],
  );
  await page
    .getByRole("button", {
      name: en["workbench.tools.saveCurrentLayout"],
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.workspaceWrites.at(-1)?.views[0]
            ?.receiveEncoding === null,
      ),
    )
    .toBe(true);
  await choose(page, en["workbench.sendEncoding"], "UTF-16 LE");
  await choose(page, en["workbench.lineEnding"], "CRLF");
  const sender = page.getByRole("region", { name: "Send", exact: true });
  await sender
    .getByRole("textbox", { name: en["workbench.draft"], exact: true })
    .fill("A");
  await expect(
    sender.getByRole("note", { name: en["workbench.draftByteCount"] }),
  ).toHaveText("6 B");
  await sender.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(
    sender.getByRole("textbox", { name: en["workbench.draft"], exact: true }),
  ).toHaveValue("41 00");
  await expect(
    sender.getByRole("note", { name: en["workbench.draftByteCount"] }),
  ).toHaveText("6 B");
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.at(-1)))
    .toBe(Buffer.from([65, 0, 13, 0, 10, 0]).toString("base64"));
});
