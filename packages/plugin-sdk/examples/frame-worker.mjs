import { workerData, isMainThread } from "node:worker_threads";
import { frameCodec } from "./frame-codec.ts";
export function registerCodec(actionId, load) {
  // Only the supervised worker initializes the interpreter.
  if (!isMainThread && workerData?.port) {
    const { port } = workerData;
    port.once("message", async ({ direction, bytes }) => {
      try {
        const { convert } = await load();
        port.postMessage(await convert(direction, bytes));
      } catch {
        port.postMessage({ status: "scriptError" });
      } finally {
        port.close();
      }
    });
  }
  return frameCodec(actionId);
}
