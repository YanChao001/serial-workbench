import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { packageCodec } from "./frame-codec-package.mjs";

async function licenses(inputs) {
  const roots = new Set();
  for (const file of Object.keys(inputs)) {
    const parts = file.split("/");
    const start = parts.lastIndexOf("node_modules") + 1;
    if (start)
      roots.add(
        parts
          .slice(0, start + (parts[start].startsWith("@") ? 2 : 1))
          .join("/"),
      );
  }
  const notices = [];
  for (const root of [...roots].sort()) {
    const { name, version, license } = JSON.parse(
      await readFile(root + "/package.json", "utf8"),
    );
    const files = (await readdir(root)).filter((f) =>
      /^(licen[cs]e|notice|copying)(\..*)?$/i.test(f),
    );
    if (!files.length)
      throw Error("Missing license: " + name + " " + version + " " + license);
    notices.push(name + " " + version);
    for (const file of files.sort())
      notices.push(await readFile(root + "/" + file, "utf8"));
  }
  return (
    notices
      .join("\n")
      .split(/\r?\n/)
      .map((line) => "// " + line)
      .join("\n") + "\n"
  );
}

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
