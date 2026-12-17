import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const sensor = "packages/plugin-sdk/examples/reference-lua-codec/sensor.lua";
const frame = "a5011efbe40ca9";

function run(args, commands, success = true) {
  const child = spawnSync(
    process.execPath,
    ["scripts/debug-lua-codec.mjs", ...args],
    {
      input: commands.join("\n") + "\n",
      encoding: "utf8",
      timeout: 15000,
      windowsHide: true,
    },
  );
  assert.ifError(child.error);
  if (!success) {
    assert.ok(child.status > 0, child.stdout);
    return child.stderr;
  }
  assert.equal(child.status, 0, child.stderr);
  return child.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
}

function nested(t) {
  const dir = mkdtempSync(join(tmpdir(), "swb-debug-lua-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "nested codec.lua");
  writeFileSync(
    path,
    `local function add(n)
  local next = n + 1
  return next
end
function encode(bytes)
  local n = bytes:byte(1)
  local result = add(n)
  return string.char(result)
end
`,
  );
  return [path, "encode", "0e", "7"];
}

test("step into a Lua call and return to the caller with its updated locals", (t) => {
  const messages = run(nested(t), ["step", "next", "out", "continue"]);
  assert.deepEqual(messages.pop(), { event: "result", hex: "0f" });
  for (const message of messages) assert.equal(message.event, "paused");
  assert.deepEqual(
    messages.map(({ frames }) => frames.map(({ line }) => line)),
    [[7], [2, 7], [3, 7], [8]],
  );
  const [, inner, after, caller] = messages;
  assert.equal(
    inner.frames[1].locals.find((v) => v.name === "bytes").value,
    "0e",
  );
  assert.equal(after.frames[0].locals.find((v) => v.name === "next").value, 15);
  assert.equal(
    caller.frames[0].locals.find((v) => v.name === "result").value,
    15,
  );
});

test("next steps over a Lua call and quit discards the output", (t) => {
  const messages = run(nested(t), ["next", "quit"]);
  assert.deepEqual(messages.pop(), { event: "cancelled" });
  assert.deepEqual(
    messages.map((m) => m.frames[0].line),
    [7, 8],
  );
});

test("sensor breakpoints expose signed data and preserve the decoded bytes", () => {
  const [first, second, result, ...extra] = run(
    [sensor, "decode", frame, "19,21"],
    ["continue", "continue"],
  );
  assert.deepEqual(extra, []);
  assert.equal(first.frames[0].line, 19);
  assert.equal(
    first.frames[0].locals.find((v) => v.name === "frame").value,
    frame,
  );
  assert.equal(second.frames[0].line, 21);
  for (const [name, value] of [
    ["t", -1250],
    ["v", 3300],
  ]) {
    const variable = second.frames[0].locals.find((v) => v.name === name);
    assert.equal(variable.type, "number");
    assert.equal(variable.value, value);
  }
  assert.deepEqual(result, {
    event: "result",
    hex: Buffer.from("-1250,3300").toString("hex"),
  });
});

test("reject nonpositive breakpoints, malformed payloads and failed checksums", () => {
  for (const [hex, lines] of [
    [frame, "0"],
    ["fg", "19"],
    ["a5011efbe40ca8", "19"],
  ])
    run([sensor, "decode", hex, lines], ["continue"], false);
});

test("stop a codec that never reaches a breakpoint", (t) => {
  const args = nested(t);
  writeFileSync(
    args[0],
    "function encode(bytes)\n  while true do end\n  return bytes\nend\n",
  );
  args[3] = "3";
  assert.match(run(args, [], false), /did not stop within 5 seconds/);
});
test("bound binary previews and keep the full output", (t) => {
  const args = nested(t);
  writeFileSync(args[0], "function encode(bytes)\n  return bytes\nend\n");
  args[2] = "ff00".repeat(40);
  args[3] = "2";
  const [pause, result] = run(args, ["continue"]);
  assert.deepEqual(pause.frames[0].locals[0], {
    name: "bytes",
    type: "string",
    value: args[2].slice(0, 128),
    byteLength: 80,
  });
  assert.equal(result.hex, args[2]);
});
