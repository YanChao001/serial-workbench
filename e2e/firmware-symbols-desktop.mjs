import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";
import { decodeFirmware } from "@serial-workbench/plugin-sdk/firmware-symbols";

// 只加载桌面前端的实际 Worker，不启动 Tauri 或访问本机串口。
const assets = new URL("../dist/assets/", import.meta.url);
const files = await readdir(assets);
const workers = files.filter(
  (name) => name.startsWith("firmware-symbols.worker-") && name.endsWith(".js"),
);
assert.equal(workers.length, 1, "Run pnpm build first");
const worker = workers[0];
const panel = files.find(
  (name) => name.startsWith("firmware-symbols-") && name.endsWith(".js"),
);
assert.ok(
  panel && (await readFile(new URL(panel, assets), "utf8")).includes(worker),
  "Desktop panel must reference the shipped worker",
);

const body = await readFile(new URL(worker, assets));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const origin = "http://127.0.0.1/";
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === origin)
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html>",
      });
    if (url === origin + worker)
      return route.fulfill({ body, contentType: "text/javascript" });
    return route.abort();
  });
  await page.goto(origin);
  for (const sample of ["symbol-demo", "symbol-demo-v5"]) {
    const image = Buffer.from(
      await readFile(
        new URL("../scripts/fixtures/" + sample + ".base64", import.meta.url),
        "utf8",
      ),
      "base64",
    );
    const digest = createHash("sha256").update(image).digest("hex");
    for (const sha of [digest, "0".repeat(64)]) {
      const report = sha + " 0x1014 0x1040 0x1054 0x1014";
      const expected = await decodeFirmware(image, report);
      if (sha === digest)
        assert.deepEqual(
          expected.rows.map((row) => row.source?.line),
          [2, 6, undefined, 2],
        );
      else assert.equal(expected.error, "mismatch");
      const actual = await page.evaluate(
        ({ worker, bytes, report }) =>
          new Promise((resolve, reject) => {
            const task = new Worker(worker, { type: "module" });
            const timer = setTimeout(() => {
              task.terminate();
              reject(new Error("Worker timeout"));
            }, 10000);
            task.onerror = (event) => {
              clearTimeout(timer);
              task.terminate();
              reject(new Error(event.message));
            };
            task.onmessage = ({ data }) => {
              clearTimeout(timer);
              task.terminate();
              resolve(data);
            };
            task.postMessage({
              image: new File([new Uint8Array(bytes)], "sample.elf"),
              report: new File([report], "crash.txt"),
            });
          }),
        { worker, bytes: [...image], report },
      );
      assert.deepEqual(actual, expected);
    }
    console.log(sample + " matched SDK for correct and mismatched builds");
  }
} finally {
  await browser.close();
}
