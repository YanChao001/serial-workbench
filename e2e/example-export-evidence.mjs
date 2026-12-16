import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function verifyExampleExport(output, candidate, platform) {
  const receipt = JSON.parse(
    readFileSync(join(output, "example-export-receipt.json"), "utf8"),
  );
  assert.ok(candidate && ["windows", "linux", "macos"].includes(platform));
  assert.equal(receipt.candidate, candidate);
  assert.equal(receipt.platform, platform);
  assert.equal(receipt.cancelledWithoutWrite, true);
  const { cancel, peer, sketch } = receipt.picker;
  assert.equal(cancel.action, "Cancel");
  assert.equal(cancel.returnedFocus, true);
  for (const [picker, name] of [
    [peer, "swb-example-peer.mjs"],
    [sketch, "SwbExample.ino"],
  ]) {
    const path = resolve(output, name);
    assert.equal(picker.action, "Save");
    assert.equal(picker.returnedFocus, true);
    assert.equal(picker.path, path);
    const source = new URL(
      "../resources/examples/workbench/" + name,
      import.meta.url,
    );
    assert.deepEqual(readFileSync(path), readFileSync(source), name);
  }
}
