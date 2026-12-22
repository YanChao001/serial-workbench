import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { build } from "esbuild";
import { licenses } from "./bundle-licenses.mjs";
import { packLocalPlugin, writeLocalPlugin } from "./pack-local-plugin.mjs";

const root = "packages/plugin-sdk/examples/reference-bluez";

// dbus-native 的 Bun 文件描述符传输在 Node 上始终返回 null，继续使用普通 Unix 套接字。
// 将 CommonJS 的内置模块引用固定在构建时，ESM 入口无需开放动态 require。
const nodeTransport = {
  name: "bluez-node-transport",
  setup(builder) {
    builder.onLoad(
      { filter: /[\\/]dbus-native[\\/]lib[\\/]transport-bun\.js$/ },
      () => ({ contents: "module.exports = { connect: () => null };" }),
    );
    builder.onResolve({ filter: /.*/ }, ({ kind, path }) => {
      if (kind === "require-call" && isBuiltin(path))
        return { path, namespace: "node-builtin" };
    });
    builder.onLoad({ filter: /.*/, namespace: "node-builtin" }, ({ path }) => ({
      contents: `module.exports = process.getBuiltinModule(${JSON.stringify(path)});`,
    }));
  },
};

async function compile({ main }, stdin) {
  const result = await build({
    ...(stdin
      ? { stdin: { ...stdin, resolveDir: root } }
      : { entryPoints: [root + "/main.ts"] }),
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    legalComments: "inline",
    metafile: true,
    write: false,
    plugins: [nodeTransport],
  });
  const code = result.outputFiles[0].text;
  const [output] = Object.values(result.metafile.outputs);
  if (
    code.includes("Dynamic require of") ||
    output.imports.some(
      ({ kind, path }) => kind !== "import-statement" || !isBuiltin(path),
    )
  )
    throw new Error("BlueZ requires a self-contained Node ESM bundle");
  const notices = await licenses(result.metafile.inputs);
  return {
    files: new Map([
      [main, Buffer.from(notices + code)],
      ["LICENSE", await readFile("LICENSE")],
      ["NOTICE", await readFile("NOTICE")],
    ]),
  };
}

export function packBluez(stdin) {
  return packLocalPlugin(root, [], (spec) => compile(spec, stdin));
}

if (import.meta.main) {
  const [path, ...extra] = process.argv.slice(2);
  if (!path || extra.length)
    throw new Error("Usage: pnpm plugin-sdk:bluez <new.zip>");
  await writeLocalPlugin(path, await packBluez());
}
