import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decodeFirmware } from "../packages/plugin-sdk/examples/reference-symbols/decode.ts";
import { readElf } from "../packages/plugin-sdk/examples/reference-symbols/elf.ts";

const image = Uint8Array.from(
  Buffer.from(
    readFileSync(
      new URL("./fixtures/symbol-demo.base64", import.meta.url),
      "utf8",
    ),
    "base64",
  ),
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest =
  "96f195b0cb3d0ac9200d054246571787d4ccd2f6e21ce86647904dbfb798bda5";
test("LLVM 22 RISC-V sample preserves trace order, repeat PCs, and exact source boundaries", async () => {
  assert.equal(sha(image), digest);
  const result = await decodeFirmware(
    image.buffer,
    digest.toUpperCase() + "\r\n0x1040 0x1014 0x1000 0x102c 0x1054 0x1040",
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
test("unknown line format keeps independently verified function names only", async () => {
  const copy = image.slice();
  const { debugLine } = readElf(copy, [0x1014]);
  debugLine[4] = 5;
  const result = await decodeFirmware(copy.buffer, sha(copy) + " 0x1014");
  assert.equal(result.lines, "unsupported");
  assert.equal(result.rows[0].source, undefined);
  assert.deepEqual(result.rows[0].symbol, { name: "increment", offset: 20 });
});
