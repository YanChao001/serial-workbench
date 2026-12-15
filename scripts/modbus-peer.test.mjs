import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checksumBytes } from "../packages/plugin-sdk/src/wire-checksum.ts";
import { startPeer, transact } from "./test-fixtures/loopback-peer.mjs";

const peer = fileURLToPath(new URL("./modbus-peer.mjs", import.meta.url));
test("invalid options and bad model files fail before listening", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "modbus-rejected-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "model.json");
  function reject(args) {
    const result = spawnSync(process.execPath, [peer, ...args], {
      windowsHide: true,
      timeout: 5000,
      encoding: "utf8",
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.trim());
  }
  reject(["invalid", "0"]);
  for (const port of ["-1", "1e3", "65536"]) reject(["tcp", port]);
  for (const input of [
    JSON.stringify({ unitId: 0, tables: {} }),
    JSON.stringify({ unitId: 248, tables: {} }),
    JSON.stringify({ unitId: 1, tables: {} }).padEnd(65537),
    Buffer.from([0xff]),
  ]) {
    writeFileSync(file, input);
    reject(["rtu", "0", file]);
  }
});

const hex = (text) => Buffer.from(text.replaceAll(" ", ""), "hex");
const initialRead = {
  rtu: [hex("01 03 0000 0003 05CB"), hex("01 03 06 1234 0000 5678 AC41")],
  ascii: [
    Buffer.from(":010300000003F9\r\n"),
    Buffer.from(":010306123400005678E2\r\n"),
  ],
  tcp: [
    hex("1234 0000 0006 01 03 0000 0003"),
    hex("1234 0000 0009 01 03 06 1234 0000 5678"),
  ],
};

// Hand-written unit + PDU pairs keep expected replies independent of the server.
function frame(mode, text, id = 0) {
  const body = hex(text);
  if (mode === "tcp")
    return Buffer.from([id >>> 8, id & 255, 0, 0, 0, body.length, ...body]);
  if (mode === "rtu")
    return Buffer.concat([body, checksumBytes(body, "modbus", "little")]);
  const lrc = -body.reduce((sum, byte) => sum + byte, 0) & 255;
  return Buffer.from(
    ":" +
      Buffer.from([...body, lrc])
        .toString("hex")
        .toUpperCase() +
      "\r\n",
  );
}

async function exchange(t, port, mode, pairs, prefix = []) {
  const requests = [];
  const replies = [];
  for (const [index, [request, reply]] of pairs.entries()) {
    const id = (0xffff + index) & 0xffff;
    requests.push(frame(mode, request, id));
    if (reply) replies.push(frame(mode, reply, id));
  }
  const first = requests.shift();
  const actual = await transact(
    t,
    port,
    Buffer.concat([...prefix, first.subarray(0, -1)]),
    Buffer.concat([first.subarray(-1), ...requests]),
  );
  assert.deepEqual(actual, Buffer.concat(replies));
}

for (const mode of ["rtu", "ascii", "tcp"]) {
  test(
    mode +
      " peer handles fragmented and joined requests, then resets on reconnect",
    { timeout: 8000 },
    async (t) => {
      const port = await startPeer(t, peer, [mode, "0"]);
      const prefix = [frame(mode, "02 06 0000 DEAD", 42)];
      if (mode !== "tcp") {
        const damaged = frame(mode, "01 06 0000 BEEF");
        const index = damaged.length - (mode === "rtu" ? 1 : 3);
        damaged[index] ^= 1;
        prefix.push(damaged);
      }
      await exchange(
        t,
        port,
        mode,
        [
          ["01 01 0000 0004", "01 01 01 05"],
          ["01 02 0000 0002", "01 02 01 02"],
          ["01 03 0000 0003", "01 03 06 1234 0000 5678"],
          ["01 04 0064 0002", "01 04 04 0019 0032"],
          ["01 05 0001 FF00", "01 05 0001 FF00"],
          ["01 01 0000 0004", "01 01 01 07"],
          ["01 06 0001 0102", "01 06 0001 0102"],
          ["01 03 0001 0001", "01 03 02 0102"],
          ["01 0F 0000 0004 01 0A", "01 0F 0000 0004"],
          ["01 01 0000 0004", "01 01 01 0A"],
          ["01 10 0000 0002 04 0007 000B", "01 10 0000 0002"],
          ["01 03 0000 0003", "01 03 06 0007 000B 5678"],
          ["01 03 0003 0001", "01 83 02"],
          ["01 05 0000 1234", "01 85 03"],
          ["00 03 0000 0001"],
          ["00 06 0000 0042"],
          [
            "01 03 0000 0001",
            mode === "tcp" ? "01 03 02 0007" : "01 03 02 0042",
          ],
        ],
        prefix,
      );

      const [request, reply] = initialRead[mode];
      assert.deepEqual(
        await transact(t, port, request.subarray(0, 2), request.subarray(2)),
        reply,
      );
    },
  );
}

test(
  "custom peer preserves sparse registers on exceptions and silent writes",
  { timeout: 8000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "modbus-peer-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "model.json");
    writeFileSync(
      file,
      JSON.stringify({
        unitId: 7,
        tables: {
          holdingRegisters: [
            { start: 0, values: [42] },
            { start: 2, values: [17] },
          ],
        },
        faults: [
          { functionCode: 6, behavior: "silent" },
          { functionCode: 4, behavior: "exception", exceptionCode: 6 },
        ],
      }),
    );
    const port = await startPeer(t, peer, ["tcp", "0", file]);
    await exchange(t, port, "tcp", [
      ["07 10 0000 0003 06 0001 0002 0003", "07 90 02"],
      ["07 06 0000 DEAD"],
      ["07 04 0000 0001", "07 84 06"],
      ["07 03 0000 0001", "07 03 02 002A"],
      ["07 03 0002 0001", "07 03 02 0011"],
    ]);
  },
);
