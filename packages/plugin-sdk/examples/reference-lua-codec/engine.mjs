import { lua, lauxlib, lualib, to_luastring } from "fengari";

export function runCodec(source, direction, bytes, observe) {
  const state = lauxlib.luaL_newstate();
  const failed = { status: "scriptError" };
  try {
    for (const [name, open] of [
      ["_G", lualib.luaopen_base],
      ["string", lualib.luaopen_string],
      ["math", lualib.luaopen_math],
      ["table", lualib.luaopen_table],
      ["utf8", lualib.luaopen_utf8],
    ]) {
      lauxlib.luaL_requiref(state, to_luastring(name), open, true);
      lua.lua_pop(state, 1);
    }
    for (const key of ["load", "loadfile", "dofile", "print"]) {
      lua.lua_pushnil(state);
      lua.lua_setglobal(state, to_luastring(key));
    }
    observe?.(state);
    const text = to_luastring(source);
    if (
      lauxlib.luaL_loadbufferx(
        state,
        text,
        text.length,
        to_luastring("@codec.lua"),
        to_luastring("t"),
      ) !== lua.LUA_OK ||
      lua.lua_pcall(state, 0, 0, 0) !== lua.LUA_OK
    )
      return failed;
    lua.lua_getglobal(state, to_luastring(direction));
    lua.lua_pushlstring(state, bytes, bytes.length);
    if (
      lua.lua_pcall(state, 1, 1, 0) !== lua.LUA_OK ||
      lua.lua_type(state, -1) !== lua.LUA_TSTRING
    )
      return failed;
    const output = lua.lua_tolstring(state, -1);
    if (output.length > 16384) return failed;
    return {
      status: "ok",
      bytesBase64: Buffer.from(output).toString("base64"),
    };
  } finally {
    lua.lua_close(state);
  }
}
