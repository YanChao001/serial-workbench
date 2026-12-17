import { MessageChannel } from "node:worker_threads";
import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";

type Result =
  | { status: "ok"; bytesBase64: string }
  | { status: "invalid" | "scriptError" | "timeout" };

export const register: NodeRegister = (context) => {
  context.actions.register<Result>(
    "swb.market.lua-codec.convert",
    async ({ params }, task) => {
      task.signal.throwIfAborted();
      const { direction, bytesBase64 } = params;
      if (
        (direction !== "encode" && direction !== "decode") ||
        typeof bytesBase64 !== "string" ||
        bytesBase64.length > 21848
      )
        return { status: "invalid" };
      const bytes = Buffer.from(bytesBase64, "base64");
      if (bytes.length > 16384 || bytes.toString("base64") !== bytesBase64)
        return { status: "invalid" };
      const { port1, port2 } = new MessageChannel();
      try {
        const worker = context.workers.start("dist/main.mjs", port2);
        try {
          const result = await new Promise<Result>((resolve) => {
            const abort = () => port1.close();
            task.signal.addEventListener("abort", abort, { once: true });
            const timer = setTimeout(
              () => resolve({ status: "timeout" }),
              1500,
            );
            port1.once("close", () => {
              task.signal.removeEventListener("abort", abort);
              clearTimeout(timer);
              resolve({ status: "scriptError" });
            });
            port1.once("message", (value: Result) => {
              clearTimeout(timer);
              resolve(value);
            });
            port1.postMessage({ direction, bytes });
          });
          task.signal.throwIfAborted();
          return result;
        } finally {
          await worker.terminate();
        }
      } finally {
        port1.close();
        port2.close();
      }
    },
  );
  return () => {};
};
