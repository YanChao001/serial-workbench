import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { chromium } from "@playwright/test";
import { observeTheme } from "./observe-theme.mjs";

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const lines = input[Symbol.asyncIterator]();

async function command(phase) {
  const line = await lines.next();
  assert.ok(!line.done, "Missing theme phase");
  const value = JSON.parse(line.value);
  assert.equal(value.phase, phase);
  return value;
}

let stage = "pair";
let browser;
try {
  const entry = await command("base");
  browser = await chromium.launch({ headless: true });
  const observe = await observeTheme(browser, entry);
  for (const phase of [
    "base",
    "selected",
    "disabled",
    "reenabled",
    "uninstalled",
    "reinstalled",
    "restored",
    "revoked",
    "done",
  ]) {
    stage = phase;
    if (phase !== "base") await command(phase);
    if (phase !== "done") await observe(phase);
    process.stdout.write(JSON.stringify({ phase }) + "\n");
  }
} catch {
  console.error("Paired browser theme check failed during", stage);
  process.exitCode = 1;
} finally {
  input.close();
  process.stdin.pause();
  await browser?.close();
}
