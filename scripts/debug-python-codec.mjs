import { Worker } from "node:worker_threads";
import { codecInput } from "./codec-debug-input.mjs";

if (process.argv.length !== 5)
  throw new Error(
    "Usage: node scripts/debug-python-codec.mjs <file.py> encode|decode <hex>",
  );
const input = await codecInput(...process.argv.slice(2));
if (input.source.includes("\0")) throw new Error("NUL in Python source");
const worker = new Worker(
  new URL(
    "../packages/plugin-sdk/examples/reference-python-codec/debug.mjs",
    import.meta.url,
  ),
  { workerData: input },
);
let received = false;
const timer = setTimeout(() => {
  console.error("MicroPython codec did not stop within 5 seconds");
  process.exitCode = 1;
  void worker.terminate();
}, 5000);
worker.once("message", (message) => {
  received = true;
  if (message.event === "exception") process.exitCode = 1;
  console.log(JSON.stringify(message));
});
worker.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
worker.on("exit", (code) => {
  clearTimeout(timer);
  if (code !== 0 || !received) process.exitCode = 1;
});
