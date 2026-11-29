import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";
import { readFileProtocolInput } from "../packages/plugin-sdk/examples/reference-file-protocol/session.ts";
import { waitForZmodemRequest } from "../packages/plugin-sdk/examples/reference-file-protocol/zmodem-arm.ts";
import {
  encodeZHeader,
  zFrame,
} from "../packages/plugin-sdk/examples/reference-file-protocol/zmodem-wire.ts";

const request = Buffer.from("**\x18B00000000000000\r\n\x11");

test("waits for a new valid fragmented ZRQINIT and preserves the event holding its tail", async () => {
  const badCheck = Buffer.from(request);
  badCheck[17] = 0x31;
  const batches = [
    [
      { eventSeq: "91", bytes: Buffer.from("rz\r serial logs\r\n") },
      { eventSeq: "92", bytes: badCheck },
      { eventSeq: "93", bytes: encodeZHeader(zFrame.ZRINIT, 0, "hex") },
      { eventSeq: "94", bytes: request.subarray(0, 9) },
    ],
    [
      {
        eventSeq: "95",
        bytes: Buffer.concat([request.subarray(9), Buffer.of(42, 24, 67)]),
      },
      { eventSeq: "96", bytes: Buffer.from("queued later") },
    ],
  ];
  const arm = new AbortController();
  equal(
    await waitForZmodemRequest(async () => batches.shift(), 100, arm.signal),
    "95",
  );
});

test("does not activate on an incomplete frame or after cancellation while bytes arrive", async () => {
  const partial = [[{ eventSeq: "6", bytes: request.subarray(0, 5) }]];
  equal(
    await waitForZmodemRequest(
      async () => partial.shift(),
      50,
      new AbortController().signal,
    ),
    undefined,
  );
  const arm = new AbortController();
  const reason = new Error("stopped before trigger");
  await rejects(
    waitForZmodemRequest(
      async () => {
        arm.abort(reason);
        return [{ eventSeq: "8", bytes: request }];
      },
      100,
      arm.signal,
    ),
    reason,
  );
});

const session = {
  kind: "session",
  id: "serial",
  hostId: "host",
  sessionId: "serial",
  sessionEpoch: "2",
};
function raw(eventSeq, kind, payload) {
  return { ...session, eventSeq, kind, payload };
}

test("scoped input ignores transmitted bytes and terminates on a session lifecycle boundary", async () => {
  const calls = [];
  const pages = [
    {
      events: [raw("30", "tx", { bytesBase64: request.toString("base64") })],
      hasMore: true,
      nextEventSeq: "31",
    },
    {
      events: [raw("31", "lifecycle", { state: "closed" })],
      hasMore: false,
      nextEventSeq: "32",
    },
  ];
  const input = readFileProtocolInput(
    {
      streams: {
        async read(params) {
          calls.push(params);
          return pages.shift();
        },
      },
    },
    session,
    "30",
    () => {},
  );
  await rejects(
    waitForZmodemRequest(input, 100, new AbortController().signal),
    /lost continuity/,
  );
  deepEqual(
    calls.map(({ sessionId, sessionEpoch, startEventSeq }) => [
      sessionId,
      sessionEpoch,
      startEventSeq,
    ]),
    [
      ["serial", "2", "30"],
      ["serial", "2", "31"],
    ],
  );
});
