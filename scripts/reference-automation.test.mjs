import assert from "node:assert/strict";
import test from "node:test";
import { register } from "../packages/plugin-sdk/examples/reference-automation/main.ts";

// The TX receipt is stamped at 1 ms. Keep the source clock independent of SDK polling.
for (const [scenario, rxNs, lateResponseWaitMs, evidence] of [
  ["early echo before the TX receipt", 0, 0, "source"],
  ["same TX and RX time", 1_000_000, 0, "source"],
  ["on-time reply", 50_000_000, 0, "source"],
  ["reply at the deadline", 51_000_000, 0, "source"],
  ["reply 1 ns late", 51_000_001, 50, "lateResponse"],
  ["late reply", 100_000_000, 50, "lateResponse"],
  ["reply at the late limit", 101_000_000, 50, "lateResponse"],
  ["reply outside the late window", 101_000_001, 50, undefined],
]) {
  test(`automation at the polling deadline: ${scenario}`, async (t) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "performance");
    let now = 0;
    Object.defineProperty(globalThis, "performance", {
      configurable: true,
      value: { now: () => now },
    });
    t.after(() => Object.defineProperty(globalThis, "performance", previous));

    const session = {
      kind: "session",
      hostId: "host",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    };
    const bytesBase64 = "QQ==";
    const operationId = "write";
    const time = (ns) => ({ clockId: "source", sourceMonoNs: String(ns) });
    const intent = {
      ...session,
      kind: "tx_intent",
      eventSeq: "1",
      time: time(0),
      payload: { operationId },
    };
    // Virtual Echo may publish RX while the Host is settling the write.
    const early = rxNs < 1_000_000;
    const tx = {
      ...intent,
      kind: "tx",
      eventSeq: early ? "3" : "2",
      time: time(1_000_000),
    };
    const rx = {
      ...session,
      kind: "rx",
      eventSeq: early ? "2" : "3",
      time: time(rxNs),
      payload: { bytesBase64, byteStart: "0", byteEnd: "1" },
    };
    const source = {
      hostId: session.hostId,
      sessionId: session.sessionId,
      sessionEpoch: session.sessionEpoch,
      direction: "rx",
      eventStart: early ? "2" : "3",
      eventEnd: early ? "3" : "4",
      byteStart: "0",
      byteEnd: "1",
    };
    let handler;
    register({
      actions: {
        register(id, run) {
          if (id === "swb.reference.automation.run") handler = run;
        },
      },
    });
    assert.ok(handler);
    let reads = 0;
    const calls = [];
    const result = await handler(
      {
        target: session,
        params: {
          responseTimeoutMs: 50,
          lateResponseWaitMs,
          steps: [{ sendBase64: bytesBase64, expectBase64: bytesBase64 }],
        },
      },
      {
        signal: new AbortController().signal,
        actions: {
          async invokeChild({ actionId }) {
            calls.push(actionId);
            if (actionId === "lease.acquire")
              return {
                state: "running",
                result: {
                  kind: "lease",
                  value: { state: "active", leaseId: "lease" },
                },
              };
            if (actionId === "session.tx")
              return {
                operationId,
                state: "succeeded",
                result: {
                  kind: "tx",
                  value: {
                    outcome: "accepted",
                    operationId,
                    sessionId: session.sessionId,
                    sessionEpoch: session.sessionEpoch,
                    bytesBase64,
                  },
                },
              };
            assert.equal(actionId, "lease.release");
            return {
              state: "succeeded",
              result: {
                kind: "lease",
                value: { state: "released", leaseId: "lease" },
              },
            };
          },
        },
        streams: {
          async read({ startEventSeq }) {
            reads++;
            if (reads === 1)
              return { events: [], nextEventSeq: "1", hasMore: false };
            if (reads === 2) {
              // The SDK deadline elapses during the read, before the last event is visible.
              now = 51 + lateResponseWaitMs;
              return {
                events: [intent, early ? rx : tx],
                nextEventSeq: "3",
                hasMore: false,
              };
            }
            assert.equal(startEventSeq, "3");
            return {
              events: [early ? tx : rx],
              nextEventSeq: "4",
              hasMore: false,
            };
          },
        },
        progress: { report() {} },
      },
    );
    const outcome = evidence === "source" ? "matched" : "response_timeout";
    assert.deepEqual(result, {
      outcome,
      completedSteps: outcome === "matched" ? 1 : 0,
      attempted: [
        { operationId, outcome, ...(evidence && { [evidence]: source }) },
      ],
    });
    assert.deepEqual(calls, ["lease.acquire", "session.tx", "lease.release"]);
    assert.equal(reads, 3);
  });
}
