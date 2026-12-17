// Run from the repository root. Only trusted, local codec sources are supported.
import { codecInput } from "./codec-debug-input.mjs";
import { createInterface } from "node:readline";
import { Worker } from "node:worker_threads";

export async function debugCodec(language) {
  const python = language === "python";
  const [file, direction, hex, points, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    ((!python || points !== undefined) &&
      !/^[1-9]\d*(?:,[1-9]\d*)*$/.test(points ?? ""))
  ) {
    throw new Error(
      python
        ? "Usage: node scripts/debug-python-codec.mjs <file.py> encode|decode <hex> [line[,line...]]"
        : "Usage: node scripts/debug-lua-codec.mjs <file.lua> encode|decode <hex> <line[,line...]>",
    );
  }
  const { source, bytes } = await codecInput(file, direction, hex);
  if (python && source.includes("\0")) throw new Error("NUL in Python source");
  const breakpoints = points?.split(",").map(Number) ?? [];
  const text = source.split(/\r\n?|\n/);
  if (breakpoints.some((line) => line > text.length))
    throw new Error("Breakpoint outside source");
  const commands = ["step", "next", "out", "continue", "quit"];
  const control = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(
    new URL(
      `../packages/plugin-sdk/examples/reference-${language}-codec/debug.mjs`,
      import.meta.url,
    ),
    {
      workerData: {
        source,
        direction,
        bytes,
        breakpoints,
        control,
        commands,
      },
    },
  );

  let input;
  let lines;
  let finished = false;
  let cancelled = false;
  const timeout = () =>
    setTimeout(() => {
      console.error(
        (python ? "MicroPython" : "Lua") +
          " codec did not stop within 5 seconds",
      );
      process.exitCode = 1;
      void worker.terminate();
    }, 5000);
  let deadline = timeout();
  worker.on("message", async (message) => {
    if (message.event !== "paused") {
      finished = message.event === "result";
      console.log(JSON.stringify(message));
      return;
    }
    clearTimeout(deadline);
    if (!input) {
      input = createInterface({ input: process.stdin, crlfDelay: Infinity });
      lines = input[Symbol.asyncIterator]();
    }
    for (const frame of message.frames)
      frame.source = text[frame.line - 1]?.slice(0, 240);
    console.log(JSON.stringify(message));
    for (;;) {
      if (process.stdin.isTTY) console.error(commands.join(" | "));
      const { done, value } = await lines.next();
      const command = done ? "quit" : value.trim();
      if (command === "quit") {
        cancelled = true;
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
  worker.on("exit", (code) => {
    if (!cancelled && (code !== 0 || !finished)) process.exitCode = 1;
    clearTimeout(deadline);
    input?.close();
  });
}
