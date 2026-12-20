// Shared by the installer checks and the relocated Windows kit. Node built-ins only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

function inventory(directory) {
  assert.ok(
    lstatSync(directory).isDirectory(),
    "Expected a directory: " + directory,
  );
  const paths = [];
  function walk(prefix) {
    for (const entry of readdirSync(join(directory, prefix), {
      withFileTypes: true,
    })) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) walk(name + "/");
      else {
        assert.ok(entry.isFile(), "Expected a regular workbench file: " + name);
        paths.push(name);
      }
    }
  }
  walk("");
  return paths.sort().map((path) => ({
    path,
    sha256: createHash("sha256")
      .update(readFileSync(join(directory, path)))
      .digest("hex"),
  }));
}

export function builtWorkbench(dist) {
  const files = inventory(dist);
  assert.ok(
    files.some(({ path }) => path === "index.html"),
    "Missing dist/index.html",
  );
  for (const extension of [".js", ".css"])
    assert.ok(
      files.some(({ path }) => path.endsWith(extension)),
      "Missing workbench " + extension,
    );
  return files;
}

export function verifyWorkbench(root, expected) {
  const files = inventory(join(root, "browser-workbench"));
  const actual = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  for (const { path, sha256 } of expected) {
    assert.equal(
      actual.get(path),
      sha256,
      "Missing or changed browser-workbench/" + path,
    );
    actual.delete(path);
  }
  for (const path of actual.keys())
    assert.fail("Unexpected browser-workbench/" + path);
  return files;
}
