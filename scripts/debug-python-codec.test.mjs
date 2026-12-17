import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function run(path, hex, code = 1) {
  const result = spawnSync(
    process.execPath,
    ["scripts/debug-python-codec.mjs", path, "decode", hex],
    { encoding: "utf8", timeout: 15000, windowsHide: true },
  );
  assert.ifError(result.error);
  assert.equal(result.status, code, result.stderr);
  return JSON.parse(result.stdout);
}

function source(t, code) {
  const dir = mkdtempSync(join(tmpdir(), "swb-mpy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "调试 sample.py");
  writeFileSync(file, code);
  return run(file, "ff");
}

test("reproduce a damaged sensor frame and decode the corrected bytes", () => {
  const sensor =
    "packages/plugin-sdk/examples/reference-python-codec/sensor.py";
  assert.deepEqual(run(sensor, "a5011efbe40ca8"), {
    event: "exception",
    phase: "invoke",
    message: "ValueError: invalid frame",
    frames: [
      {
        line: 26,
        name: "decode",
        source: '        raise ValueError("invalid frame")',
      },
    ],
  });
  assert.deepEqual(run(sensor, "a5011efbe40ca9", 0), {
    event: "result",
    hex: Buffer.from("-1250,3300").toString("hex"),
  });
});

test("trace nested calls without attributing the wrapper to the codec", (t) => {
  const result = source(
    t,
    [
      "def check(frame):",
      "    raise ValueError('bad')",
      "def decode(frame):",
      "    return check(frame)",
    ].join("\r\n"),
  );
  assert.deepEqual(
    result.frames.map(({ line, name }) => [line, name]),
    [
      [2, "check"],
      [4, "decode"],
    ],
  );
});

test("distinguish module initialization from result validation", (t) => {
  const failure = source(t, "x = 1\nraise ValueError('broken')\n");
  assert.equal(failure.phase, "load");
  assert.equal(failure.frames[0].line, 2);
  const invalid = source(t, "def decode(frame):\n    return 5\n");
  assert.equal(invalid.phase, "output");
  assert.deepEqual(invalid.frames, []);
  assert.match(invalid.message, /16384/);
});
