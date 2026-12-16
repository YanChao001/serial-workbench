import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { verifyZmodem } from "./zmodem-evidence.mjs";
import { xmodemExample } from "./xmodem-peer.mjs";

for (const platform of ["linux", "windows", "macos"])
  test(`${platform} ZMODEM requires independent outputs and an unchanged prefix`, (t) => {
    const output = mkdtempSync(join(tmpdir(), "swb-zmodem-"));
    t.after(() => rmSync(output, { recursive: true }));
    const inputs =
      platform === "macos" ? join(output, "zmodem-picker-inputs") : output;
    if (inputs !== output) mkdirSync(inputs);
    function choose(file, action) {
      const path = join(
        action === "Open" ? inputs : output,
        "zmodem-" + file + ".bin",
      );
      writeFileSync(
        path,
        file === "prefix" ? xmodemExample.subarray(0, 512) : xmodemExample,
        { flag: "wx" },
      );
      return { path, action, returnedFocus: true };
    }
    const picker = {
      opened: choose("source", "Open"),
      partial: choose("prefix", "Open"),
      resume: choose("resume", "Save"),
      restart: choose("restart", "Save"),
      auto: choose("auto", "Save"),
    };
    const receipt = {
      candidate: "sha",
      platform,
      operationId: "arm",
      sentWireBytes: 803,
      replies: { resume: 124, restart: 144, auto: 123 },
      picker,
    };
    function check(changes = {}) {
      writeFileSync(
        join(output, "zmodem-receipt.json"),
        JSON.stringify({ ...receipt, ...changes }),
      );
      verifyZmodem(output, "sha", platform);
    }
    check();
    if (platform === "macos") {
      const stale = join(output, "zmodem-source.bin");
      writeFileSync(stale, xmodemExample);
      assert.throws(
        () =>
          check({
            picker: { ...picker, opened: { ...picker.opened, path: stale } },
          }),
        assert.AssertionError,
      );
    }
    for (const changes of [
      { candidate: "old" },
      { operationId: "" },
      { replies: { ...receipt.replies, restart: 124 } },
      { picker: { ...picker, auto: picker.resume } },
    ])
      assert.throws(() => check(changes), assert.AssertionError);
    writeFileSync(picker.partial.path, xmodemExample);
    assert.throws(() => check(), assert.AssertionError);
    writeFileSync(picker.partial.path, xmodemExample.subarray(0, 512));
    writeFileSync(picker.restart.path, xmodemExample.subarray(512));
    assert.throws(() => check(), assert.AssertionError);
  });
