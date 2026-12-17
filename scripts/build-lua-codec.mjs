import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { packageCodec, buildArchive } from "./frame-codec-package.mjs";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const root = "packages/plugin-sdk/examples/reference-lua-codec";
const require = createRequire(
  new URL("../" + root + "/entry.mjs", import.meta.url),
);
const fengari = require.resolve("fengari");
const sprintf = createRequire(fengari).resolve("sprintf-js");
export async function buildLuaCodec(path = root + "/codec.lua") {
  const data = await readFile(path);
  if (!data.length || data.length > 65536)
    throw new Error("Expected 1–65536 bytes of Lua source");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
  // Compile text without executing the codec or exposing any Host APIs.
  const { lua, lauxlib, to_luastring, to_jsstring } = require(fengari);
  const state = lauxlib.luaL_newstate();
  try {
    const text = to_luastring(source);
    if (
      lauxlib.luaL_loadbufferx(
        state,
        text,
        text.length,
        to_luastring("@codec.lua"),
        to_luastring("t"),
      ) !== lua.LUA_OK
    )
      throw new SyntaxError(to_jsstring(lua.lua_tolstring(state, -1)));
  } finally {
    lua.lua_close(state);
  }
  const notices = await Promise.all(
    [fengari, sprintf].map((module) =>
      readFile(resolve(dirname(module), "../LICENSE"), "utf8"),
    ),
  );
  const bundle = await build({
    entryPoints: [root + "/entry.mjs"],
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,

    define: { process: "undefined", "process.env.FENGARICONF": "undefined" },
    plugins: [
      {
        name: "fixed-codec",
        setup(builder) {
          builder.onLoad({ filter: /codec\.lua$/ }, () => ({
            contents: source,
            loader: "text",
          }));
        },
      },
    ],
    banner: { js: notices.map((text) => "/*!\n" + text + "\n*/").join("\n") },
    write: false,
  });
  return bundle.outputFiles[0].contents;
}

export async function packageLuaCodec(path) {
  return packageCodec(root, await buildLuaCodec(path));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await buildArchive("lua", "lua", packageLuaCodec);
}
