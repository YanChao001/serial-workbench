import assert from "node:assert/strict";
import { once } from "node:events";

export async function startRenderingTrace(cdp, includedCategories) {
  await cdp.send("Tracing.start", {
    traceConfig: { includedCategories },
    transferMode: "ReturnAsStream",
    streamCompression: "gzip",
  });
  return async () => {
    const completed = once(cdp, "Tracing.tracingComplete");
    await cdp.send("Tracing.end");
    const [{ stream, dataLossOccurred }] = await completed;
    assert.ok(
      stream && !dataLossOccurred,
      "Expected a complete rendering trace",
    );
    const chunks = [];
    try {
      let eof;
      do {
        const result = await cdp.send("IO.read", { handle: stream });
        chunks.push(
          Buffer.from(result.data, result.base64Encoded ? "base64" : "utf8"),
        );
        eof = result.eof;
      } while (!eof);
    } finally {
      await cdp.send("IO.close", { handle: stream });
    }
    return Buffer.concat(chunks);
  };
}
