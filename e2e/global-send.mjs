import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sessionScopes } from "./session-scopes.mjs";
import { hostQuery, nativeValue } from "./settings.mjs";

export function createSendTargetProbe(enabled = true) {
  let previous;
  return (trace) => {
    const line = trace.findLast((entry) =>
      entry.includes("target: window=main "),
    );
    const match = line?.match(
      /target: window=main revision=(\d+) enabled=(true|false)\s*$/,
    );
    const revision = match?.[2] === String(enabled) ? match[1] : undefined;
    const ready = revision !== undefined && revision === previous;
    previous = revision;
    return { line, ready };
  };
}

export function rawRxBytes({ events }) {
  return Buffer.concat(
    events
      .filter(({ kind }) => kind === "rx")
      .map(({ payload }) => Buffer.from(payload.bytesBase64, "base64")),
  );
}

export function checkGlobalSendRaw(page, bytes, expectedRx = bytes) {
  const tx = page.events.filter(({ kind }) => kind === "tx");
  const intents = page.events.filter(({ kind }) => kind === "tx_intent");
  assert.equal(tx.length, 1, "One confirmed send must produce one TX");
  assert.equal(intents.length, 1);
  assert.equal(tx[0].payload.operationId, intents[0].payload.operationId);
  assert.equal(tx[0].payload.outcome, "accepted");
  assert.deepEqual(tx[0].payload.unknownRanges, []);
  assert.deepEqual(Buffer.from(tx[0].payload.bytesBase64, "base64"), bytes);
  assert.deepEqual(rawRxBytes(page), expectedRx);
}

export async function globalSendRawReader() {
  const { read } = await virtualEchoRawProbe();
  return read;
}

export function virtualEchoRawProbe() {
  return deviceRawProbe("virtual:echo");
}

export async function deviceRawProbe(deviceId) {
  const { attachment, generation } = await nativeValue("host_attachment");
  const scopes = await hostQuery("state.scopes", "host");
  assert.equal(scopes.kind, "scopes");
  const open = [];
  for (const { target } of sessionScopes(scopes.value.scopes)) {
    const result = await query(
      "host_request",
      "action.query",
      "session.get",
      target,
      {},
    );
    // 已关闭的会话在作用域快照中可能仍有记录，目标设备仍须恰好有一个打开的会话。
    if (result === null) continue;
    assert.equal(result.kind, "session");
    if (result.value.deviceId === deviceId && result.value.state === "open")
      open.push({ target, session: result.value });
  }
  assert.equal(open.length, 1, "Expected one open session for " + deviceId);
  const [{ target: scope, session }] = open;
  const target = {
    ...scope,
    sessionId: session.sessionId,
    sessionEpoch: session.sessionEpoch,
  };
  const read = async (startEventSeq) => {
    const page = await query(
      "host_raw_request",
      "stream.read",
      "stream.read",
      target,
      {
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
        startEventSeq,
        maxEvents: "100",
        maxBytes: "262144",
      },
    );
    // 专用 stream.read 方法的结果直接返回页。action.query 才使用 kind/value。
    assert.ok(Array.isArray(page.events), "Expected a Raw stream page");
    assert.equal(page.hasMore, false, "Unexpected extra Raw history");
    assert.ok(
      page.events.every(
        (event) =>
          event.hostId === attachment.hostId &&
          event.instanceEpoch === attachment.instanceEpoch &&
          event.sessionId === session.sessionId &&
          event.sessionEpoch === session.sessionEpoch,
      ),
    );
    return page;
  };
  const before = await query(
    "host_raw_request",
    "action.query",
    "stream.cursor",
    target,
    {},
  );
  assert.equal(before.kind, "stream_cursor");
  assert.equal(before.value.target.sessionId, session.sessionId);
  assert.equal(before.value.target.sessionEpoch, session.sessionEpoch);
  assert.equal(before.value.cursor.hostId, attachment.hostId);
  assert.equal(before.value.cursor.instanceEpoch, attachment.instanceEpoch);
  const firstEventSeq = (BigInt(before.value.cursor.position) + 1n).toString();
  return { session, read: () => read(firstEventSeq) };

  async function query(command, method, actionId, target, params) {
    const reply = await nativeValue(command, {
      generation,
      request: {
        method,
        params: {
          protocolVersion: attachment.protocolVersion,
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          actorId: attachment.actorId,
          requestId: randomUUID(),
          actionId,
          target,
          params,
          revealTarget: { pageId: "workbench" },
        },
      },
    });
    if (
      actionId === "session.get" &&
      reply.ok === false &&
      reply.error?.code === "NOT_FOUND"
    )
      return null;
    assert.equal(reply.ok, true, `${actionId}: ${reply.error?.code}`);
    return reply.result;
  }
}
