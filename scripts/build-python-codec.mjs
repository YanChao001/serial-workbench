import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { buildArchive, packageCodec } from "./frame-codec-package.mjs";
const root = "packages/plugin-sdk/examples/reference-python-codec";
const runtime = createRequire(
  new URL("../packages/plugin-sdk/package.json", import.meta.url),
).resolve("@micropython/micropython-webassembly-pyscript");
export async function packagePythonCodec(path = root + "/codec.py") {
  const data = await readFile(path);
  if (!data.length || data.length > 65536 || data.includes(0))
    throw new Error("Expected 1–65536 bytes of Python source without NUL");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(data);
  const { loadMicroPython } = await import(pathToFileURL(runtime).href);
  const mp = await loadMicroPython();
  mp.globals.set("source", source);
  mp.runPython("compile(source, 'codec.py', 'exec')");
  const license = await readFile(root + "/MICROPYTHON-LICENSE.txt", "utf8");
  const bundle = await build({
    entryPoints: [root + "/entry.mjs"],
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    // The bundled interpreter would treat the worker entry as its own CLI.
    define: { "process.argv": '["node"]' },
    plugins: [
      {
        name: "fixed-codec",
        setup(builder) {
          builder.onLoad({ filter: /codec\.py$/ }, () => ({
            contents: source,
            loader: "text",
          }));
        },
      },
    ],
    banner: {
      js: license
        .split("\n")
        .map((line) => "// " + line)
        .join("\n"),
    },
    write: false,
  });
  return packageCodec(root, bundle.outputFiles[0].contents, [
    [
      "dist/micropython.wasm",
      await readFile(resolve(dirname(runtime), "micropython.wasm")),
    ],
  ]);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await buildArchive("python", "py", packagePythonCodec);
}
