import { runCodec } from "./engine.mjs";
import { fileURLToPath } from "node:url";
import source from "./codec.py";
export function convert(direction, bytes) {
  return runCodec(
    source,
    direction,
    bytes,
    fileURLToPath(new URL("./micropython.wasm", import.meta.url)),
  );
}
