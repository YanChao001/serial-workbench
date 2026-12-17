import source from "./codec.lua";
import { runCodec } from "./engine.mjs";

export function convert(direction, bytes) {
  return runCodec(source, direction, bytes);
}
