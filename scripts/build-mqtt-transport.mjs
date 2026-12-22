import { mkdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { licenses } from "./bundle-licenses.mjs";
import { packageCodec } from "./frame-codec-package.mjs";

export async function buildMqttTransport() {
  const root = "packages/plugin-sdk/examples/reference-mqtt";
  const out = ".cache/plugin-sdk/examples/reference-mqtt";
  const result = await build({
    entryPoints: [root + "/main.ts"],
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    legalComments: "inline",
    metafile: true,
    write: false,
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    define: {
      "process.env.WS_NO_BUFFER_UTIL": JSON.stringify("1"),
      "process.env.WS_NO_UTF_8_VALIDATE": JSON.stringify("1"),
    },
  });
  const code = Buffer.from(
    (await licenses(result.metafile.inputs)) + result.outputFiles[0].text,
  );
  await mkdir(out, { recursive: true });
  await writeFile(out + "/main.mjs", code);
  await writeFile(out + "/mqtt.zip", await packageCodec(root, code));
}
if (import.meta.main) await buildMqttTransport();
