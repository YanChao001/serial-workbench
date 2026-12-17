import { registerCodec } from "../frame-worker.mjs";
export const register = registerCodec(
  "swb.market.lua-codec.convert",
  () => import("./runtime.mjs"),
);
