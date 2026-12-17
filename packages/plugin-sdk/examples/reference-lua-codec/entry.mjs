import { workerData, isMainThread } from "node:worker_threads";
export { register } from "./main.ts";

// Only the supervised worker initializes the interpreter.
if (!isMainThread && workerData?.port) {
  const { port } = workerData;
  port.once("message", async ({ direction, bytes }) => {
    try {
      const { convert } = await import("./runtime.mjs");
      port.postMessage(convert(direction, bytes));
    } catch {
      port.postMessage({ status: "scriptError" });
    } finally {
      port.close();
    }
  });
}
