import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import JSZip from "jszip";
export async function packageCodec(root, module, resources = []) {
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
    ...resources,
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
