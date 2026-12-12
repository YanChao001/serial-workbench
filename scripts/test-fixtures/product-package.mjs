import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";

const root = new URL("../../", import.meta.url);
const resources = new URL("crates/host/resources/node-packages/", root);

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function readShippedPackage(name, manifestPath) {
  const manifestBytes = readFileSync(new URL(manifestPath, root));
  const manifest = JSON.parse(manifestBytes);
  const descriptor = JSON.parse(
    readFileSync(new URL(`${name}.json`, resources), "utf8"),
  );
  assert.ok(validateNodePackageManifest(manifest), `${name} manifest`);
  assert.equal(descriptor.id, manifest.id);
  assert.equal(descriptor.version, manifest.version);
  assert.equal(descriptor.sourceApproval.source, "swb.product");
  assert.equal(descriptor.manifestSha256, sha256(manifestBytes));
  const archive = readFileSync(new URL(name + ".zip", resources));
  assert.equal(descriptor.archiveSha256, sha256(archive));
  return { manifest, descriptor, archive };
}

export function buildPackageEntry(entryPoint, options) {
  const { outputFiles, metafile } = buildSync({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [entryPoint],
    bundle: true,
    charset: "utf8",
    legalComments: "none",
    ...options,
    write: false,
    metafile: true,
  });
  assert.equal(outputFiles.length, 1, entryPoint);
  return {
    bytes: outputFiles[0].contents,
    inputs: Object.values(metafile.outputs)[0].inputs,
  };
}

export function assertEsbuildDigest(entryPoint, options, digest) {
  const { bytes } = buildPackageEntry(entryPoint, options);
  assert.equal(sha256(bytes), digest, entryPoint);
  return bytes;
}
