import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import test from "node:test";
import { verifyExampleExport } from "./example-export-evidence.mjs";

test("binds native example saves to the candidate, picker and exact bundled bytes", (t) => {
  const root = tmpdir();
  const output = mkdtempSync(join(root, "swb-example-export-"));
  t.after(() => {
    assert.equal(dirname(output), root);
    rmSync(output, { recursive: true });
  });
  const save = (name) => {
    const path = join(output, name);
    copyFileSync(
      new URL("../resources/examples/workbench/" + name, import.meta.url),
      path,
    );
    return { action: "Save", path, returnedFocus: true };
  };
  const cancel = { action: "Cancel", returnedFocus: true };
  const peer = save("swb-example-peer.mjs");
  const sketch = save("SwbExample.ino");
  const receipt = {
    candidate: "candidate",
    platform: "linux",
    cancelledWithoutWrite: true,
    picker: { cancel, peer, sketch },
  };
  function check(value) {
    writeFileSync(
      join(output, "example-export-receipt.json"),
      JSON.stringify(value),
    );
    verifyExampleExport(relative(process.cwd(), output), "candidate", "linux");
  }
  check(receipt);
  for (const invalid of [
    { candidate: "other" },
    { platform: "windows" },
    { cancelledWithoutWrite: false },
    { picker: { cancel: peer, peer, sketch } },
    { picker: { cancel, peer: sketch, sketch: peer } },
    { picker: { cancel, peer, sketch: { ...sketch, returnedFocus: false } } },
  ]) {
    assert.throws(
      () => check({ ...receipt, ...invalid }),
      assert.AssertionError,
    );
  }
  for (const { path } of [peer, sketch]) {
    writeFileSync(path, "changed");
    assert.throws(() => check(receipt), assert.AssertionError);
    save(basename(path));
  }
});
