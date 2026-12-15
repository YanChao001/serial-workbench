import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readExpectedResponse } from "../packages/plugin-sdk/examples/reference-automation/session-response.ts";
import { parseHex } from "../packages/plugin-sdk/src/hex.ts";

const peer = fileURLToPath(
  new URL("./test-fixtures/response-fault-peer.mjs", import.meta.url),
);
const samples = JSON.parse(
  readFileSync(
    new URL("./fixtures/response-faults.json", import.meta.url),
    "utf8",
  ),
);
const session = { hostId: "local", sessionId: "pipe", sessionEpoch: "1" };

for (const merged of [false, true]) {
  test(
    `response faults recover on one pipe with ${merged ? "merged" : "split"} duplicates`,
    { timeout: 10_000 },
    async (t) => {
      const child = spawn(process.execPath, [peer], { windowsHide: true });
      const closed = once(child, "close");
      t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        await closed;
      });
      const { signal } = t;
      const events = [];
      const raw = [];
      function record(kind, payload) {
        const time = {
          clockId: "pipe",
          sourceMonoNs: String(process.hrtime.bigint()),
        };
        events.push({
          ...session,
          kind,
          payload,
          time,
          eventSeq: String(events.length + 1),
        });
        return BigInt(time.sourceMonoNs);
      }

      // Pipe chunks have no message boundaries. Exercise both event layouts.
      let start = 0;
      let width = 1;
      child.stdout.on("data", (chunk) => {
        for (const byte of chunk) {
          raw.push(byte);
          if (raw.length - start !== width) continue;
          record("rx", {
            byteStart: String(start),
            byteEnd: String(raw.length),
            bytesBase64: Buffer.from(raw.slice(start)).toString("base64"),
          });
          start = raw.length;
        }
      });
      const task = {
        signal,
        streams: {
          read: async ({ startEventSeq }) => ({
            events: events.slice(Number(startEventSeq) - 1),
            nextEventSeq: String(events.length + 1),
            hasMore: false,
          }),
        },
      };
      await once(child.stderr, "data", { signal });
      let cursor = "1";
      async function probe(id, expected, timeout, late = 0) {
        const operationId = `probe-${id}`;
        const bytes = Buffer.from([id]);
        const bytesBase64 = bytes.toString("base64");
        const sent = record("tx_intent", { operationId, bytesBase64 });
        await new Promise((resolve, reject) => {
          child.stdin.write(bytes, (error) =>
            error ? reject(error) : resolve(),
          );
        });
        record("tx", {
          operationId,
          bytesBase64,
          outcome: "accepted",
          unknownRanges: [],
        });
        const { nextEventSeq, result } = await readExpectedResponse(
          task,
          session,
          operationId,
          expected,
          cursor,
          timeout,
          late,
          undefined,
          bytesBase64,
        );
        cursor = nextEventSeq;
        assert.equal(result.operationId, operationId);
        return { result, sent };
      }

      assert.deepEqual(
        samples.map((sample) => sample.round),
        [1, 2, 3, 4, 5],
      );
      const expected = Buffer.from(parseHex(samples[0].expectedHex));
      assert.deepEqual([...expected], [0x55, 0xaa]);
      for (const sample of samples) {
        assert.equal(sample.expectedHex, samples[0].expectedHex);
        const before = raw.length;
        const duplicate = sample.outcome === "duplicate";
        const delayed = sample.outcome === "late";
        width = duplicate ? (merged ? 4 : 1) : 2;
        const { result, sent } = await probe(
          sample.round,
          expected,
          sample.timeoutMs,
          delayed ? 3000 : 0,
        );
        const outcome = {
          mismatch: "unexpected_response",
          timeout: "response_timeout",
          late: "response_timeout",
          duplicate: merged ? "unexpected_response" : "matched",
        }[sample.outcome];
        assert.equal(result.outcome, outcome, sample.case);
        assert.equal(Boolean(result.lateResponse), delayed);
        assert.equal(Boolean(result.source), outcome === "matched");
        if (duplicate) {
          while (raw.length < 10) await once(child.stdout, "data", { signal });
          assert.equal(events.length + 1 - Number(cursor), merged ? 0 : 2);
        }
        assert.deepEqual(
          raw.slice(before),
          sample.frames.flatMap(({ hex }) => [...parseHex(hex)]),
        );
        const range = result.source ?? result.lateResponse;
        if (range) {
          assert.equal(range.byteStart, String(before));
          assert.equal(range.byteEnd, String(before + expected.length));
        }
        if (sample.outcome === "timeout")
          assert.ok(
            process.hrtime.bigint() - sent >=
              BigInt(sample.timeoutMs) * 1_000_000n,
          );
        if (delayed) {
          const received = events[Number(range.eventStart) - 1].time;
          assert.ok(BigInt(received.sourceMonoNs) - sent >= 800_000_000n);
        }
      }

      // Keep the matcher's cursor: the split duplicate still has unread RX.
      assert.equal(raw.length, 10);
      width = 1;
      const { result } = await probe(0, expected, 2000);
      assert.equal(result.outcome, "matched");
      assert.equal(result.lateResponse, undefined);
      assert.equal(result.source.sessionId, session.sessionId);
      assert.equal(result.source.sessionEpoch, session.sessionEpoch);
      assert.equal(result.source.byteStart, "10");
      assert.equal(result.source.byteEnd, "12");
      child.stdin.end();
      assert.deepEqual(await closed, [0, null]);
      assert.deepEqual(raw.slice(10), [...expected]);
    },
  );
}
