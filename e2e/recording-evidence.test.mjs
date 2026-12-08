import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { archiveDigests } from "./recording-evidence.mjs";

test("records the sorted byte digests of every file in a capture archive", (t) => {
  const temporary = realpathSync(tmpdir());
  const recording = mkdtempSync(join(temporary, "swb-recording-digests-"));
  t.after(() => {
    assert.equal(dirname(recording), temporary);
    rmSync(recording, { recursive: true });
  });
  const volume = Buffer.from([0, 255]);
  const manifest = Buffer.from("{}");
  writeFileSync(join(recording, "volume-001.bin"), volume);
  writeFileSync(join(recording, "manifest.json"), manifest);
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  assert.deepEqual(Object.entries(archiveDigests(recording)), [
    ["manifest.json", digest(manifest)],
    ["volume-001.bin", digest(volume)],
  ]);
});
