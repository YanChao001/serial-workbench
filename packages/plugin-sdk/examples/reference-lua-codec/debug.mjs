import { lua, to_jsstring, to_luastring } from "fengari";
import { parentPort, workerData } from "node:worker_threads";
import { runCodec } from "./engine.mjs";

const { source, direction, bytes, breakpoints, control } = workerData;
const lines = new Set(breakpoints);
const info = to_luastring("ln");

function locals(state, frame) {
  const entries = [];
  for (let n = 1; entries.length < 24; n++) {
    const key = lua.lua_getlocal(state, frame, n);
    if (!key) break;
    try {
      const name = to_jsstring(key);
      if (name.startsWith("(")) continue;
      const kind = lua.lua_type(state, -1);
      const type = to_jsstring(lua.lua_typename(state, kind));
      const item = { name, type };
      if (kind === lua.LUA_TNUMBER) {
        const number = lua.lua_tonumber(state, -1);
        item.value = Number.isFinite(number) ? number : String(number);
      } else if (kind === lua.LUA_TBOOLEAN)
        item.value = lua.lua_toboolean(state, -1);
      else if (kind === lua.LUA_TNIL) item.value = null;
      else if (kind === lua.LUA_TSTRING) {
        const data = lua.lua_tolstring(state, -1);
        item.value = Buffer.from(data.subarray(0, 64)).toString("hex");
        item.byteLength = data.length;
      }
      entries.push(item);
    } finally {
      lua.lua_pop(state, 1);
    }
  }
  return entries;
}

let stepDepth = -1;
function onLine(state, event) {
  const breakpoint = lines.has(event.currentline);
  if (!breakpoint && stepDepth < 0) return;
  const stack = [];
  for (let level = 0; ; level++) {
    const frame = new lua.lua_Debug();
    if (!lua.lua_getstack(state, level, frame)) break;
    stack.push(frame);
    if (!breakpoint && stack.length > stepDepth) return;
  }
  const frames = stack.slice(0, 24).map((frame) => {
    lua.lua_getinfo(state, info, frame);
    return {
      line: frame.currentline,
      name: frame.name ? to_jsstring(frame.name) : null,
      locals: locals(state, frame),
    };
  });
  // Only this worker waits. The controller owns cancellation and the running-time limit.
  Atomics.store(control, 0, 0);
  parentPort.postMessage({ event: "paused", frames });
  Atomics.wait(control, 0, 0);
  const command = workerData.commands[Atomics.load(control, 0) - 1];
  const depths = {
    step: Infinity,
    next: stack.length,
    out: stack.length - 1,
    continue: -1,
  };
  stepDepth = depths[command];
}
const result = runCodec(source, direction, bytes, (state) =>
  lua.lua_sethook(state, onLine, lua.LUA_MASKLINE, 0),
);
if (result.status !== "ok") throw new Error("Lua codec failed");
parentPort.postMessage({
  event: "result",
  hex: Buffer.from(result.bytesBase64, "base64").toString("hex"),
});
