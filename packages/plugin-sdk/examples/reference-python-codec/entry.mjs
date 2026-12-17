import { registerCodec } from "../frame-worker.mjs";
export const register = registerCodec(
  "swb.market.python-codec.convert",
  () => import("./runtime.mjs"),
);
