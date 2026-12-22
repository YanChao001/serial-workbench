import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-automation/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-automation/main.ts";

const id = "swb.reference.automation.monitor";
const target = {
  hostId: "host",
  kind: "session",
  id: "s",
  sessionId: "s",
  sessionEpoch: "4",
};
const protocol = {
  version: "1",
  byteLength: 2,
  fields: [
    {
      kind: "integer",
      id: "V",
      byteOffset: 0,
      width: 1,
      order: "big",
      signed: true,
      scale: "0.1",
      unit: "V",
    },
    {
      kind: "checksum",
      id: "sum",
      byteOffset: 1,
      algorithm: "sum",
      order: "little",
      coverageStart: 0,
      coverageEnd: 1,
    },
  ],
};
const high = {
  protocol,
  field: "V",
  high: 0.3,
  hysteresis: 0.1,
  consecutive: 2,
};
const start = 9007199254740993n;
const params = {
  definition: JSON.stringify(high),
  startEventSeq: "11",
  configurationRevision: "7",
  startAtBoundary: true,
};
const action = manifest.contributes.actions.find((a) => a.actionId === id);
const validate = new Ajv().compile(action.outputSchema);

function fixture(follow, options = {}) {
  const controller = new AbortController();
  const published = [];
  const handlers = new Map();
  register({
    actions: { register: (name, handler) => handlers.set(name, handler) },
  });
  const handler = handlers.get(id);
  let offset = start;
  let sequence = 11n;
  const rx = (bytes, overrides = {}) => {
    const eventSeq = String(sequence++);
    const byteStart = String(offset);
    offset += BigInt(bytes.length);
    return {
      ...target,
      kind: "rx",
      instanceEpoch: "9",
      configurationRevision: "7",
      eventSeq,
      time: {
        clockId: "clock",
        sourceMonoNs: eventSeq,
        receivedWallTime: "2026-12-22T00:00:00Z",
      },
      payload: {
        byteStart,
        byteEnd: String(offset),
        bytesBase64: Buffer.from(bytes).toString("base64"),
      },
      ...overrides,
    };
  };
  const task = {
    signal: controller.signal,
    actions: { invokeChild: () => assert.fail("Unexpected child action") },
    streams: {
      async read(request) {
        assert.equal(request.startEventSeq, "11");
        return (
          options.tail ?? { events: [], nextEventSeq: "11", hasMore: false }
        );
      },
      async followSession(request, hooks) {
        assert.equal(request.sessionEpoch, target.sessionEpoch);
        assert.equal(request.startEventSeq, "11");
        await follow(hooks, rx);
        await hooks.onDisconnect?.({ reason: { kind: "closed" } });
      },
      async publishDerived(entry) {
        published.push(entry);
        await options.publish?.(entry);
        return { position: String(published.length) };
      },
    },
  };
  return {
    published,
    controller,
    run: async (overrides = {}) => {
      const result = await handler(
        {
          hostId: "host",
          instanceEpoch: "9",
          target,
          params: { ...params, ...overrides },
        },
        task,
      );
      assert.ok(validate(result));
      return result;
    },
  };
}

test("registers a cancellable session monitor with only content.read", () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.deepEqual(action.permissions, ["content.read"]);
  assert.deepEqual(action.targetKinds, ["session"]);
  assert.equal(action.cancellation, "cooperative");
  const input = new Ajv().compile(action.inputSchema);
  assert.ok(input(params));
  assert.equal(input({ ...params, startAtBoundary: false }), false);
  assert.equal(input({ ...params, effect: "send" }), false);
});

test("publishes every trigger and recovery from split and coalesced frames with the confirming byte range", async () => {
  const f = fixture(async ({ onReceive }, rx) => {
    await onReceive(rx([3, 3, 4]));
    await onReceive(rx([4, 3, 3, 2, 2]));
    await onReceive(rx([2, 2, 4, 4, 5, 5, 2, 2, 1, 1]));
  });
  assert.deepEqual(await f.run(), {
    outcome: "disconnected",
    lastPosition: "4",
  });
  assert.deepEqual(
    f.published.map(({ value: { active, value } }) => [active, value]),
    [
      [true, 0.4],
      [false, 0.2],
      [true, 0.5],
      [false, 0.1],
    ],
  );
  assert.deepEqual(f.published[0].sources, [
    {
      hostId: "host",
      sessionId: "s",
      sessionEpoch: "4",
      direction: "rx",
      eventStart: "11",
      eventEnd: "13",
      byteStart: String(start + 2n),
      byteEnd: String(start + 4n),
    },
  ]);
  assert.equal(f.published[0].value.time.sourceMonoNs, "12");
  assert.equal(f.published[0].unit, "V");
  assert.equal(f.published[3].sources[0].byteEnd, String(start + 18n));
});

test("bounds a split confirmation by the Host source window and keeps equal samples latched", async () => {
  const definition = JSON.stringify({ ...high, consecutive: 1, hysteresis: 0 });
  for (const end of [110, 111]) {
    const f = fixture(async ({ onReceive }, rx) => {
      await onReceive(rx([3]));
      await onReceive(rx([3, 3, 3, 2, 2], { eventSeq: String(end) }));
    });
    if (end === 110) {
      assert.equal((await f.run({ definition })).outcome, "disconnected");
      assert.deepEqual(
        f.published.map((e) => [e.value.active, e.value.value]),
        [
          [true, 0.3],
          [false, 0.2],
        ],
      );
      assert.equal(f.published[0].sources[0].eventEnd, "111");
    } else {
      assert.deepEqual(await f.run({ definition }), {
        outcome: "source_changed",
        lastPosition: "0",
      });
      assert.equal(f.published.length, 0);
    }
  }
});

test("invalid checksums reset debounce on both sides of a negative low limit", async () => {
  const { high: _, ...common } = high;
  const f = fixture(async ({ onReceive }, rx) => {
    await onReceive(rx([-3, -3, -4, 0, -3, -3]));
    await onReceive(rx([-4, -4, -2, -2, -2, 0, -2, -2]));
    await onReceive(rx([-2, -2]));
  });
  await f.run({ definition: JSON.stringify({ ...common, low: -0.3 }) });
  assert.deepEqual(
    f.published.map((e) => [
      e.value.active,
      e.value.value,
      e.sources[0].byteStart,
    ]),
    [
      [true, -0.4, String(start + 6n)],
      [false, -0.2, String(start + 14n)],
    ],
  );
});

test("rejects malformed rules, unconfirmed boundaries and an already advanced tail", async () => {
  const f = fixture(() => assert.fail("Unexpected monitor"));
  for (const overrides of [
    { startAtBoundary: false },
    { startEventSeq: "0" },
    { configurationRevision: "18446744073709551616" },
    ...[
      { consecutive: 0 },
      { field: "sum" },
      { hysteresis: -1 },
      { low: 0.2 },
      { effect: "send" },
    ].map((extra) => ({ definition: JSON.stringify({ ...high, ...extra }) })),
  ])
    await assert.rejects(f.run(overrides));
  const stale = fixture(() => assert.fail("Stale reader"), {
    tail: { events: [{}], nextEventSeq: "12", hasMore: false },
  });
  assert.equal((await stale.run()).outcome, "source_changed");
});

test("does not bridge a clock, byte, configuration, epoch or stream gap", async () => {
  for (const error of [
    { sessionEpoch: "5" },
    { configurationRevision: "8" },
    { instanceEpoch: "10" },
    { time: { clockId: "other", sourceMonoNs: "20" } },
    { time: { clockId: "clock", sourceMonoNs: "3" } },
    "bytes",
    "source_gap",
    "cursor_expired",
  ]) {
    const f = fixture(async ({ onReceive, onError }, rx) => {
      await onReceive(rx([3, 3, 3, 3, 2, 2]));
      if (error === "bytes") rx([1, 1]);
      else if (typeof error === "string") return onError({ kind: error });
      await onReceive(rx([2, 2], error === "bytes" ? {} : error));
    });
    assert.deepEqual(await f.run(), {
      outcome: "source_changed",
      lastPosition: "1",
    });
    assert.equal(f.published.length, 1);
  }
});

test("awaits publication, prevents a second owner and stops before another event after cancellation", async () => {
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const f = fixture(
    async ({ onReceive }, rx) => onReceive(rx([3, 3, 3, 3, 2, 2, 2, 2])),
    {
      publish: async () => {
        entered.resolve();
        await resume.promise;
      },
    },
  );
  const active = f.run();
  await entered.promise;
  try {
    assert.equal((await f.run()).outcome, "already_armed");
    assert.equal(f.published.length, 1);
    f.controller.abort();
  } finally {
    resume.resolve();
  }
  await assert.rejects(active, { name: "AbortError" });
  assert.equal(f.published.length, 1);
  const fresh = fixture(async () => {});
  assert.equal((await fresh.run()).outcome, "disconnected");
});

test("propagates permission loss and backend failure without continuing", async () => {
  const f = fixture(
    async ({ onReceive }, rx) => onReceive(rx([3, 3, 3, 3, 2, 2, 2, 2])),
    {
      publish: () => {
        throw new Error("PERMISSION_DENIED");
      },
    },
  );
  await assert.rejects(f.run(), /PERMISSION_DENIED/);
  assert.equal(f.published.length, 1);
  await assert.rejects(
    fixture(({ onError }) => onError({ kind: "backend_fault" })).run(),
    /session failed/,
  );
});
