import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { xmodemExample } from "./xmodem-peer.mjs";

// Keep the two AppKit input rows visible regardless of earlier screenshots and receipts.
export function zmodemInputDirectory(output, platform) {
  return platform === "macos" ? join(output, "zmodem-picker-inputs") : output;
}

export function verifyZmodem(output, candidate, platform) {
  const receipt = JSON.parse(
    readFileSync(join(output, "zmodem-receipt.json"), "utf8"),
  );
  assert.ok(candidate && ["windows", "linux", "macos"].includes(platform));
  assert.equal(receipt.candidate, candidate);
  assert.equal(receipt.platform, platform);
  assert.equal(receipt.sentWireBytes, 803);
  assert.deepEqual(receipt.replies, { resume: 124, restart: 144, auto: 123 });
  assert.ok(
    typeof receipt.operationId === "string" && receipt.operationId.length > 0,
  );
  for (const [key, file, action] of [
    ["opened", "source", "Open"],
    ["partial", "prefix", "Open"],
    ["resume", "resume", "Save"],
    ["restart", "restart", "Save"],
    ["auto", "auto", "Save"],
  ]) {
    const path = resolve(
      action === "Open" ? zmodemInputDirectory(output, platform) : output,
      "zmodem-" + file + ".bin",
    );
    const evidence = receipt.picker[key];
    assert.equal(evidence.path, path);
    assert.equal(evidence.action, action);
    assert.equal(evidence.returnedFocus, true);
    assert.deepEqual(
      readFileSync(path),
      file === "prefix" ? xmodemExample.subarray(0, 512) : xmodemExample,
      file,
    );
  }
}
