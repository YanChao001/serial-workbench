import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import JSZip from "jszip";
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
  const module = await buildLuaCodec(path);
  const manifest = await readFile(root + "/manifest.json");
  const { id, version, main } = JSON.parse(manifest);
  const zip = new JSZip();
  const date = new Date("2000-01-01T00:00:00Z");
  const add = (name, bytes) =>
    zip.file(name, bytes, { date, createFolders: false });
  const entries = [
    ["LICENSE", await readFile("LICENSE")],
    ["NOTICE", await readFile("NOTICE")],
    [main, module],
    ["manifest.json", manifest],
  ];
  const files = entries.map(([path, bytes]) => {
    add(path, bytes);
    return {
      path,
      size: String(bytes.length),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
  add(
    "integrity.json",
    JSON.stringify({
      schemaVersion: "0.1",
      id,
      version,
      source: "local",
      keyId: "local-unverified",
      files,
    }),
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [path, out, ...extra] = process.argv.slice(2);
  if (extra.length || (path && !out))
    throw new Error(
      "Usage: node scripts/build-lua-codec.mjs [codec.lua output.zip]",
    );
  const dir = ".cache/plugin-sdk/examples/reference-lua-codec";
  if (!path) await mkdir(dir, { recursive: true });
  const file = out ?? dir + "/lua-codec.zip";
  await writeFile(file, await packageLuaCodec(path), {
    flag: out ? "wx" : "w",
  });
  console.log("Local Lua codec:", file);
}
