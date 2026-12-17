// Run from the repository root. Only trusted, local codec sources are supported.
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { Worker } from "node:worker_threads";

const [file, direction, hex, points, ...extra] = process.argv.slice(2);
if (
  extra.length ||
  !file ||
  !["encode", "decode"].includes(direction) ||
  typeof hex !== "string" ||
  hex.length > 32768 ||
  !/^(?:[0-9a-f]{2})*$/i.test(hex) ||
  !/^[1-9]\d*(?:,[1-9]\d*)*$/.test(points ?? "")
) {
  throw new Error(
    "Usage: node scripts/debug-lua-codec.mjs <file.lua> encode|decode <hex> <line[,line...]>",
  );
}
const data = await readFile(file);
if (!data.length || data.length > 65536)
  throw new Error("Expected 1–65536 bytes of Lua source");
const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
const breakpoints = points.split(",").map(Number);
const text = source.split(/\r\n?|\n/);
if (breakpoints.some((line) => line > text.length))
  throw new Error("Breakpoint outside source");
const commands = ["step", "next", "out", "continue", "quit"];
const control = new Int32Array(new SharedArrayBuffer(4));
const worker = new Worker(
  new URL(
    "../packages/plugin-sdk/examples/reference-lua-codec/debug.mjs",
    import.meta.url,
  ),
  {
    workerData: {
      source,
      direction,
      bytes: Buffer.from(hex, "hex"),
      breakpoints,
      control,
      commands,
    },
  },
);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const lines = input[Symbol.asyncIterator]();
const timeout = () =>
  setTimeout(() => {
    console.error("Lua codec did not stop within 5 seconds");
    process.exitCode = 1;
    void worker.terminate();
  }, 5000);
let deadline = timeout();
worker.on("message", async (message) => {
  clearTimeout(deadline);
  if (message.event === "result") {
    console.log(JSON.stringify(message));
    return;
  }
  for (const frame of message.frames)
    frame.source = text[frame.line - 1]?.slice(0, 240);
  console.log(JSON.stringify(message));
  for (;;) {
    if (process.stdin.isTTY) console.error(commands.join(" | "));
    const { done, value } = await lines.next();
    const command = done ? "quit" : value.trim();
    if (command === "quit") {
      await worker.terminate();
      console.log(JSON.stringify({ event: "cancelled" }));
      return;
    }
    const code = commands.indexOf(command) + 1;
    if (!code) {
      console.error("Expected " + commands.join(" | "));
      continue;
    }
    deadline = timeout();
    Atomics.store(control, 0, code);
    Atomics.notify(control, 0);
    return;
  }
});
worker.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
worker.on("exit", () => {
  clearTimeout(deadline);
  input.close();
});
