import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sensor = "packages/plugin-sdk/examples/reference-python-codec/sensor.py";
const frame = "a5011efbe40ca9";

function run(path, hex, code = 1, points, commands = []) {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/debug-python-codec.mjs",
      path,
      "decode",
      hex,
      ...(points ? [points] : []),
    ],
    {
      input: commands.join("\n") + "\n",
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, code, result.stderr);
  if (!points) return JSON.parse(result.stdout);
  return result.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}

function source(t, code, ...args) {
  const dir = mkdtempSync(join(tmpdir(), "swb-mpy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "调试 sample.py");
  writeFileSync(file, code);
  return run(file, "ff", ...args);
}

test("reproduce a damaged sensor frame and decode the corrected bytes", () => {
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
  assert.deepEqual(run(sensor, frame, 0), {
    event: "result",
    hex: Buffer.from("-1250,3300").toString("hex"),
  });
});

test("step into checksum, inspect both frames and return to the sensor decoder", () => {
  const messages = run(sensor, frame, 0, "25,28", [
    "step",
    "next",
    "out",
    "continue",
    "continue",
  ]);
  assert.deepEqual(messages.pop(), run(sensor, frame, 0));
  for (const message of messages) assert.equal(message.event, "paused");
  assert.deepEqual(
    messages.map(({ frames }) => frames.map(({ line }) => line)),
    [[25], [6, 25], [7, 25], [27], [28]],
  );
  const [, inner, after, , unpacked] = messages;
  assert.deepEqual(
    inner.frames.map(({ name }) => name),
    ["checksum", "decode"],
  );
  assert.equal(inner.frames[0].source, "    value = 0");
  for (const [index, name] of ["data", "frame"].entries()) {
    const bytes = inner.frames[index].locals.find((v) => v.name === name);
    assert.equal(bytes.type, "bytes");
    assert.equal(bytes.hex, frame);
    assert.equal(bytes.byteLength, 7);
  }
  assert.equal(after.frames[0].locals.find((v) => v.name === "value").value, 0);
  for (const [name, value] of [
    ["t", -1250],
    ["v", 3300],
  ]) {
    const variable = unpacked.frames[0].locals.find((v) => v.name === name);
    assert.equal(variable.type, "int");
    assert.equal(variable.value, value);
  }
});

test("step over checksum and cancel without returning decoded bytes", () => {
  const messages = run(sensor, frame, 0, "25", ["next", "quit"]);
  assert.deepEqual(messages.pop(), { event: "cancelled" });
  assert.deepEqual(
    messages.map((m) => m.frames[0].line),
    [25, 27],
  );
});

test("a failed checksum still points to the original source after a pause", () => {
  const damaged = "a5011efbe40ca8";
  const [pause, failure, ...extra] = run(sensor, damaged, 1, "25", [
    "continue",
  ]);
  assert.equal(pause.event, "paused");
  assert.equal(pause.frames[0].line, 25);
  assert.deepEqual(failure, run(sensor, damaged));
  assert.deepEqual(extra, []);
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

test("skip unbound names and preserve multiline strings and byte previews", (t) => {
  const code = [
    "def decode(frame):",
    '    """doc',
    '    string"""',
    "    if not frame:",
    "        missing = 1",
    "    data = (frame *",
    "            80)",
    "    return data",
  ].join("\r\n");
  const [pause, result] = source(t, code, 0, "8", ["continue"]);
  assert.equal(pause.frames[0].line, 8);
  assert.deepEqual(
    pause.frames[0].locals.map((v) => v.name),
    ["frame", "data"],
  );
  assert.equal(pause.frames[0].locals[1].byteLength, 80);
  assert.equal(pause.frames[0].locals[1].hex, "ff".repeat(64));
  assert.deepEqual(result, source(t, code, 0));
});

test("a nested exception after stepping retains original frames only", (t) => {
  const code =
    "def inner(data):\n    raise ValueError('sensor')\ndef decode(frame):\n    return inner(frame)";
  const [pause, failure] = source(t, code, 1, "2", ["continue"]);
  assert.equal(pause.frames[0].line, 2);
  assert.deepEqual(failure, source(t, code));
});
