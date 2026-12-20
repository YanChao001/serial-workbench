import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";

const MiB = 1024 * 1024;

// Shared by the staged SDK command and the bundled reference examples.
export async function localArchive(manifest, entries) {
  const { id, version } = JSON.parse(manifest);
  const zip = new JSZip();
  const date = new Date("2000-01-01T00:00:00Z");
  const add = (name, bytes) =>
    zip.file(name, bytes, { date, createFolders: false });
  // Rust compares UTF-8 paths by byte, independently of the build locale.
  const files = [...entries, ["manifest.json", manifest]]
    .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(([path, bytes]) => {
      add(path, bytes);
      return {
        path,
        size: String(bytes.length),
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
    });
  const integrity = JSON.stringify({
    schemaVersion: "0.1",
    id,
    version,
    source: "local",
    keyId: "local-unverified",
    files,
  });
  if (Buffer.byteLength(integrity) > MiB)
    throw new Error("integrity.json exceeds 1 MiB");
  add("integrity.json", integrity);
  const archive = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
  if (archive.length > 256 * MiB) throw new Error("Archive exceeds 256 MiB");
  return archive;
}

export function checkPaths(paths) {
  const seen = new Map();
  for (const name of [
    "manifest.json",
    "integrity.json",
    "signature.json",
    ...paths,
  ]) {
    if (!name.isWellFormed() || Buffer.byteLength(name) > 1024)
      throw new Error("Invalid package path: " + name);
    let prefix = "";
    for (const part of name.split("/")) {
      const base = part.split(".")[0].trimEnd();
      if (
        !part ||
        Buffer.byteLength(part) > 255 ||
        /[\p{Cc}\\:<>"|?*]|[. ]$/u.test(part) ||
        /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/i.test(base)
      ) {
        throw new Error("Invalid package path: " + name);
      }
      prefix = prefix ? prefix + "/" + part : part;
      const key = prefix.normalize().toUpperCase().normalize();
      const previous = seen.get(key);
      if (previous && (previous !== prefix || prefix === name))
        throw new Error("Conflicting package path: " + name);
      seen.set(key, prefix === name ? true : prefix);
    }
  }
}

export function checkManifest(spec) {
  if (!validateNodePackageManifest(spec)) {
    const error = validateNodePackageManifest.errors?.[0];
    throw new Error(
      "Invalid manifest.json: " + error?.instancePath + " " + error?.message,
    );
  }
}

export async function packLocalPlugin(root, assets = [], compile) {
  let remaining = 512 * MiB;
  function reserve(path, size) {
    const limit = path === "manifest.json" ? MiB : 64 * MiB;
    if (size > Math.min(remaining, limit))
      throw new Error("Package size limit: " + path);
    remaining -= size;
  }
  async function read(path) {
    let file = root;
    let stat;
    for (const component of path.split("/")) {
      file = join(file, component);
      stat = await lstat(file);
      if (stat.isSymbolicLink())
        throw new Error("Linked package path: " + path);
    }
    if (!stat.isFile()) throw new Error("Expected a regular file: " + path);
    reserve(path, stat.size);
    const bytes = await readFile(file);
    if (bytes.length !== stat.size)
      throw new Error("File changed while packing: " + path);
    return bytes;
  }

  const manifest = await read("manifest.json");
  const spec = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(manifest),
  );
  checkManifest(spec);
  const built = await compile?.(spec);
  const paths = new Set([
    spec.main,
    ...spec.notices,
    ...spec.dependencies.map((item) => item.path),
    ...spec.platformResources.map((item) => item.path),
    ...spec.contributes.themes.map((item) => item.path),
    ...assets,
    ...(built?.assets ?? []),
    ...(built?.files.keys() ?? []),
  ]);
  if (spec.webUi) paths.add(spec.webUi.entry);
  if (paths.size + 2 > 10000) throw new Error("Package exceeds 10000 files");
  checkPaths(paths);
  const entries = [];
  for (const path of paths) {
    const compiled = built?.files.get(path);
    if (compiled) reserve(path, compiled.length);
    entries.push([path, compiled ?? (await read(path))]);
  }
  return localArchive(manifest, entries);
}

if (import.meta.main) {
  const [root, output, ...assets] = process.argv.slice(2);
  if (!root || !output)
    throw new Error(
      "Usage: pnpm plugin-sdk:pack <dir> <output.zip> [asset ...]",
    );
  await writeLocalPlugin(output, await packLocalPlugin(root, assets));
}

export async function writeLocalPlugin(output, bytes) {
  await writeFile(output, bytes, { flag: "wx" });
  console.log(output, createHash("sha256").update(bytes).digest("hex"));
}
