import { mkdir, readFile, writeFile } from "node:fs/promises";
import { localArchive } from "./pack-local-plugin.mjs";

export async function packageCodec(root, module, resources = []) {
  const manifest = await readFile(root + "/manifest.json");
  return localArchive(manifest, [
    ["LICENSE", await readFile("LICENSE")],
    ["NOTICE", await readFile("NOTICE")],
    [JSON.parse(manifest).main, module],
    ...resources,
  ]);
}
export async function buildArchive(language, ext, pack) {
  const [path, out, ...extra] = process.argv.slice(2);
  if (extra.length || (path && !out))
    throw new Error(
      "Usage: node scripts/build-" +
        language +
        "-codec.mjs [codec." +
        ext +
        " output.zip]",
    );
  const dir = ".cache/plugin-sdk/examples/reference-" + language + "-codec";
  if (!path) await mkdir(dir, { recursive: true });
  const file = out ?? dir + "/" + language + "-codec.zip";
  await writeFile(file, await pack(path), {
    flag: out ? "wx" : "w",
  });
  console.log("Local " + language + " codec:", file);
  if (!path) {
    const sensor =
      "packages/plugin-sdk/examples/reference-" +
      language +
      "-codec/sensor." +
      ext;
    await writeFile(dir + "/sensor.zip", await pack(sensor));
  }
}
