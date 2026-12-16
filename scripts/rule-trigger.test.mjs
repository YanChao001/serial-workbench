import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-automation/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-automation/main.ts";
import {
  createRuleTrigger,
  ruleTriggerAction,
} from "../packages/plugin-sdk/examples/reference-automation/rule-trigger.ts";

const target = {
  kind: "session",
  id: "local-device",
  hostId: "test-host",
  sessionId: "local-device",
  sessionEpoch: "2",
};
const rx = {
  kind: "rx",
  hostId: target.hostId,
  sessionId: target.sessionId,
  sessionEpoch: target.sessionEpoch,
  eventSeq: "20",
  time: {
    clockId: "clock",
    sourceMonoNs: "1000",
    precision: { source: "host_read", resolutionNs: "100" },
  },
  payload: { byteStart: "21", byteEnd: "27", bytesBase64: "QUxBUk0K" },
};

function fixture({
  old = false,
  configurationChanged = false,
  readAfterMatch,
  deniedOnEffect = false,
  cancelBeforeWrite = false,
  closedAfterMatch = false,
  beforeArm,
  onWait,
  childAction,
  action,
} = {}) {
  const requests = [];
  const readCursors = [];
  const progress = [];
  const closed = {
    ...rx,
    kind: "lifecycle",
    eventSeq: "21",
    payload: { state: "closed" },
  };
  const controller = new AbortController();
  let time = 0;
  const handler = createRuleTrigger(
    async (ms, signal) => {
      onWait?.(ms, { requests, readCursors, controller });
      time += ms;
      signal.throwIfAborted();
    },
    () => time,
  );
  const task = {
    signal: controller.signal,
    progress: { report: (report) => progress.push(report) },
    streams: {
      async read({ startEventSeq }) {
        readCursors.push(startEventSeq);
        if (readCursors.length === 1) await beforeArm?.();
        if (
          (old && readCursors.length === 1) ||
          (!old && readCursors.length === 2)
        )
          return closedAfterMatch
            ? { events: [rx, closed], hasMore: false, nextEventSeq: "22" }
            : { events: [rx], hasMore: false, nextEventSeq: "21" };
        if (closedAfterMatch && startEventSeq === "21")
          return { events: [closed], hasMore: false, nextEventSeq: "22" };
        if (
          requests.some((request) => request.actionId === "lease.acquire") &&
          cancelBeforeWrite
        )
          controller.abort();
        if (deniedOnEffect && startEventSeq === "21")
          throw Object.assign(new Error("Access changed"), {
            code: "PERMISSION_DENIED",
          });
        if (readAfterMatch && startEventSeq === "21") {
          const page = readAfterMatch(
            requests.some(({ actionId }) => actionId === "lease.acquire"),
          );
          if (page) return page;
        }
        if (configurationChanged && startEventSeq === "21")
          return {
            events: [{ ...rx, kind: "configuration_boundary", eventSeq: "21" }],
            hasMore: false,
            nextEventSeq: "22",
          };
        return { events: [], hasMore: false, nextEventSeq: startEventSeq };
      },
    },
    actions: {
      async invokeChild(intent) {
        requests.push(intent);
        if (intent.actionId === "lease.acquire")
          return {
            state: "running",
            result: {
              kind: "lease",
              value: { state: "active", leaseId: "lease-1" },
            },
          };
        if (intent.actionId === "lease.release")
          return {
            state: "succeeded",
            result: {
              kind: "lease",
              value: { state: "released", leaseId: "lease-1" },
            },
          };
        if (intent.actionId === "session.tx")
          return {
            state: "succeeded",
            operationId: "write-1",
            result: {
              kind: "tx",
              value: {
                outcome: "accepted",
                operationId: "write-1",
                sessionId: target.sessionId,
                sessionEpoch: target.sessionEpoch,
                bytesBase64: intent.params.bytesBase64,
              },
            },
          };
        return childAction(intent);
      },
    },
  };
  function run(effect, options = {}) {
    return (action ?? handler)(
      {
        target,
        params: {
          startEventSeq: "20",
          definition: JSON.stringify({
            version: 1,
            startAtBoundary: true,
            observationMs: 60,
            condition: { kind: "regex", pattern: "^ALARM$" },
            effect,
            ...options,
          }),
        },
      },
      task,
    );
  }
  return { requests, readCursors, progress, run };
}

test("arms at a fresh cursor and performs at most one fully acknowledged serial write", async () => {
  const { requests, readCursors, run } = fixture();
  const result = await run({ kind: "send", bytesBase64: "UkVTRVQK" });
  assert.equal(result.outcome, "written");
  assert.equal(result.operationId, "write-1");
  assert.equal(result.source.byteStart, "21");
  assert.equal(result.source.byteEnd, "27");
  assert.deepEqual(readCursors, ["20", "20", "21"]);
  assert.deepEqual(
    requests.map(({ actionId }) => actionId),
    ["lease.acquire", "session.tx", "lease.release"],
  );
  assert.equal(requests[1].leaseId, "lease-1");
  assert.deepEqual(requests[1].target, target);
});

test("historical RX at arm time and a changed configuration cannot trigger serial output", async () => {
  const historical = fixture({ old: true });
  assert.deepEqual(
    await historical.run(
      { kind: "send", bytesBase64: "UkVTRVQK" },
      { startAtBoundary: false },
    ),
    { outcome: "timed_out" },
  );
  assert.deepEqual(historical.requests, []);
  const changed = fixture({ configurationChanged: true });
  assert.deepEqual(
    await changed.run({ kind: "send", bytesBase64: "UkVTRVQK" }),
    {
      outcome: "source_changed",
    },
  );
  assert.deepEqual(
    changed.requests.map(({ actionId }) => actionId),
    ["lease.acquire", "lease.release"],
  );
});

test("cancellation after capturing the match prevents admission of a write", async () => {
  const { requests, run } = fixture({ cancelBeforeWrite: true });
  await assert.rejects(run({ kind: "send", bytesBase64: "UkVTRVQK" }), {
    name: "AbortError",
  });
  assert.deepEqual(
    requests.map(({ actionId }) => actionId),
    ["lease.acquire"],
  );
});

test("a SQLite test peer receives one scoped write despite duplicate arming and none after revocation", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE alarms (host TEXT, session TEXT, epoch TEXT, label TEXT, value INTEGER)",
    );
    const insert = db.prepare("INSERT INTO alarms VALUES (?, ?, ?, ?, ?)");
    const effect = {
      kind: "action",
      actionId: "example.storage.record",
      params: { mode: "append", row: ["temperature", 72] },
    };
    // This peer exercises the child action contract, not an installed plugin.
    function record({ actionId, target: scope, params }) {
      assert.equal(actionId, effect.actionId);
      assert.deepEqual(scope, target);
      assert.deepEqual(params, effect.params);
      insert.run(
        scope.hostId,
        scope.sessionId,
        scope.sessionEpoch,
        ...params.row,
      );
      return { state: "succeeded", operationId: "sqlite-write-1" };
    }
    const duplicate = fixture({ childAction: record });
    const first = fixture({
      async childAction(intent) {
        assert.deepEqual(await duplicate.run(effect), {
          outcome: "already_armed",
        });
        return record(intent);
      },
    });
    const result = await first.run(effect);
    assert.equal(result.outcome, "action_completed");
    assert.equal(result.operationId, "sqlite-write-1");
    assert.equal(result.source.eventStart, "20");
    assert.deepEqual(duplicate.requests, []);

    const denied = fixture({ childAction: record, deniedOnEffect: true });
    await assert.rejects(denied.run(effect), { code: "PERMISSION_DENIED" });
    assert.deepEqual(denied.requests, []);
    const rows = db.prepare("SELECT * FROM alarms").all();
    assert.equal(rows.length, 1);
    assert.deepEqual(
      { ...rows[0] },
      {
        host: target.hostId,
        session: target.sessionId,
        epoch: target.sessionEpoch,
        label: "temperature",
        value: 72,
      },
    );
  } finally {
    db.close();
  }
});

test("the trigger can return a traceable notification", async () => {
  const notify = fixture();
  const result = await notify.run({
    kind: "notify",
    message: "High temperature",
  });
  assert.equal(result.outcome, "notification");
  assert.equal(result.message, "High temperature");
  assert.equal(result.source.eventStart, "20");
  assert.deepEqual(notify.requests, []);
});

test("rejected effects cannot use a self trigger or bypass the rule's transaction direction", async () => {
  const { run, requests, readCursors } = fixture();
  for (const actionId of [
    "swb.reference.automation.rule",
    "swb.builtin.automation.rule",
    "session.tx",
    "lease.release",
  ])
    await assert.rejects(
      run({ kind: "action", actionId, params: {} }),
      /invalid rule effect/i,
    );
  assert.deepEqual(requests, []);
  assert.deepEqual(readCursors, []);
});

test("the reference package registers the rule action and preserves the declared source contract", async () => {
  assert.equal(validateNodePackageManifest(manifest), true);
  const actions = new Map();
  const context = { actions: { register: (id, fn) => actions.set(id, fn) } };
  const dispose = register(context);
  try {
    const contributed = manifest.contributes.actions.find(
      ({ actionId }) => actionId === ruleTriggerAction,
    );
    assert.ok(contributed);
    const action = actions.get(ruleTriggerAction);
    assert.equal(typeof action, "function");
    const { run } = fixture({ action });
    const report = await run({ kind: "notify", message: "Alarm" });
    const output = new Ajv({ strict: false }).compile(contributed.outputSchema);
    assert.equal(output(report), true, JSON.stringify(output.errors));
    assert.equal(output({ outcome: "written" }), false);
    assert.equal(report.source.eventEnd, "21");
    assert.deepEqual(Object.keys(report.source).sort(), [
      "byteEnd",
      "byteStart",
      "direction",
      "eventEnd",
      "eventStart",
      "hostId",
      "sessionEpoch",
      "sessionId",
    ]);
  } finally {
    dispose();
  }
});

test("a closed lifecycle after a match prevents notification and authorized dispatch", async () => {
  for (const effect of [
    { kind: "notify", message: "Alarm" },
    { kind: "action", actionId: "example.storage.record", params: {} },
  ]) {
    const { requests, run } = fixture({ closedAfterMatch: true });
    assert.deepEqual(await run(effect), { outcome: "source_changed" });
    assert.deepEqual(requests, []);
  }
});

test("equivalent rules in independent requests can only arm once per exact session", async () => {
  const entering = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  const first = fixture({
    beforeArm: () => {
      entering.resolve();
      return proceed.promise;
    },
  });
  const effect = { kind: "notify", message: "Alarm" };
  const pending = first.run(effect);
  try {
    await entering.promise;
    const duplicate = fixture();
    const equivalent = { pattern: "^ALARM$", ignoreCase: false, kind: "regex" };
    assert.deepEqual(await duplicate.run(effect, { condition: equivalent }), {
      outcome: "already_armed",
    });
    assert.deepEqual(duplicate.readCursors, []);
    assert.deepEqual(duplicate.progress, []);
    assert.deepEqual(duplicate.requests, []);
  } finally {
    proceed.resolve();
  }
  assert.equal((await pending).outcome, "notification");
  assert.deepEqual(
    first.progress.map(({ completed }) => completed),
    ["0", "1"],
  );
  assert.equal((await fixture().run(effect)).outcome, "notification");
});

test("delayed response waits without taking a lease, then fences the source before and within the lease", async () => {
  const { requests, readCursors, run } = fixture({
    onWait(ms, { requests, readCursors }) {
      assert.equal(ms, 275);
      assert.equal(requests.length, 0);
      assert.deepEqual(readCursors, ["20", "20"]);
    },
  });
  const result = await run({
    kind: "send",
    bytesBase64: "UE9ORw==",
    responseDelayMs: 275,
  });
  assert.equal(result.outcome, "written");
  assert.deepEqual(readCursors, ["20", "20", "21", "21"]);
  assert.deepEqual(
    requests.map(({ actionId }) => actionId),
    ["lease.acquire", "session.tx", "lease.release"],
  );
  assert.equal(requests[1].leaseId, "lease-1");
});

test("cancel or a changed source during the response delay cannot reserve or write to the port", async () => {
  const cancelled = fixture({
    onWait(_ms, { controller }) {
      controller.abort();
    },
  });
  const effect = {
    kind: "send",
    bytesBase64: "UE9ORw==",
    responseDelayMs: 250,
  };
  await assert.rejects(cancelled.run(effect), { name: "AbortError" });
  assert.deepEqual(cancelled.requests, []);

  const changed = fixture({ configurationChanged: true });
  assert.deepEqual(await changed.run(effect), { outcome: "source_changed" });
  assert.deepEqual(changed.requests, []);
  const denied = fixture({ deniedOnEffect: true });
  await assert.rejects(denied.run(effect), { code: "PERMISSION_DENIED" });
  assert.deepEqual(denied.requests, []);
});

for (const afterLease of [false, true]) {
  for (const fault of [
    "skipped event",
    "expired cursor",
    "new session epoch",
  ]) {
    test(`delayed reply stops on ${fault} ${afterLease ? "after" : "before"} acquiring the lease`, async () => {
      const { run, requests, readCursors } = fixture({
        readAfterMatch(acquired) {
          if (acquired !== afterLease) return;
          if (fault === "expired cursor")
            throw Object.assign(new Error("Expired"), {
              code: "CURSOR_EXPIRED",
            });
          const skipped = fault === "skipped event";
          return {
            events: [
              {
                ...rx,
                eventSeq: skipped ? "22" : "21",
                sessionEpoch: skipped ? rx.sessionEpoch : "3",
              },
            ],
            nextEventSeq: skipped ? "23" : "22",
            hasMore: false,
          };
        },
      });
      const result = await run({
        kind: "send",
        bytesBase64: "UE9ORw==",
        responseDelayMs: 250,
      });
      assert.deepEqual(result, { outcome: "source_changed" });
      assert.deepEqual(
        readCursors,
        afterLease ? ["20", "20", "21", "21"] : ["20", "20", "21"],
      );
      assert.deepEqual(
        requests.map(({ actionId }) => actionId),
        afterLease ? ["lease.acquire", "lease.release"] : [],
      );
      if (afterLease) {
        assert.equal(requests[1].params.leaseId, "lease-1");
        assert.deepEqual(requests[1].target, target);
      }
    });
  }
}

test("invalid response delays fail before observing or acting on the session", async () => {
  for (const responseDelayMs of [-1, 2.5, "250", null, 10001]) {
    const { requests, readCursors, run } = fixture();
    await assert.rejects(
      run({ kind: "send", bytesBase64: "UE9ORw==", responseDelayMs }),
      /response delay/i,
    );
    assert.deepEqual(requests, []);
    assert.deepEqual(readCursors, []);
  }
});

test("equivalent HEX spelling cannot arm a second copy of the same request", async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const first = fixture({
    beforeArm() {
      entered.resolve();
      return release.promise;
    },
  });
  const effect = { kind: "notify", message: "One match" };
  const pending = first.run(effect, {
    condition: { kind: "hex", hex: "41 4c 41 52 4d 0a" },
  });
  try {
    await entered.promise;
    const second = fixture();
    assert.deepEqual(
      await second.run(effect, {
        condition: { kind: "hex", hex: "414C41524D0A" },
      }),
      { outcome: "already_armed" },
    );
    assert.deepEqual(second.readCursors, []);
  } finally {
    release.resolve();
  }
  assert.equal((await pending).outcome, "notification");
});
