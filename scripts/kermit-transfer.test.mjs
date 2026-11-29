import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";
import {
  decodeKermit,
  encodePacket,
  KermitWire,
  quoteKermitByte,
  readInit,
} from "../packages/plugin-sdk/examples/reference-file-protocol/kermit-wire.ts";
import {
  receiveKermit,
  sendKermit,
} from "../packages/plugin-sdk/examples/reference-file-protocol/kermit.ts";

function peerCheck(packetBody) {
  const sum = Array.from(packetBody).reduce((a, b) => a + b, 0);
  return 32 + ((sum + Math.floor((sum % 256) / 64)) % 64);
}

function peerPacket(seq, kind, data = "") {
  const bytes = Buffer.from(data, "latin1");
  const body = Buffer.concat([
    Buffer.from([35 + bytes.length, 32 + seq, kind.charCodeAt(0)]),
    bytes,
  ]);
  return Buffer.concat([Buffer.of(1), body, Buffer.of(peerCheck(body), 13)]);
}

function inspect(bytes, end = 13, pad = 0) {
  const body = bytes.subarray(pad + 1, -2);
  equal(bytes[pad], 1);
  equal(bytes.at(-1), end);
  equal(body[0] - 32, bytes.length - pad - 3);
  equal(bytes.at(-2), peerCheck(body));
  return {
    seq: body[1] - 32,
    kind: String.fromCharCode(body[2]),
    data: body.subarray(3),
  };
}

function peerStream(receive = [], respond = () => {}) {
  const writes = [];
  return {
    writes,
    async read() {
      return receive.shift();
    },
    async write(bytes) {
      const copy = Buffer.from(bytes);
      writes.push(copy);
      respond(copy, receive);
    },
  };
}

function source(content) {
  const bytes = Buffer.from(content);
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, offset + length);
    },
  };
}

function options(extra = {}) {
  return { signal: new AbortController().signal, waitMs: 200, ...extra };
}

test("reads independent golden short packets despite noise, fragmentation and a malformed predecessor", async () => {
  deepEqual(
    encodePacket({ seq: 0, kind: "S", data: Buffer.alloc(0) }),
    Buffer.from([1, 35, 32, 83, 56, 13]),
  );
  const candidate = peerPacket(63, "D", "sensor");
  const broken = Buffer.from(candidate);
  broken[1] = 126;
  const next = peerPacket(0, "Y", "ok");
  const wire = new KermitWire(
    peerStream([
      Buffer.from("modem noise"),
      broken.subarray(0, 4),
      candidate.subarray(0, 3),
      Buffer.concat([candidate.subarray(3), next]),
    ]),
    new AbortController().signal,
  );
  equal(await wire.read(200), "damaged");
  deepEqual(await wire.read(200), {
    seq: 63,
    kind: "D",
    data: Buffer.from("sensor"),
  });
  deepEqual(await wire.read(200), {
    seq: 0,
    kind: "Y",
    data: Buffer.from("ok"),
  });
});

test("encodes and recovers all byte values with and without a negotiated eighth-bit quote", () => {
  const input = Buffer.from(Array.from({ length: 256 }, (_, index) => index));
  for (const eighth of [0x26, undefined]) {
    const output = Buffer.from(
      Array.from(input, (byte) => quoteKermitByte(byte, 0x23, eighth)).flat(),
    );
    deepEqual(decodeKermit(output, 0x23, eighth), input);
    if (eighth)
      equal(
        output.every((byte) => byte >= 32 && byte < 127),
        true,
      );
  }
  deepEqual(quoteKermitByte(0xff, 0x23, 0x26), [38, 35, 63]);
  equal(readInit(Buffer.from("~% @-!Y1 "), "send").format.eighth, 38);
  equal(readInit(Buffer.from("~% @-#N1 "), "send").format.eighth, undefined);
});

test("sends peer-sized packets with the peer terminator, retains the original retry and wraps the sequence", async () => {
  const settings = Buffer.from([55, 36, 34, 64, 42, 33, 89, 49, 32]);
  const confirmed = [];
  const chunks = [];
  let repeated;
  const peer = peerStream([], (bytes, incoming) => {
    const packet = inspect(
      bytes,
      confirmed.length ? 10 : 13,
      confirmed.length ? 2 : 0,
    );
    if (packet.kind === "S") {
      confirmed.push(packet);
      incoming.push(peerPacket(0, "Y", settings));
      return;
    }
    equal(bytes[0], 0);
    equal(bytes[1], 0);
    equal(packet.data.length <= 20, true);
    if (packet.kind === "D") {
      if (!repeated) {
        repeated = bytes;
        incoming.push(peerPacket(packet.seq, "N"));
        return;
      }
      if (!chunks.length) deepEqual(bytes, repeated);
      chunks.push(packet.data);
    }
    confirmed.push(packet);
    incoming.push(peerPacket(packet.seq, "Y"));
  });
  const bytes = Buffer.concat([
    Buffer.from([0, 13, 35, 38, 127, 128, 255]),
    Buffer.alloc(1400, 65),
  ]);
  const result = await sendKermit(peer, source(bytes), "DATA.BIN", options());
  equal(result.dataBytes, bytes.length);
  equal(confirmed[1].data.toString("ascii"), "DATA.BIN");
  deepEqual(
    confirmed.map(({ seq }) => seq),
    confirmed.map((_, index) => index % 64),
  );
  equal(confirmed.length > 64, true);
  equal(
    Buffer.concat(chunks).toString("ascii"),
    "#@#M###&#?&#@&#?" + "A".repeat(1400),
  );
  deepEqual(
    confirmed.slice(-2).map(({ kind }) => kind),
    ["Z", "B"],
  );
});

test("negotiates the peer's quote, rejects a damaged block, acknowledges duplicate data and publishes before EOF ACK", async () => {
  const opening = peerPacket(0, "S", "~% @-!&3~");
  const data = peerPacket(2, "D", Buffer.from("X!@&!?!!", "ascii"));
  const broken = Buffer.from(data);
  broken[broken.length - 2] ^= 1;
  const saved = [];
  let published = false;
  const peer = peerStream(
    [
      opening,
      opening,
      peerPacket(1, "F", "../other"),
      broken,
      data,
      data,
      peerPacket(3, "Z"),
      peerPacket(3, "Z"),
      peerPacket(4, "B"),
    ],
    (bytes) => {
      const packet = inspect(bytes);
      if (packet.seq === 3 && packet.kind === "Y") equal(published, true);
    },
  );
  const response = await receiveKermit(
    peer,
    {
      maximumBytes: 64,
      async append(bytes) {
        saved.push(bytes);
      },
      async finish() {
        published = true;
      },
    },
    options(),
  );
  deepEqual(response, { name: "../other", dataBytes: 4 });
  deepEqual(Buffer.concat(saved), Buffer.from([88, 0, 255, 33]));
  const acks = peer.writes.map((bytes) => inspect(bytes));
  equal(acks[0].data.toString("ascii"), "~% @-#&1  ");
  deepEqual(
    acks.map(({ seq, kind }) => [seq, kind]),
    [
      [0, "Y"],
      [0, "Y"],
      [1, "Y"],
      [2, "N"],
      [2, "Y"],
      [2, "Y"],
      [3, "Y"],
      [3, "Y"],
      [4, "Y"],
    ],
  );
});

test("caps retries and ends before publication on cancelled, oversized or unsupported reception", async () => {
  const mute = peerStream();
  await rejects(sendKermit(mute, source("a"), "A", options({ attempts: 2 })), {
    code: "KERMIT_RETRY_LIMIT",
  });
  equal(mute.writes.length, 2);
  const initial = peerPacket(0, "S");
  const header = peerPacket(1, "F", "A");
  const destination = {
    maximumBytes: 1,
    async append() {
      throw new Error("Unexpected file data");
    },
    async finish() {
      throw new Error("Unexpected publication");
    },
  };
  await rejects(
    receiveKermit(
      peerStream([initial, header, peerPacket(2, "D", "AB")]),
      destination,
      options(),
    ),
    {
      code: "KERMIT_DESTINATION_LIMIT",
    },
  );
  await rejects(
    receiveKermit(
      peerStream([initial, peerPacket(1, "G", "C")]),
      destination,
      options(),
    ),
    {
      code: "KERMIT_UNSUPPORTED_PACKET",
    },
  );
  await rejects(
    receiveKermit(
      peerStream([initial, header, peerPacket(2, "Z", "D")]),
      destination,
      options(),
    ),
    {
      code: "KERMIT_PEER_STOPPED",
    },
  );
  const controller = new AbortController();
  const cancelled = peerStream([initial, header], () => controller.abort());
  await rejects(
    receiveKermit(
      cancelled,
      destination,
      options({ signal: controller.signal }),
    ),
    {
      name: "AbortError",
    },
  );
  equal(cancelled.writes.length, 1);
});
