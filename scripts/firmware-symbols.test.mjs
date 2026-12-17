import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSync } from "esbuild";
import { decodeFirmware } from "@serial-workbench/plugin-sdk/firmware-symbols";
import { sourceLines } from "../packages/plugin-sdk/src/firmware-symbols/dwarf-lines.ts";
import { readElf } from "../packages/plugin-sdk/src/firmware-symbols/elf.ts";

function fixture(name) {
  return Uint8Array.from(
    Buffer.from(
      readFileSync(new URL("./fixtures/" + name, import.meta.url), "utf8"),
      "base64",
    ),
  );
}
const image = fixture("symbol-demo.base64");
const image5 = fixture("symbol-demo-v5.base64");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest =
  "96f195b0cb3d0ac9200d054246571787d4ccd2f6e21ce86647904dbfb798bda5";
const digest5 =
  "69338506a147a0b739501b6c64570954719651277fa5d3f52e2c8a643af99015";

for (const [version, bytes, expected] of [
  [4, image, digest],
  [5, image5, digest5],
]) {
  test(`LLVM 22 RISC-V DWARF ${version} preserves trace order, repeat PCs, and exact source boundaries`, async () => {
    assert.equal(sha(bytes), expected);
    const result = await decodeFirmware(
      bytes.buffer,
      expected.toUpperCase() + "\r\n0x1040 0x1014 0x1000 0x102c 0x1054 0x1040",
    );
    assert.equal(result.lines, "ok");
    const file = "scripts/fixtures/symbol-demo.c";
    assert.deepEqual(
      result.rows.map(({ symbol, source }) => [
        symbol?.name,
        symbol?.offset,
        source?.file,
        source?.line,
      ]),
      [
        ["sample", 20, file, 6],
        ["increment", 20, file, 2],
        ["increment", 0, file, 1],
        ["sample", 0, file, 5],
        [undefined, undefined, undefined, undefined],
        ["sample", 20, file, 6],
      ],
    );
  });
}

test("digest and mapping use one snapshot even when the caller reuses the input", async () => {
  const report = digest5 + " 0x1014 0x1040";
  const expected = await decodeFirmware(new Blob([image5]), report);
  assert.equal(expected.lines, "ok");
  for (const bytes of [image5.slice().buffer, Buffer.from(image5)]) {
    const result = decodeFirmware(bytes, report);
    if (ArrayBuffer.isView(bytes)) bytes.fill(0);
    else new Uint8Array(bytes).fill(0);
    assert.deepEqual(await result, expected);
  }
});

test("a Node plugin bundles the public decoder and reads only the supplied Buffer range", async () => {
  const { outputFiles } = buildSync({
    stdin: {
      contents:
        'export { decodeFirmware } from "@serial-workbench/plugin-sdk/firmware-symbols";',
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: "node",
    target: "node26",
    format: "esm",
    write: false,
  });
  const code = Buffer.from(outputFiles[0].contents).toString("base64");
  const plugin = await import("data:text/javascript;base64," + code);
  const storage = Buffer.alloc(image5.length + 12, 0xff);
  storage.set(image5, 7);
  const slice = storage.subarray(7, 7 + image5.length);
  const report = digest5 + " 0x1040 0x1014 0x1054 0x1040";
  const expected = await decodeFirmware(image5.buffer, report);
  assert.equal(expected.lines, "ok");
  assert.deepEqual(await plugin.decodeFirmware(slice, report), expected);
  assert.deepEqual(await plugin.decodeFirmware(slice, digest + " 0x1014"), {
    error: "mismatch",
    actual: digest5,
    expected: digest,
  });
});

test("same function addresses do not allow substituting a DWARF 5 image", async () => {
  assert.deepEqual(await decodeFirmware(image5.buffer, digest + " 0x1014"), {
    error: "mismatch",
    actual: digest5,
    expected: digest,
  });
});

test("invalid records and mismatched images cannot yield lines", async () => {
  for (const tail of [
    "",
    " 0x100000000",
    " 0xff junk",
    " 42",
    " 0x1000".repeat(257),
  ]) {
    assert.deepEqual(await decodeFirmware(image.buffer, digest + tail), {
      error: "report",
    });
  }
  const truncated = image.slice(0, 32);
  assert.deepEqual(await decodeFirmware(truncated.buffer, digest + " 0x1014"), {
    error: "mismatch",
    expected: digest,
    actual: sha(truncated),
  });
  assert.deepEqual(
    await decodeFirmware(truncated.buffer, sha(truncated) + " 0x1014"),
    { error: "image" },
  );
});
test("DWARF 5 can select file zero and use inline paths or .debug_str", () => {
  const { debugLine } = readElf(image5, []);
  // Reuse the compiler's opcode header, then encode one directory and file.
  const header = Buffer.from(debugLine.subarray(0, 30));
  const entries = Buffer.from([
    1,
    1,
    0x08,
    1,
    ...Buffer.from("src\0"),
    2,
    1,
    0x0e,
    2,
    0x0b,
    1,
    1,
    0,
    0,
    0,
    0,
  ]);
  // set_file 0, copy, advance_pc 4, end_sequence.
  const program = Buffer.from([4, 0, 1, 2, 4, 0, 1, 1]);
  const table = Buffer.concat([header, entries, program]);
  table.writeUInt32LE(table.length - 4, 0);
  table.writeUInt32LE(header.length + entries.length - 12, 8);
  const strings = { debugStr: Buffer.from("\0main.c\0") };
  const result = sourceLines(table, [0, 3, 4], strings);
  assert.deepEqual(
    [...result],
    [
      [0, { file: "src/main.c", line: 1 }],
      [3, { file: "src/main.c", line: 1 }],
    ],
  );
  assert.throws(() => sourceLines(table, [0]));
  table[header.length + entries.length - 1] = 1;
  assert.throws(() => sourceLines(table, [0], strings));
});

async function expectFunctionsOnly(copy) {
  const result = await decodeFirmware(copy.buffer, sha(copy) + " 0x1014");
  assert.equal(result.lines, "unsupported");
  assert.equal(result.rows[0].source, undefined);
  assert.deepEqual(result.rows[0].symbol, { name: "increment", offset: 20 });
}

test("compressed, ambiguous or empty line sections retain verified functions", async () => {
  // In the fixed DWARF 4 fixture, section 8 is .debug_line and 7 is .debug_frame.
  const table = Buffer.from(image.buffer).readUInt32LE(32);
  const line = table + 8 * 40;
  const names = Buffer.from(image.buffer).readUInt32LE(table + 10 * 40 + 16);
  const name = Buffer.from(image.buffer).readUInt32LE(line);
  assert.equal(
    Buffer.from(image.buffer).toString(
      "ascii",
      names + name,
      names + name + 11,
    ),
    ".debug_line",
  );
  for (const change of [
    (b) => b.writeUInt32LE(0x800, line + 8),
    (b) => b.writeUInt32LE(0, line + 20),
    (b) => b.writeUInt32LE(name, line - 40),
    (b) => b.write(".zdebug_line\0", names + b.readUInt32LE(line - 40)),
    (b) => b.writeUInt32LE(8, line + 4),
  ]) {
    const copy = image.slice();
    change(Buffer.from(copy.buffer));
    await expectFunctionsOnly(copy);
  }
  const invalid = image.slice();
  Buffer.from(invalid.buffer).writeUInt32LE(invalid.length, line + 16);
  assert.deepEqual(await decodeFirmware(invalid, sha(invalid) + " 0x1014"), {
    error: "image",
  });
});

test("unknown line format keeps independently verified function names only", async () => {
  const copy = image.slice();
  const { debugLine } = readElf(copy, [0x1014]);
  debugLine[4] = 6;
  await expectFunctionsOnly(copy);
});

test("DWARF 5 missing .debug_line_str preserves functions only", async () => {
  const copy = image5.slice();
  const name = Buffer.from(copy.buffer).indexOf(".debug_line_str\0");
  assert.notEqual(name, -1);
  copy[name + 1] = "x".charCodeAt(0);
  const { debugLine, debugLineStr } = readElf(copy, [0x1014]);
  assert.ok(debugLine);
  assert.equal(debugLineStr, undefined);
  await expectFunctionsOnly(copy);
});

test("DWARF 5 refuses a file name offset at the end of .debug_line_str", async () => {
  const copy = image5.slice();
  const { debugLine, debugLineStr } = readElf(copy, [0x1014]);
  // The second file entry in this LLVM fixture uses DW_FORM_line_strp.
  const line = Buffer.from(
    debugLine.buffer,
    debugLine.byteOffset,
    debugLine.byteLength,
  );
  const offset = 71;
  assert.equal(
    Buffer.from(debugLineStr.subarray(line.readUInt32LE(offset))).toString(),
    "symbol-demo.c\0",
  );
  line.writeUInt32LE(debugLineStr.length, offset);
  await expectFunctionsOnly(copy);
});
