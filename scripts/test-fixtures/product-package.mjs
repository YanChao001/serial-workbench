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
  assert.equal(
    descriptor.archiveSha256,
    sha256(readFileSync(new URL(`${name}.zip`, resources))),
  );
  return { manifest, descriptor };
}

export function assertEsbuildDigest(entryPoint, options, digest) {
  const { outputFiles } = buildSync({
    absWorkingDir: fileURLToPath(root),
    entryPoints: [entryPoint],
    bundle: true,
    charset: "utf8",
    legalComments: "none",
    write: false,
    ...options,
  });
  assert.equal(outputFiles.length, 1, entryPoint);
  assert.equal(sha256(outputFiles[0].contents), digest, entryPoint);
}
