import { parentPort, workerData } from "node:worker_threads";
import { runCodec } from "./engine.mjs";

const { source, direction, bytes } = workerData;
let phase = "load";
try {
  const output = await runCodec(
    source,
    direction,
    bytes,
    undefined,
    (stage) => {
      phase = stage;
    },
  );
  parentPort.postMessage({
    event: "result",
    hex: Buffer.from(output.bytesBase64, "base64").toString("hex"),
  });
} catch (error) {
  if (error.name !== "PythonError") throw error;
  const lines = source.split(/\r\n?|\n/);
  const trace = error.message.trimEnd().split("\n");
  const frames = [];
  if (trace[0]?.startsWith("Traceback")) trace.shift();
  // The call and output validator run in separate snippets with their own line 1.
  while (trace[0]?.startsWith('  File "')) {
    const match = /^ {2}File "<stdin>", line (\d+)(?:, in (.*))?$/.exec(
      trace.shift(),
    );
    if (!match) continue;
    const line = Number(match[1]);
    frames.push({
      line,
      name: match[2] ?? "<module>",
      source: lines[line - 1]?.slice(0, 240),
    });
  }
  if (phase !== "load") frames.shift();
  parentPort.postMessage({
    event: "exception",
    phase,
    frames: frames.reverse().slice(0, 24),
    message: trace.join("\n").slice(0, 1024),
  });
}
