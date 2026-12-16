import { describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { parseReply, parseWireFrame } from "@serial-workbench/contracts";
import type {
  Query,
  RawBatch,
  SessionSnapshot,
  WireFrame,
} from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import {
  DEFAULT_RECEIVE_HISTORY,
  ReceiveHistoryBuffer,
  setReceiveHistoryLimits,
} from "./receive-history";
import fixtures from "../../packages/contracts/src/generated/fixtures.json";
import { createHostConnection } from "./host-client";
import { createHostWorkspace } from "@/providers/host-controller";
import type { HostNativePort } from "./host-client";
import { reportClientError } from "./report-error";
vi.mock("./report-error", () => ({ reportClientError: vi.fn() }));

function fixture(schema: string): unknown {
  const value = fixtures.valid.find((item) => item.schema === schema);
  if (!value) throw new Error(`Fixture missing: ${schema}`);
  return value.value;
}
async function setupReader(
  limits: {
    maxReaderQueueBytes?: string;
    maxBatchBytes?: string;
  } = {},
  secondSessionId?: string,
) {
  const sessionReply = parseReply({
    ok: true,
    result: { kind: "session", value: fixture("SessionSnapshot") },
  });
  if (
    !sessionReply.ok ||
    !("kind" in sessionReply.result) ||
    sessionReply.result.kind !== "session"
  )
    throw new Error("session fixture");
  let session = sessionReply.result.value;
  const attachment = {
    hostId: "host",
    instanceEpoch: "7",
    protocolVersion: "1.0" as const,
    catalogVersion: "1",
    actorId: "actor",
    clientId: "client",
    requestContext: "signed-context",
    requestContextAcceptUntil: "2026-11-08T00:00:00Z",
    limits: {
      maxRequestBytes: "1000000",
      maxPageItems: "100",
      maxBatchBytes: "1000000",
      maxReaderQueueBytes: "1000000",
      resultRetentionMs: "1000",
      maxLeaseTtlMs: "1000",
      ...limits,
    },
  };
  const other = secondSessionId
    ? { ...session, sessionId: secondSessionId, deviceId: "other-port" }
    : undefined;
  const target = (value = session) => ({
    hostId: attachment.hostId,
    kind: "session",
    id: value.sessionId,
    sessionId: value.sessionId,
    sessionEpoch: value.sessionEpoch,
  });
  const cursor = (id = session.sessionId) => ({
    hostId: attachment.hostId,
    instanceEpoch: attachment.instanceEpoch,
    scopeId: id === secondSessionId ? "other-raw" : "opaque-raw",
    position: "0",
  });
  const stateCursor = () => ({
    ...cursor(),
    scopeId: "opaque-state",
    position: session.revision,
  });
  let stateChannel: {
    id: string;
    query: Query;
    deliver: (frame: WireFrame) => void;
  };
  let stateCount = 0;
  const deliveries: Array<{
    query: Query;
    batch: (value: RawBatch) => void;
    lifecycle: (value: WireFrame) => void;
    id: string;
  }> = [];
  const native: HostNativePort = {
    attachment: vi.fn().mockResolvedValue({ attachment, generation: "3" }),
    request: vi.fn<HostNativePort["request"]>(async (request) => {
      if (request.method !== "action.query")
        throw new Error("Unexpected invoke");
      const query = request.params;
      if (query.actionId === "state.scopes")
        return {
          ok: true,
          result: {
            kind: "scopes",
            value: {
              scopes: [
                { scopeId: "opaque-state", target: target() },
                ...(other
                  ? [{ scopeId: "other-state", target: target(other) }]
                  : []),
              ],
            },
          },
        };
      if (query.actionId === "state.snapshot") {
        const secondary = query.params.scopeId === "other-state";
        const snapshot = secondary ? other : session;
        if (!snapshot) throw new Error("Unknown state scope");
        return {
          ok: true,
          result: {
            kind: "snapshot",
            value: {
              hostId: attachment.hostId,
              instanceEpoch: attachment.instanceEpoch,
              revision: snapshot.revision,
              cursor: {
                ...stateCursor(),
                scopeId: secondary ? "other-state" : "opaque-state",
                position: snapshot.revision,
              },
              state: JSON.parse(JSON.stringify(snapshot)),
            },
          },
        };
      }
      if (query.actionId === "device.list")
        return {
          ok: true,
          result: { kind: "devices", value: { devices: [], stale: false } },
        };
      if (query.actionId === "catalog.list")
        return {
          ok: true,
          result: {
            kind: "catalog",
            value: { catalogVersion: "1", items: [] },
          },
        };
      if (query.actionId === "workspace.read") {
        const parsed = parseReply({
          ok: true,
          result: {
            kind: "workspace",
            value: fixture("WorkspaceDocumentResult"),
          },
        });
        if (
          !parsed.ok ||
          !("kind" in parsed.result) ||
          parsed.result.kind !== "workspace"
        )
          throw new Error("fixture");
        return {
          ok: true,
          result: {
            kind: "workspace",
            value: {
              ...parsed.result.value,
              scope: { ...parsed.result.value.scope, target: query.target },
            },
          },
        };
      }
      throw new Error(query.actionId);
    }),
    subscribe: vi.fn(async (query, deliver) => {
      stateChannel = { id: `state-${stateCount++}`, query, deliver };
      return stateChannel.id;
    }),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    rawUnsubscribe: vi.fn().mockResolvedValue(undefined),
    ack: vi.fn().mockResolvedValue(undefined),
    rawRequest: vi.fn<HostNativePort["rawRequest"]>(async (request) => {
      if (request.method !== "action.query") throw new Error("query required");
      const query = request.params;
      if (query.actionId === "stream.cursor")
        return parseReply({
          ok: true,
          result: {
            kind: "stream_cursor",
            value: {
              target: target(
                query.target.sessionId === secondSessionId ? other : session,
              ),
              cursor: cursor(query.target.sessionId),
            },
          },
        });
      if (query.actionId === "stream.credit")
        return parseReply({
          ok: true,
          result: {
            kind: "stream_credit",
            value: {
              ackCursor: query.params.ackCursor,
              grantedBytesTotal: query.params.grantedBytesTotal,
              sentBytesTotal: "640",
              acknowledgedBytesTotal: "640",
            },
          },
        });
      throw new Error(query.actionId);
    }),
    rawSubscribe: vi.fn(async (query, batch, lifecycle) => {
      const id = `raw-${deliveries.length}`;
      deliveries.push({ query, batch, lifecycle, id });
      return id;
    }),
  };
  const connection = await createHostConnection(native);
  const connectDevice = vi.fn(async () => session);
  const workspace = createHostWorkspace(connection, {
    connectDevice,
    chooseFile: vi.fn(),
    applyDocumentIntent: vi.fn(),
  });
  await workspace.refresh();
  function batch(index: number, previous: string, next: string, count = 1) {
    const delivery = deliveries[index];
    if (!delivery) throw new Error("reader not opened");
    const parsed = parseWireFrame({
      requestId: delivery.query.requestId,
      channel: "raw",
      body: { type: "rawBatch", batch: fixture("RawBatch") },
    });
    if (parsed.body.type !== "rawBatch") throw new Error("raw fixture");
    const item = parsed.body.batch.items[0];
    if (!item || item.kind !== "source") throw new Error("source fixture");
    const sessionId = delivery.query.target.sessionId ?? session.sessionId;
    const value: RawBatch = {
      subscriptionId: delivery.id,
      previousCursor: { ...cursor(sessionId), position: previous },
      cursor: { ...cursor(sessionId), position: next },
      items: Array.from({ length: count }, (_, offset) => ({
        kind: "source",
        event: {
          ...item.event,
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          sessionId,
          sessionEpoch: session.sessionEpoch,
          eventSeq: (BigInt(previous) + BigInt(offset) + 1n).toString(),
        },
      })),
    };
    delivery.batch(value);
  }
  return {
    connection,
    workspace,
    connectDevice,
    native,
    deliveries,
    batch,
    session,
    updateSession(value: SessionSnapshot) {
      const previousCursor = stateCursor();
      session = value;
      stateChannel.deliver({
        channel: "state",
        requestId: stateChannel.query.requestId,
        body: {
          type: "delta",
          subscriptionId: stateChannel.id,
          delta: {
            eventType: "session.changed",
            cursor: stateCursor(),
            previousCursor,
            revision: session.revision,
            payload: JSON.parse(JSON.stringify(session)),
          },
        },
      });
    },
    replaceSessionTarget(value: SessionSnapshot) {
      session = value;
      stateChannel.deliver({
        channel: "state",
        requestId: stateChannel.query.requestId,
        body: {
          type: "subscriptionEnded",
          subscriptionId: stateChannel.id,
          error: {
            code: "EPOCH_MISMATCH",
            message: "Session epoch changed",
            retryable: false,
          },
        },
      });
    },
  };
}
describe("Raw cursor expiry at subscription admission", () => {
  const cursor = {
    hostId: "host",
    instanceEpoch: "7",
    scopeId: "opaque-raw",
    position: "4",
  };

  function expired(
    oldest = cursor,
    scopeId = cursor.scopeId,
    snapshotRequired = true,
  ) {
    return new HostRequestError({
      code: "CURSOR_EXPIRED",
      message: "History evicted",
      retryable: false,
      details: { scopeId, snapshotRequired, oldestCursor: oldest },
    });
  }

  function currentCursor(
    h: Awaited<ReturnType<typeof setupReader>>,
    position: string,
  ) {
    return parseReply({
      ok: true,
      result: {
        kind: "stream_cursor",
        value: {
          target: {
            hostId: "host",
            kind: "session",
            id: h.session.sessionId,
            sessionId: h.session.sessionId,
            sessionEpoch: h.session.sessionEpoch,
          },
          cursor: { ...cursor, position },
        },
      },
    });
  }

  it.each([true, false])(
    "marks only evicted events once before the first batch (early=%s)",
    async (early) => {
      const h = await setupReader();
      const read = () =>
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      try {
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
        h.batch(0, "0", "1");
        await waitFor(() =>
          expect(h.native.rawRequest).toHaveBeenCalledTimes(3),
        );
        const old = h.deliveries[0]!;
        const subscribe = vi
          .mocked(h.native.rawSubscribe)
          .getMockImplementation()!;
        vi.mocked(h.native.rawSubscribe)
          .mockRejectedValueOnce(expired())
          .mockImplementationOnce(async (...args) => {
            const id = await subscribe(...args);
            if (early) h.batch(1, "4", "5");
            return id;
          });
        vi.mocked(h.native.rawRequest)
          .mockResolvedValueOnce(currentCursor(h, "5"))
          .mockResolvedValueOnce(currentCursor(h, "5"));
        old.lifecycle({
          requestId: old.query.requestId,
          channel: "raw",
          body: {
            type: "subscriptionEnded",
            subscriptionId: old.id,
            error: {
              code: "PERMISSION_DENIED",
              message: "Authorization changed",
              retryable: false,
            },
          },
        });
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
        expect(h.deliveries[1]?.query.params.after).toEqual(cursor);
        if (!early) {
          expect(read()?.items).toHaveLength(2);
          h.batch(1, "4", "5");
        }
        h.batch(0, "1", "2");
        const expected = [
          { kind: "source", event: { eventSeq: "1" } },
          {
            kind: "reader_gap",
            gap: {
              sessionId: h.session.sessionId,
              sessionEpoch: h.session.sessionEpoch,
              reason: "reader_overflow",
              missingEventRange: { start: "2", end: "5" },
            },
          },
          { kind: "source", event: { eventSeq: "5" } },
        ];
        await waitFor(() =>
          expect(read()).toMatchObject({
            error: null,
            items: expected,
            sourceItems: expected,
          }),
        );
      } finally {
        stop();
        h.workspace.dispose();
      }
    },
  );

  it.each([1, 10])(
    "keeps history but scopes the latest gap to the replacement reader (limit=%i)",
    async (maxRecords) => {
      const h = await setupReader();
      const read = () =>
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
      setReceiveHistoryLimits({ ...DEFAULT_RECEIVE_HISTORY, maxRecords });
      vi.mocked(h.native.rawSubscribe).mockRejectedValueOnce(expired());
      vi.mocked(h.native.rawRequest)
        .mockResolvedValueOnce(currentCursor(h, "0"))
        .mockResolvedValueOnce(currentCursor(h, "5"));
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      try {
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
        h.batch(0, "4", "5");
        await waitFor(() =>
          expect(read()?.sourceItems?.at(-1)).toMatchObject({
            kind: "source",
            event: { eventSeq: "5" },
          }),
        );
        expect(read()?.latestReaderGap?.missingEventRange).toEqual({
          start: "1",
          end: "5",
        });
        const retained = read()?.sourceItems;
        expect(retained?.some((item) => item.kind === "reader_gap")).toBe(
          maxRecords > 1,
        );
        const old = h.deliveries[0]!;
        vi.mocked(h.native.rawRequest).mockResolvedValueOnce(
          currentCursor(h, "5"),
        );
        old.lifecycle({
          requestId: old.query.requestId,
          channel: "raw",
          body: {
            type: "subscriptionEnded",
            subscriptionId: old.id,
            error: {
              code: "PERMISSION_DENIED",
              message: "Authorization changed",
              retryable: false,
            },
          },
        });
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
        expect(read()?.sourceItems).toEqual(retained);
        expect(read()?.latestReaderGap).toBeUndefined();
        const prior = retained?.at(-1);
        if (prior?.kind !== "source" || prior.event.kind !== "rx")
          throw new Error("missing RX");
        const active = h.deliveries[1]!;
        active.batch({
          subscriptionId: active.id,
          previousCursor: { ...cursor, position: "5" },
          cursor: { ...cursor, position: "6" },
          items: [
            {
              kind: "source",
              event: {
                ...prior.event,
                eventSeq: "6",
                payload: {
                  ...prior.event.payload,
                  byteStart: "2",
                  byteEnd: "4",
                },
              },
            },
          ],
        });
        await waitFor(() =>
          expect(read()?.sourceItems?.at(-1)).toMatchObject({
            kind: "source",
            event: { eventSeq: "6" },
          }),
        );
        expect(read()?.latestReaderGap).toBeUndefined();
        const gap = {
          hostId: cursor.hostId,
          instanceEpoch: cursor.instanceEpoch,
          sessionId: h.session.sessionId,
          sessionEpoch: h.session.sessionEpoch,
          reason: "reader_overflow" as const,
          missingEventRange: { start: "7", end: "9" },
        };
        active.batch({
          subscriptionId: active.id,
          previousCursor: { ...cursor, position: "6" },
          cursor: { ...cursor, position: "8" },
          items: [{ kind: "reader_gap", gap }],
        });
        await waitFor(() => expect(read()?.latestReaderGap).toEqual(gap));
        const source = {
          ...prior.event,
          eventSeq: "10",
          kind: "gap" as const,
          payload: { reason: "network_loss" as const, knownExtent: false },
        };
        active.batch({
          subscriptionId: active.id,
          previousCursor: { ...cursor, position: "8" },
          cursor: { ...cursor, position: "10" },
          items: [
            {
              kind: "source",
              event: {
                ...source,
                eventSeq: "9",
                payload: { reason: "backend_loss", knownExtent: false },
              },
            },
            { kind: "source", event: source },
          ],
        });
        await waitFor(() => expect(read()?.latestSourceGap).toEqual(source));
        expect(read()?.latestReaderGap).toEqual(gap);
      } finally {
        stop();
        h.workspace.dispose();
        setReceiveHistoryLimits(DEFAULT_RECEIVE_HISTORY);
      }
    },
  );

  it.each([
    expired({ ...cursor, hostId: "different" }),
    expired({ ...cursor, instanceEpoch: "8" }),
    expired({ ...cursor, scopeId: "other" }),
    expired(cursor, "other"),
    expired(cursor, cursor.scopeId, false),
    expired({ ...cursor, position: "0" }),
    expired({ ...cursor, position: "18446744073709551615" }),
    expired({ ...cursor, position: "bad" }),
  ])("does not advance an unusable cursor %#", async (error) => {
    const h = await setupReader();
    vi.mocked(h.native.rawSubscribe).mockRejectedValueOnce(error);
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
        ).toMatchObject({ error: { code: "CURSOR_EXPIRED" }, items: [] }),
      );
      expect(h.native.rawRequest).toHaveBeenCalledTimes(1);
      expect(h.native.rawSubscribe).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("retains only the reader gap summary when early delivery trims it and hides it after revocation", async () => {
    const h = await setupReader();
    const read = () =>
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
    const subscribe = vi.mocked(h.native.rawSubscribe).getMockImplementation()!;
    vi.mocked(h.native.rawSubscribe)
      .mockRejectedValueOnce(expired())
      .mockImplementationOnce(async (...args) => {
        const id = await subscribe(...args);
        h.batch(0, "4", "5");
        return id;
      });
    vi.mocked(h.native.rawRequest)
      .mockResolvedValueOnce(currentCursor(h, "0"))
      .mockResolvedValueOnce(currentCursor(h, "5"));
    setReceiveHistoryLimits({ ...DEFAULT_RECEIVE_HISTORY, maxRecords: 1 });
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      const expected = [{ kind: "source", event: { eventSeq: "5" } }];
      await waitFor(() =>
        expect(read()).toMatchObject({
          sourceSubscriptionId: "raw-0",
          items: expected,
          sourceItems: expected,
          trimmed: true,
          latestReaderGap: {
            reason: "reader_overflow",
            missingEventRange: { start: "1", end: "5" },
          },
        }),
      );
      const denied = {
        code: "PERMISSION_DENIED",
        message: "Revoked",
        retryable: false,
      };
      vi.mocked(h.native.rawRequest).mockResolvedValue(
        parseReply({ ok: false, error: denied }),
      );
      const live = h.deliveries[0]!;
      live.lifecycle({
        requestId: live.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: live.id,
          error: denied,
        },
      });
      await waitFor(() =>
        expect(read()?.error).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expect(read()?.latestReaderGap).toBeUndefined();
      expect(read()?.items).toEqual([]);
    } finally {
      stop();
      h.workspace.dispose();
      setReceiveHistoryLimits(DEFAULT_RECEIVE_HISTORY);
    }
  });

  it("rejects an oldest cursor beyond the refreshed stream head", async () => {
    const h = await setupReader();
    vi.mocked(h.native.rawSubscribe).mockRejectedValueOnce(expired());
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
        ).toMatchObject({ error: { code: "CURSOR_EXPIRED" }, items: [] }),
      );
      expect(h.native.rawRequest).toHaveBeenCalledTimes(2);
      expect(h.native.rawSubscribe).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("never shows the gap or previous data if recovery loses read permission", async () => {
    const h = await setupReader();
    const read = () =>
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      h.batch(0, "0", "1");
      await waitFor(() => expect(h.native.rawRequest).toHaveBeenCalledTimes(3));
      const denied = {
        code: "PERMISSION_DENIED",
        message: "Revoked",
        retryable: false,
      };
      vi.mocked(h.native.rawSubscribe).mockRejectedValueOnce(expired());
      vi.mocked(h.native.rawRequest)
        .mockResolvedValueOnce(currentCursor(h, "5"))
        .mockResolvedValue(parseReply({ ok: false, error: denied }));
      const old = h.deliveries[0]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: denied,
        },
      });
      await waitFor(() =>
        expect(read()).toMatchObject({
          error: { code: "PERMISSION_DENIED" },
          items: [],
        }),
      );
      expect(read()?.sourceItems).toBeUndefined();
      expect(read()?.sourceSubscriptionId).toBeUndefined();
      expect(h.native.rawSubscribe).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("bounds retries if the oldest cursor keeps advancing", async () => {
    const h = await setupReader();
    vi.mocked(h.native.rawRequest)
      .mockResolvedValueOnce(currentCursor(h, "0"))
      .mockResolvedValue(currentCursor(h, "20"));
    let oldest = 0;
    vi.mocked(h.native.rawSubscribe).mockImplementation(async () => {
      throw expired({ ...cursor, position: String(++oldest) });
    });
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
        ).toMatchObject({ error: { code: "CURSOR_EXPIRED" }, items: [] }),
      );
      expect(h.native.rawSubscribe).toHaveBeenCalledTimes(4);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });
});

describe("Raw history across automatic reconnect", () => {
  function recovering(session: SessionSnapshot): SessionSnapshot {
    return {
      ...session,
      revision: String(BigInt(session.revision) + 1n),
      state: "disconnected",
      reconnect: { state: "attempting", attempts: "1" },
    };
  }
  function reopened(session: SessionSnapshot): SessionSnapshot {
    return {
      ...session,
      revision: String(BigInt(session.revision) + 1n),
      sessionEpoch: String(BigInt(session.sessionEpoch) + 1n),
      state: "open",
      reconnect: undefined,
    };
  }

  it("publishes a quiet port's first small RX during another port's burst", async () => {
    const other = "other-session";
    const h = await setupReader({}, other);
    const first = h.workspace.watchSession(h.session.sessionId, () => {});
    const second = h.workspace.watchSession(other, () => {});
    const changed = vi.fn();
    const unsubscribe = h.workspace.subscribe(changed);
    try {
      await waitFor(() => {
        const { streams } = h.workspace.getSnapshot().state;
        expect(
          streams.get(h.session.sessionId)?.sourceSubscriptionId,
        ).toBeDefined();
        expect(streams.get(other)?.sourceSubscriptionId).toBeDefined();
      });
      const a = h.deliveries.findIndex(
        ({ query }) => query.target.sessionId === h.session.sessionId,
      );
      const b = h.deliveries.findIndex(
        ({ query }) => query.target.sessionId === other,
      );
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      changed.mockClear();
      h.batch(a, "0", "1");
      h.batch(a, "1", "2");
      expect(changed.mock.calls).toEqual([[true]]);
      h.batch(b, "0", "1");
      expect(changed.mock.calls).toEqual([[true], [true]]);
      const { streams } = h.workspace.getSnapshot().state;
      expect(streams.get(h.session.sessionId)?.items).toHaveLength(2);
      expect(streams.get(other)?.items).toHaveLength(1);
      vi.advanceTimersByTime(32);
      expect(changed).toHaveBeenCalledTimes(2);
      h.batch(b, "1", "2");
      h.batch(a, "2", "3");
      expect(changed).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(32);
      expect(changed).toHaveBeenCalledTimes(3);
    } finally {
      unsubscribe();
      first();
      second();
      h.workspace.dispose();
      vi.useRealTimers();
    }
  });

  it("drops fixed timeline watches before opening a replacement epoch", async () => {
    const h = await setupReader();
    const { sessionId: id, sessionEpoch: epoch } = h.session;
    const read = () => h.workspace.getSnapshot().state.streams.get(id);
    const stop = h.workspace.watchSession(id, () => {}, epoch);
    try {
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      h.updateSession(reopened(h.session));
      expect(read()).toBeUndefined();
      const stale = h.workspace.watchSession(id, () => {}, epoch);
      expect(h.native.rawRequest).toHaveBeenCalledTimes(1);
      stale();
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("publishes the first small RX immediately on a new session epoch", async () => {
    const h = await setupReader();
    const id = h.session.sessionId;
    const stop = h.workspace.watchSession(id, () => {});
    const changed = vi.fn();
    const unsubscribe = h.workspace.subscribe(changed);
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      const read = () => h.workspace.getSnapshot().state.streams.get(id);
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      h.batch(0, "0", "1");
      h.updateSession(reopened(h.session));
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
      changed.mockClear();
      h.batch(1, "0", "1");
      expect(changed.mock.calls).toEqual([[true]]);
      expect(read()?.items).toHaveLength(1);
    } finally {
      clock.mockRestore();
      unsubscribe();
      stop();
      h.workspace.dispose();
    }
  });
  it("re-resolves the session after EPOCH_MISMATCH and keeps only the preceding display without replaying writes or cursors", async () => {
    const h = await setupReader();
    const id = h.session.sessionId;
    const read = () => h.workspace.getSnapshot().state.streams.get(id);
    const stop = h.workspace.watchSession(id, () => {});
    try {
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      // Both records are still waiting for the UI's coalesced snapshot.
      h.batch(0, "0", "2", 2);
      const attempt = recovering(h.session);
      const next = reopened(attempt);
      h.updateSession(attempt);
      h.replaceSessionTarget(next);
      expect(read()?.previousEpoch).toBeUndefined();
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
      expect(read()?.items).toEqual([]);
      expect(h.native.unsubscribe).toHaveBeenCalledExactlyOnceWith(
        "state-0",
        "3",
      );
      expect(h.native.rawUnsubscribe).toHaveBeenCalledExactlyOnceWith(
        "raw-0",
        "3",
      );
      const control = vi
        .mocked(h.native.request)
        .mock.calls.flatMap(([request]) =>
          request.method === "action.query" &&
          request.params.actionId.startsWith("state.")
            ? [request.params]
            : [],
        );
      expect(control.map((query) => query.actionId)).toEqual([
        "state.scopes",
        "state.snapshot",
        "state.scopes",
        "state.snapshot",
      ]);
      const target = { sessionId: id, sessionEpoch: next.sessionEpoch };
      expect(control.at(-1)?.target).toMatchObject(target);
      expect(
        vi.mocked(h.native.subscribe).mock.calls.at(-1)?.[0],
      ).toMatchObject({
        actionId: "state.subscribe",
        target,
        params: { after: { scopeId: "opaque-state", position: next.revision } },
      });
      expect(h.native.rawRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            actionId: "stream.cursor",
            target: expect.objectContaining(target),
          }),
        }),
        "3",
      );
      expect(h.deliveries[1]?.query).toMatchObject({
        actionId: "stream.subscribe",
        target,
        params: { after: { position: "0" } },
      });
      const previous = read()?.previousEpoch;
      expect(previous).toMatchObject({
        sessionEpoch: h.session.sessionEpoch,
        items: [
          { event: { sessionEpoch: h.session.sessionEpoch, eventSeq: "1" } },
          { event: { sessionEpoch: h.session.sessionEpoch, eventSeq: "2" } },
        ],
        trimmed: false,
      });
      expect(previous).not.toHaveProperty("sourceItems");
      expect(previous).not.toHaveProperty("sourceSubscriptionId");
      h.batch(0, "2", "3");
      h.batch(1, "0", "1");
      const first = [
        { event: { sessionEpoch: next.sessionEpoch, eventSeq: "1" } },
      ];
      expect(read()).toMatchObject({
        items: first,
        sourceItems: first,
        error: null,
      });
      expect(read()?.previousEpoch).toBe(previous);

      setReceiveHistoryLimits({ ...DEFAULT_RECEIVE_HISTORY, maxRecords: 1 });
      expect(read()?.previousEpoch).toMatchObject({
        trimmed: true,
        items: [{ event: { eventSeq: "2" } }],
      });
      expect(previous?.items).toHaveLength(2);

      const retry = recovering(next);
      h.updateSession(retry);
      expect(read()?.previousEpoch).toBeUndefined();
      h.replaceSessionTarget(reopened(retry));
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-2"));
      expect(read()?.previousEpoch).toMatchObject({
        sessionEpoch: next.sessionEpoch,
        items: first,
      });
      expect(read()?.previousEpoch).not.toHaveProperty("previousEpoch");
      expect(h.connectDevice).not.toHaveBeenCalled();
      expect(
        vi
          .mocked(h.native.request)
          .mock.calls.every(([request]) => request.method === "action.query"),
      ).toBe(true);
      stop();
      expect(read()).toBeUndefined();
    } finally {
      setReceiveHistoryLimits(DEFAULT_RECEIVE_HISTORY);
      h.workspace.dispose();
    }
  });

  it.each(["rebind", "stopped", "device-changed", "epoch-skipped"])(
    "does not transfer display history after %s",
    async (kind) => {
      const h = await setupReader();
      const id = h.session.sessionId;
      const read = () => h.workspace.getSnapshot().state.streams.get(id);
      const stop = h.workspace.watchSession(id, () => {});
      try {
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
        h.batch(0, "0", "1");
        const attempt = recovering(h.session);
        if (kind === "rebind" || kind === "stopped")
          attempt.reconnect = {
            state: kind === "rebind" ? "requires_rebind" : "stopped",
            attempts: "0",
          };
        const next = reopened(attempt);
        if (kind === "device-changed") next.deviceId = "another-device";
        if (kind === "epoch-skipped")
          next.sessionEpoch = String(BigInt(next.sessionEpoch) + 1n);
        h.updateSession(attempt);
        expect(read()?.items).toHaveLength(1);
        expect(h.deliveries).toHaveLength(1);
        h.updateSession(next);
        await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
        expect(read()?.previousEpoch).toBeUndefined();
        expect(read()?.items).toEqual([]);
        h.updateSession({
          ...attempt,
          revision: String(BigInt(next.revision) + 1n),
        });
        expect(read()?.sourceSubscriptionId).toBe("raw-1");
      } finally {
        stop();
        h.workspace.dispose();
      }
    },
  );

  it("discards the previous display on loss of source access and clears stream snapshots at disposal", async () => {
    const h = await setupReader();
    const id = h.session.sessionId;
    const read = () => h.workspace.getSnapshot().state.streams.get(id);
    h.workspace.watchSession(id, () => {});
    try {
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      h.batch(0, "0", "1");
      const attempt = recovering(h.session);
      h.updateSession({
        ...attempt,
        reconnect: { state: "waiting", attempts: "0" },
      });
      h.replaceSessionTarget(reopened(attempt));
      await waitFor(() => expect(read()?.previousEpoch).toBeDefined());
      const current = h.deliveries[1]!;
      current.lifecycle({
        requestId: current.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: current.id,
          error: {
            code: "PERMISSION_DENIED",
            message: "Revoked",
            retryable: false,
          },
        },
      });
      expect(read()?.previousEpoch).toBeUndefined();
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-2"));
      expect(read()?.previousEpoch).toBeUndefined();
    } finally {
      h.workspace.dispose();
    }
    expect(read()).toBeUndefined();
  });

  it("never exposes the previous display when Raw authorization fails on the new target", async () => {
    const h = await setupReader();
    const id = h.session.sessionId;
    const read = () => h.workspace.getSnapshot().state.streams.get(id);
    const exposed = vi.fn();
    const stop = h.workspace.watchSession(id, () => {
      if (read()?.previousEpoch) exposed();
    });
    try {
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-0"));
      h.batch(0, "0", "1");
      const attempt = recovering(h.session);
      h.updateSession(attempt);
      vi.mocked(h.native.rawSubscribe).mockRejectedValue(
        new HostRequestError({
          code: "PERMISSION_DENIED",
          message: "No Raw access",
          retryable: false,
        }),
      );
      h.replaceSessionTarget(reopened(attempt));
      await waitFor(() =>
        expect(read()?.error).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expect(exposed).not.toHaveBeenCalled();
      expect(read()?.items).toEqual([]);
      expect(read()?.sourceSubscriptionId).toBeUndefined();
      expect(read()?.previousEpoch).toBeUndefined();
    } finally {
      stop();
      h.workspace.dispose();
    }
  });
});

describe("Host raw reader owner", () => {
  it("reserves advertised reader memory separately from the delivery credit window", async () => {
    const h = await setupReader({
      maxReaderQueueBytes: "4194304",
      maxBatchBytes: "262144",
    });
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      expect(h.deliveries[0]!.query.params).toMatchObject({
        queueBytes: "4194304",
        initialCreditBytes: "1048576",
      });
      h.batch(0, "0", "1");
      await waitFor(() =>
        expect(h.native.rawRequest).toHaveBeenCalledWith(
          expect.objectContaining({
            params: expect.objectContaining({
              actionId: "stream.credit",
              params: expect.objectContaining({ grantedBytesTotal: "1048576" }),
            }),
          }),
          "3",
        ),
      );
    } finally {
      stop();
      await h.workspace.dispose();
    }
  });
  it.each(["stream.cursor", "stream.credit"])(
    "identifies invalid %s replies without recording received payloads",
    async (actionId) => {
      vi.mocked(reportClientError).mockClear();
      const h = await setupReader();
      const fallback = vi.mocked(h.native.rawRequest).getMockImplementation()!;
      vi.mocked(h.native.rawRequest).mockImplementation(
        (request, generation) =>
          request.method === "action.query" &&
          request.params.actionId === actionId
            ? Promise.resolve(
                parseReply({ ok: true, result: { closed: true } }),
              )
            : fallback(request, generation),
      );
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      try {
        if (actionId === "stream.credit") {
          await waitFor(() => expect(h.deliveries).toHaveLength(1));
          h.batch(0, "0", "1");
        }
        await waitFor(() => expect(reportClientError).toHaveBeenCalledOnce());
        expect(reportClientError).toHaveBeenCalledWith(
          { message: "CONTRACT_INVALID" },
          expect.stringContaining(`"actionId":"${actionId}"`),
        );
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error?.message,
        ).toBe(`Invalid Host RPC reply (${actionId})`);
        expect(
          vi
            .mocked(h.native.request)
            .mock.calls.filter(
              ([request]) =>
                request.method === "action.query" &&
                request.params.actionId === "session.get",
            ),
        ).toHaveLength(0);
      } finally {
        stop();
        h.workspace.dispose();
      }
    },
  );
  it.each([
    ["stream.cursor", "EPOCH_MISMATCH"],
    ["stream.cursor", "BACKEND_DISCONNECTED"],
    ["stream.cursor", "HOST_BUSY"],
    ["stream.credit", "EPOCH_MISMATCH"],
    ["stream.subscribe", "EPOCH_MISMATCH"],
  ])(
    "confirms normal close after remote %s returns %s before the terminal projection",
    async (action, code) => {
      vi.mocked(reportClientError).mockClear();
      const h = await setupReader();
      const controlSignals: AbortSignal[] = [];
      const requestControl = h.connection.transport.request;
      vi.spyOn(h.connection.transport, "request").mockImplementation(
        (request, signal) => {
          if (
            request.method === "action.query" &&
            request.params.actionId === "session.get" &&
            signal
          )
            controlSignals.push(signal);
          return requestControl(request, signal);
        },
      );
      const originalControl = vi
        .mocked(h.native.request)
        .getMockImplementation()!;
      let finish: (value: ReturnType<typeof parseReply>) => void = () => {};
      const confirmation = vi.fn(
        () =>
          new Promise<ReturnType<typeof parseReply>>((resolve) => {
            finish = resolve;
          }),
      );
      vi.mocked(h.native.request).mockImplementation((request, generation) =>
        request.method === "action.query" &&
        request.params.actionId === "session.get"
          ? confirmation()
          : originalControl(request, generation),
      );
      const originalRaw = vi
        .mocked(h.native.rawRequest)
        .getMockImplementation()!;
      vi.mocked(h.native.rawRequest).mockImplementation(
        async (request, generation) =>
          request.method === "action.query" &&
          request.params.actionId === action
            ? parseReply({
                ok: false,
                error: {
                  code,
                  message: "remote source closed",
                  retryable: false,
                },
              })
            : originalRaw(request, generation),
      );
      if (action === "stream.subscribe")
        vi.mocked(h.native.rawSubscribe).mockRejectedValue(
          new HostRequestError({
            code,
            message: "remote source closed",
            retryable: false,
          }),
        );
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      if (action === "stream.credit") {
        await waitFor(() => expect(h.deliveries).toHaveLength(1));
        h.batch(0, "0", "1");
      }
      await waitFor(() => expect(confirmation).toHaveBeenCalledOnce());
      const old = h.deliveries[0];
      if (old)
        old.lifecycle({
          requestId: old.query.requestId,
          channel: "raw",
          body: {
            type: "subscriptionEnded",
            subscriptionId: old.id,
            error: {
              code: "EPOCH_MISMATCH",
              message: "later terminal",
              retryable: false,
            },
          },
        });
      finish(
        parseReply({
          ok: true,
          result: { kind: "session", value: { ...h.session, state: "closed" } },
        }),
      );
      await waitFor(() => {
        expect(controlSignals[0]?.aborted).toBe(true);
        if (old)
          expect(h.native.rawUnsubscribe).toHaveBeenCalledWith(old.id, "3");
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error,
        ).toBeNull();
        expect(reportClientError).not.toHaveBeenCalled();
      });
      h.updateSession({ ...h.session, state: "closed", revision: "2" });
      expect(confirmation).toHaveBeenCalledOnce();
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
      ).toHaveLength(action === "stream.credit" ? 1 : 0);
      stop();
      h.workspace.dispose();
    },
  );

  it.each(["closed", "new-epoch"])(
    "never publishes an old subscription alongside a %s projection",
    async (kind) => {
      const h = await setupReader();
      const id = h.session.sessionId;
      const stop = h.workspace.watchSession(id, () => {});
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "2", 2);
      const seen: { subscription?: string; count: number }[] = [];
      const unsubscribe = h.workspace.subscribe(() => {
        const state = h.workspace.getSnapshot().state;
        if (state.sessions.find((s) => s.sessionId === id)?.revision !== "2")
          return;
        const view = state.streams.get(id);
        seen.push({
          subscription: view?.sourceSubscriptionId,
          count: view?.items.length ?? 0,
        });
      });
      try {
        h.updateSession({
          ...h.session,
          revision: "2",
          state: kind === "closed" ? "closed" : "open",
          sessionEpoch:
            kind === "closed"
              ? h.session.sessionEpoch
              : String(BigInt(h.session.sessionEpoch) + 1n),
        });
        expect(seen.length).toBeGreaterThan(0);
        for (const frame of seen)
          expect(frame).toEqual({
            subscription: undefined,
            count: kind === "closed" ? 2 : 0,
          });
      } finally {
        unsubscribe();
        stop();
        h.workspace.dispose();
      }
    },
  );

  it("quietly retires a closed session without clearing received bytes or reopening Raw", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    h.batch(0, "0", "1");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
        ?.sourceSubscriptionId,
    ).toBe(h.deliveries[0]!.id);
    h.updateSession({ ...h.session, state: "closed", revision: "2" });
    expect(h.native.rawUnsubscribe).toHaveBeenCalledWith("raw-0", "3");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
        ?.sourceSubscriptionId,
    ).toBeUndefined();
    const old = h.deliveries[0]!;
    old.lifecycle({
      requestId: old.query.requestId,
      channel: "raw",
      body: {
        type: "subscriptionEnded",
        subscriptionId: old.id,
        error: {
          code: "EPOCH_MISMATCH",
          message: "closed source",
          retryable: false,
        },
      },
    });
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
    ).toMatchObject({ error: null, items: [expect.any(Object)] });
    const secondStop = h.workspace.watchSession(h.session.sessionId, () => {});
    await expect(
      h.workspace.trustedConnect(h.session.deviceId),
    ).rejects.toMatchObject({ code: "SESSION_NOT_OPEN" });
    expect(h.workspace.getSnapshot().state.sessions).toContainEqual(
      expect.objectContaining({
        sessionId: h.session.sessionId,
        state: "closed",
        revision: "2",
      }),
    );
    expect(h.deliveries).toHaveLength(1);
    expect(reportClientError).not.toHaveBeenCalled();
    stop();
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toHaveLength(1);
    secondStop();
    expect(
      h.workspace.getSnapshot().state.streams.has(h.session.sessionId),
    ).toBe(false);
    h.workspace.dispose();
  });

  it("confirms an early Raw terminal against the original session once and retains bytes when closed", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    const fallback = vi.mocked(h.native.request).getMockImplementation()!;
    const confirm = vi.fn(async () =>
      parseReply({
        ok: true,
        result: { kind: "session", value: { ...h.session, state: "closed" } },
      }),
    );
    vi.mocked(h.native.request).mockImplementation((request, generation) =>
      request.method === "action.query" &&
      request.params.actionId === "session.get"
        ? confirm()
        : fallback(request, generation),
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    h.batch(0, "0", "1");
    const old = h.deliveries[0]!;
    const terminal: WireFrame = {
      requestId: old.query.requestId,
      channel: "raw",
      body: {
        type: "subscriptionEnded",
        subscriptionId: old.id,
        error: {
          code: "EPOCH_MISMATCH",
          message: "closed source",
          retryable: false,
        },
      },
    };
    old.lifecycle(terminal);
    old.lifecycle(terminal);
    await waitFor(() =>
      expect(h.native.rawUnsubscribe).toHaveBeenCalledWith("raw-0", "3"),
    );
    expect(confirm).toHaveBeenCalledOnce();
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
    ).toMatchObject({ error: null, items: [expect.any(Object)] });
    expect(
      h.workspace
        .getSnapshot()
        .state.sessions.find((value) => value.sessionId === h.session.sessionId)
        ?.state,
    ).toBe("closed");
    expect(reportClientError).not.toHaveBeenCalled();
    stop();
    h.workspace.dispose();
  });

  it("never starts Raw for a session already closed before its first watcher", async () => {
    const h = await setupReader();
    h.updateSession({ ...h.session, state: "closed", revision: "2" });
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await Promise.resolve();
    expect(h.native.rawRequest).not.toHaveBeenCalled();
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
    ).toMatchObject({ error: null, items: [] });
    stop();
    h.workspace.dispose();
  });

  it.each([
    "open",
    "disconnected",
    "wrong-session",
    "wrong-epoch",
    "older-revision",
    "query-failed",
  ])(
    "preserves the original terminal error when closed cannot be confirmed: %s",
    async (result) => {
      vi.mocked(reportClientError).mockClear();
      const h = await setupReader();
      const fallback = vi.mocked(h.native.request).getMockImplementation()!;
      const confirm = vi.fn(async () => {
        if (result === "query-failed") throw new Error("Control unavailable");
        return parseReply({
          ok: true,
          result: {
            kind: "session",
            value: {
              ...h.session,
              state:
                result === "open" || result === "disconnected"
                  ? result
                  : "closed",
              sessionId:
                result === "wrong-session"
                  ? "another-session"
                  : h.session.sessionId,
              sessionEpoch:
                result === "wrong-epoch" ? "42" : h.session.sessionEpoch,
            },
          },
        });
      });
      vi.mocked(h.native.request).mockImplementation((request, generation) =>
        request.method === "action.query" &&
        request.params.actionId === "session.get"
          ? confirm()
          : fallback(request, generation),
      );
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      if (result === "older-revision")
        h.updateSession({ ...h.session, revision: "2" });
      const old = h.deliveries[0]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: {
            code: "EPOCH_MISMATCH",
            message: "original terminal",
            retryable: false,
          },
        },
      });
      await waitFor(() => expect(reportClientError).toHaveBeenCalledOnce());
      expect(confirm).toHaveBeenCalledOnce();
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
      ).toMatchObject({
        error: { code: "EPOCH_MISMATCH", message: "original terminal" },
        items: [expect.any(Object)],
      });
      stop();
      h.workspace.dispose();
    },
  );

  it.each(["closed-projection", "new-epoch", "unwatch"])(
    "isolates a late terminal confirmation after %s",
    async (change) => {
      vi.mocked(reportClientError).mockClear();
      const h = await setupReader();
      const fallback = vi.mocked(h.native.request).getMockImplementation()!;
      let resolve: (value: ReturnType<typeof parseReply>) => void = () => {};
      const confirm = vi.fn(
        () =>
          new Promise<ReturnType<typeof parseReply>>((done) => {
            resolve = done;
          }),
      );
      vi.mocked(h.native.request).mockImplementation((request, generation) =>
        request.method === "action.query" &&
        request.params.actionId === "session.get"
          ? confirm()
          : fallback(request, generation),
      );
      const stop = h.workspace.watchSession(h.session.sessionId, () => {});
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      const old = h.deliveries[0]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: {
            code: "EPOCH_MISMATCH",
            message: "original terminal",
            retryable: false,
          },
        },
      });
      expect(confirm).toHaveBeenCalledOnce();
      if (change === "unwatch") stop();
      else
        h.updateSession({
          ...h.session,
          revision: "2",
          state: change === "closed-projection" ? "closed" : "open",
          sessionEpoch:
            change === "new-epoch"
              ? String(BigInt(h.session.sessionEpoch) + 1n)
              : h.session.sessionEpoch,
        });
      resolve(
        parseReply({
          ok: true,
          result: {
            kind: "session",
            value: { ...h.session, state: "disconnected" },
          },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
      expect(reportClientError).not.toHaveBeenCalled();
      if (change === "closed-projection")
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
        ).toMatchObject({ error: null, items: [expect.any(Object)] });
      if (change === "new-epoch") {
        await waitFor(() => expect(h.deliveries).toHaveLength(2));
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
        ).toMatchObject({ error: null, items: [] });
      }
      if (change === "unwatch")
        expect(
          h.workspace.getSnapshot().state.streams.has(h.session.sessionId),
        ).toBe(false);
      stop();
      h.workspace.dispose();
    },
  );

  it("reports local Raw batch epoch corruption without querying closed state", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    const delivery = h.deliveries[0]!;
    const consume = delivery.batch;
    delivery.batch = (batch) =>
      consume({
        ...batch,
        items: batch.items.map((item) =>
          item.kind === "source"
            ? { ...item, event: { ...item.event, sessionEpoch: "42" } }
            : item,
        ),
      });
    h.batch(0, "0", "1");
    expect(reportClientError).toHaveBeenCalledOnce();
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
    ).toMatchObject({ code: "EPOCH_MISMATCH" });
    expect(
      vi
        .mocked(h.native.request)
        .mock.calls.some(
          ([request]) =>
            request.method === "action.query" &&
            request.params.actionId === "session.get",
        ),
    ).toBe(false);
    stop();
    h.workspace.dispose();
  });

  it("rechecks write access across read-only transitions without reviving a late allow or restarting Raw", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      const target = h.deliveries[0]!.query.target;
      const observed: (boolean | null)[] = [];
      let finish!: () => void;
      let checks = 0;
      vi.spyOn(h.connection.client, "query").mockImplementation(
        async (query) => {
          if (query.actionId !== "action.check")
            throw new Error(query.actionId);
          const check = ++checks;
          if (check === 2)
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
          return {
            kind: "action_check",
            value: { actionId: "session.tx", target, allowed: check < 3 },
          };
        },
      );
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      h.workspace.watchActions(
        [
          {
            actionId: "session.tx",
            target,
            params: { bytesBase64: "QQ==", writeWaitMs: "10" },
          },
        ],
        (values) => observed.push(values[0]?.result?.allowed ?? null),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(observed).toEqual([null, true]);
      h.updateSession({ ...h.session, revision: "2", readOnly: true });
      expect(observed.at(-1)).toBeNull();
      await vi.advanceTimersByTimeAsync(0);
      expect(checks).toBe(2);
      h.updateSession({ ...h.session, revision: "3", readOnly: false });
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(observed.slice(2)).not.toContain(true);
      expect(observed.at(-1)).toBe(false);
      expect(h.deliveries).toHaveLength(1);
      expect(h.native.rawUnsubscribe).not.toHaveBeenCalled();
    } finally {
      stop();
      h.workspace.dispose();
      vi.useRealTimers();
    }
  });

  it("does not retire a live raw reader when unrelated controls or same-epoch metadata change", async () => {
    const h = await setupReader();
    const fallback = vi.mocked(h.native.request).getMockImplementation()!;
    vi.mocked(h.native.request).mockImplementation(
      async (request, generation) => {
        if (
          request.method === "action.query" &&
          request.params.actionId === "action.check"
        ) {
          const actionId = request.params.params.actionId;
          if (typeof actionId !== "string")
            throw new Error("fixture action required");
          return {
            ok: true,
            result: {
              kind: "action_check",
              value: { actionId, target: request.params.target, allowed: true },
            },
          };
        }
        return fallback(request, generation);
      },
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      const target = {
        hostId: "host",
        kind: "session",
        id: h.session.sessionId,
        sessionId: h.session.sessionId,
        sessionEpoch: h.session.sessionEpoch,
      };
      for (let index = 0; index < 20; index++) {
        const stopAction = h.workspace.watchActions(
          [{ actionId: "session.close", target, params: {} }],
          () => {},
        );
        h.updateSession({
          ...h.session,
          revision: String(BigInt(h.session.revision) + BigInt(index) + 1n),
        });
        await Promise.resolve();
        stopAction();
      }
      expect(h.deliveries).toHaveLength(1);
      expect(h.native.rawUnsubscribe).not.toHaveBeenCalled();
      h.batch(0, "1", "2");
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
      ).toMatchObject({
        error: null,
        items: [expect.any(Object), expect.any(Object)],
      });
      expect(h.connectDevice).not.toHaveBeenCalled();
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("keeps a real ended raw source stopped through same-epoch metadata and successful Native reauthorization", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      const old = h.deliveries[0]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: {
            code: "SOURCE_ENDED",
            message:
              "source actually ended token=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
            retryable: false,
          },
        },
      });
      h.updateSession({
        ...h.session,
        revision: String(BigInt(h.session.revision) + 1n),
      });
      h.batch(0, "1", "2");
      expect(h.deliveries).toHaveLength(1);
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
      ).toMatchObject({
        error: { code: "SOURCE_ENDED" },
        items: [expect.any(Object)],
      });
      expect(h.connectDevice).not.toHaveBeenCalled();
      expect(reportClientError).toHaveBeenCalledOnce();
      expect(vi.mocked(reportClientError).mock.calls[0]?.[0]).toEqual({
        message: "SOURCE_ENDED",
      });
      expect(
        JSON.parse(vi.mocked(reportClientError).mock.calls[0]?.[1] ?? "null"),
      ).toEqual({
        scope: "Host raw reader",
        generation: "3",
        instanceEpoch: "7",
        sessionEpoch: h.session.sessionEpoch,
      });
      await h.workspace.trustedConnect(h.session.deviceId);
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toMatchObject({ code: "SOURCE_ENDED" });
      expect(h.deliveries).toHaveLength(1);
      expect(h.connectDevice).toHaveBeenCalledOnce();
      const nextEpoch = String(BigInt(h.session.sessionEpoch) + 1n);
      h.updateSession({
        ...h.session,
        sessionEpoch: nextEpoch,
        revision: String(BigInt(h.session.revision) + 2n),
      });
      await waitFor(() => expect(h.deliveries).toHaveLength(2));
      expect(h.deliveries[1]?.query.target.sessionEpoch).toBe(nextEpoch);
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toBeNull();
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("waits for pending native authorization before starting an initial Raw query", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    let complete: (value: SessionSnapshot) => void = () => {
      throw new Error("Connect did not begin");
    };
    h.connectDevice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const opening = h.workspace.trustedConnect(
      h.session.deviceId,
      undefined,
      h.session.configuration,
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      expect(h.native.rawRequest).not.toHaveBeenCalled();
      complete(h.session);
      await opening;
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toBeNull();
      expect(reportClientError).not.toHaveBeenCalled();
      expect(h.connectDevice).toHaveBeenCalledOnce();
    } finally {
      complete(h.session);
      await opening.catch(() => {});
      stop();
      h.workspace.dispose();
    }
  });

  it("defers an early initial denial until the actual pending native authorization settles", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    let deny: (value: ReturnType<typeof parseReply>) => void = () => {
      throw new Error("Raw read did not begin");
    };
    vi.mocked(h.native.rawRequest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deny = resolve;
        }),
    );
    const changed = vi.fn();
    const stop = h.workspace.watchSession(h.session.sessionId, changed);
    let complete: (value: SessionSnapshot) => void = () => {
      throw new Error("Connect did not begin");
    };
    h.connectDevice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const opening = h.workspace.trustedConnect(
      h.session.deviceId,
      undefined,
      h.session.configuration,
    );
    try {
      deny(
        parseReply({
          ok: false,
          error: {
            code: "PERMISSION_DENIED",
            message: "Grant is still being established",
            retryable: false,
          },
        }),
      );
      await waitFor(() => expect(changed).toHaveBeenCalled());
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toBeNull();
      expect(reportClientError).not.toHaveBeenCalled();
      expect(h.native.rawRequest).toHaveBeenCalledOnce();
      complete(h.session);
      await opening;
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
    } finally {
      complete(h.session);
      await opening.catch(() => {});
      stop();
      h.workspace.dispose();
    }
  });

  it("does not start Raw work after disposal while native authorization is pending", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    let complete: (value: SessionSnapshot) => void = () => {
      throw new Error("Connect did not begin");
    };
    h.connectDevice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const opening = h.workspace.trustedConnect(
      h.session.deviceId,
      undefined,
      h.session.configuration,
    );
    const stopped = opening.catch((error: unknown) => error);
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    stop();
    h.workspace.dispose();
    complete(h.session);
    expect(await stopped).toMatchObject({ name: "AbortError" });
    expect(h.native.rawRequest).not.toHaveBeenCalled();
    expect(reportClientError).not.toHaveBeenCalled();
  });

  it("still reports a real denial after the pending native authorization failed", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    let reject: (reason: unknown) => void = () => {
      throw new Error("Connect did not begin");
    };
    h.connectDevice.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        }),
    );
    vi.mocked(h.native.rawRequest).mockResolvedValueOnce(
      parseReply({
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: "No actual grant",
          retryable: false,
        },
      }),
    );
    const opening = h.workspace.trustedConnect(
      h.session.deviceId,
      undefined,
      h.session.configuration,
    );
    const observed = opening.catch((error: unknown) => error);
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      expect(h.native.rawRequest).not.toHaveBeenCalled();
      const error = new HostRequestError({
        code: "PERMISSION_DENIED",
        message: "Native authorization failed",
        retryable: false,
      });
      reject(error);
      expect(await observed).toBe(error);
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error,
        ).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expect(reportClientError).toHaveBeenCalledOnce();
      expect(h.deliveries).toHaveLength(0);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("does not defer a denied reader for another device's pending native authorization", async () => {
    vi.mocked(reportClientError).mockClear();
    const h = await setupReader();
    let complete: (value: SessionSnapshot) => void = () => {
      throw new Error("Connect did not begin");
    };
    h.connectDevice.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const opening = h.workspace.trustedConnect(
      "other-device",
      undefined,
      h.session.configuration,
    );
    const observed = opening.catch((error: unknown) => error);
    vi.mocked(h.native.rawRequest).mockResolvedValueOnce(
      parseReply({
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: "No grant for this reader",
          retryable: false,
        },
      }),
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error,
        ).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expect(reportClientError).toHaveBeenCalledOnce();
      expect(h.deliveries).toHaveLength(0);
    } finally {
      stop();
      h.workspace.dispose();
      complete({ ...h.session, deviceId: "other-device" });
      await observed;
    }
  });

  it("restarts an initially denied reader only after explicit native authorization succeeds", async () => {
    const h = await setupReader();
    vi.mocked(h.native.rawRequest).mockResolvedValueOnce(
      parseReply({
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: "No read grant",
          retryable: false,
        },
      }),
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error,
        ).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      h.updateSession({ ...h.session, revision: "2" });
      expect(h.deliveries).toHaveLength(0);
      expect(h.connectDevice).not.toHaveBeenCalled();
      await h.workspace.trustedConnect(
        h.session.deviceId,
        undefined,
        h.session.configuration,
      );
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      expect(h.connectDevice).toHaveBeenCalledWith("3", h.session.deviceId, {
        configuration: h.session.configuration,
      });
      h.batch(0, "0", "1");
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
      ).toMatchObject({ error: null, items: [expect.any(Object)] });
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("recovers an old initial read denial arriving after explicit native authorization completed", async () => {
    const h = await setupReader();
    let deny!: () => void;
    vi.mocked(h.native.rawRequest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deny = () =>
            resolve(
              parseReply({
                ok: false,
                error: {
                  code: "PERMISSION_DENIED",
                  message: "old grant snapshot",
                  retryable: false,
                },
              }),
            );
        }),
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await expect(
        h.workspace.trustedConnect(h.session.deviceId),
      ).resolves.toEqual(h.session);
      expect(h.connectDevice).toHaveBeenCalledOnce();
      expect(h.deliveries).toHaveLength(0);
      deny();
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
      ).toMatchObject({ error: null, items: [expect.any(Object)] });
      expect(h.connectDevice).toHaveBeenCalledOnce();
    } finally {
      deny();
      stop();
      h.workspace.dispose();
    }
  });

  it("does not accumulate successful authorization marks or keep retrying a real revoked read", async () => {
    const h = await setupReader();
    let deny!: () => void;
    const denied = parseReply({
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: "revoked",
        retryable: false,
      },
    });
    vi.mocked(h.native.rawRequest)
      .mockResolvedValue(denied)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            deny = () => resolve(denied);
          }),
      );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await h.workspace.trustedConnect(h.session.deviceId);
      await h.workspace.trustedConnect(h.session.deviceId);
      deny();
      await waitFor(() =>
        expect(
          h.workspace.getSnapshot().state.streams.get(h.session.sessionId)
            ?.error,
        ).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expect(h.native.rawRequest).toHaveBeenCalledTimes(2);
      expect(h.deliveries).toHaveLength(0);
      expect(h.connectDevice).toHaveBeenCalledTimes(2);
    } finally {
      deny();
      stop();
      h.workspace.dispose();
    }
  });

  it("ignores the old initial denial if a newly authorized session changed epoch", async () => {
    const h = await setupReader();
    let deny!: () => void;
    vi.mocked(h.native.rawRequest).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          deny = () =>
            resolve(
              parseReply({
                ok: false,
                error: {
                  code: "PERMISSION_DENIED",
                  message: "old epoch",
                  retryable: false,
                },
              }),
            );
        }),
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await h.workspace.trustedConnect(h.session.deviceId);
      const epoch = String(BigInt(h.session.sessionEpoch) + 1n);
      h.updateSession({
        ...h.session,
        sessionEpoch: epoch,
        revision: String(BigInt(h.session.revision) + 1n),
      });
      deny();
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      expect(h.deliveries[0]?.query.target.sessionEpoch).toBe(epoch);
      expect(h.native.rawRequest).toHaveBeenCalledTimes(2);
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toBeNull();
      expect(h.connectDevice).toHaveBeenCalledOnce();
    } finally {
      deny();
      stop();
      h.workspace.dispose();
    }
  });

  it("hides denied bytes until the same-epoch subscription resumes from its original cursor", async () => {
    const h = await setupReader();
    const read = () =>
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
    const expectHidden = () => {
      expect(read()).toMatchObject({
        error: { code: "PERMISSION_DENIED" },
        items: [],
        trimmed: false,
      });
      expect(read()?.sourceSubscriptionId).toBeUndefined();
      expect(read()?.sourceItems).toBeUndefined();
      expect(read()?.historyUsage).toBeUndefined();
      expect(read()?.removed).toBeUndefined();
    };
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      await waitFor(() => expect(h.native.rawRequest).toHaveBeenCalledTimes(3));
      expect(read()?.sourceSubscriptionId).toBe(h.deliveries[0]?.id);
      const originalView = read();
      expect(originalView?.sourceItems).toHaveLength(1);
      expect(originalView?.historyUsage?.sourceEvents).toBe(1);
      const original = vi.mocked(h.native.rawRequest).getMockImplementation()!;
      vi.mocked(h.native.rawRequest).mockResolvedValue(
        parseReply({
          ok: false,
          error: {
            code: "PERMISSION_DENIED",
            message: "Revoked",
            retryable: false,
          },
        }),
      );
      const old = h.deliveries[0]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: {
            code: "PERMISSION_DENIED",
            message: "Revoked",
            retryable: false,
          },
        },
      });
      expect(read()?.sourceSubscriptionId).toBeUndefined();
      await waitFor(() =>
        expect(read()?.error).toMatchObject({ code: "PERMISSION_DENIED" }),
      );
      expectHidden();
      vi.mocked(h.native.rawRequest).mockImplementation(original);
      const subscribe = vi
        .mocked(h.native.rawSubscribe)
        .getMockImplementation()!;
      vi.mocked(h.native.rawSubscribe).mockImplementationOnce(
        async (...args) => {
          const id = await subscribe(...args);
          await ready;
          return id;
        },
      );
      await h.workspace.trustedConnect(
        h.session.deviceId,
        undefined,
        h.session.configuration,
      );
      await waitFor(() => expect(h.deliveries).toHaveLength(2));
      expect(h.deliveries[1]?.query.params.after).toMatchObject({
        position: "1",
      });
      expectHidden();
      release();
      await waitFor(() => expect(read()?.sourceSubscriptionId).toBe("raw-1"));
      expect(read()?.items).toEqual(originalView?.items);
      expect(read()?.sourceItems).toEqual(originalView?.sourceItems);
      expect(read()?.historyUsage).toEqual(originalView?.historyUsage);
      h.batch(0, "1", "2");
      expect(read()?.items).toHaveLength(1);
      h.batch(1, "1", "2");
      expect(read()).toMatchObject({
        error: null,
        items: [expect.any(Object), expect.any(Object)],
      });
    } finally {
      release();
      stop();
      h.workspace.dispose();
    }
  });
  it("publishes the first Raw batch after idle and coalesces the rest without delaying errors", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    const changed = vi.fn();
    const unsubscribe = h.workspace.subscribe(changed);
    const historyProjection = vi.spyOn(ReceiveHistoryBuffer.prototype, "items");
    const readyAt = performance.now();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      await vi.advanceTimersByTimeAsync(Math.ceil(readyAt) + 100);
      h.batch(0, "0", "2", 2);
      expect(changed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(32);
      expect(changed.mock.calls).toEqual([[true]]);
      changed.mockClear();
      await vi.advanceTimersByTimeAsync(100);
      historyProjection.mockClear();
      for (let index = 2; index < 102; index++)
        h.batch(0, String(index), String(index + 1));
      expect(historyProjection).not.toHaveBeenCalled();
      const burstSnapshot = h.workspace.getSnapshot();
      expect(
        burstSnapshot.state.streams.get(h.session.sessionId)?.items,
      ).toHaveLength(102);
      expect(h.workspace.getSnapshot()).toBe(burstSnapshot);
      expect(historyProjection).toHaveBeenCalledOnce();
      expect(changed.mock.calls).toEqual([[true]]);
      await vi.advanceTimersByTimeAsync(31);
      expect(changed).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(changed.mock.calls).toEqual([[true], [true]]);
      await vi.advanceTimersByTimeAsync(8);
      h.batch(0, "102", "103");
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
      ).toHaveLength(103);
      expect(changed).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(31);
      expect(changed).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(changed.mock.calls).toEqual([[true], [true], [true]]);
      h.batch(0, "103", "104");
      h.deliveries[0]!.lifecycle({
        requestId: h.deliveries[0]!.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: h.deliveries[0]!.id,
          error: {
            code: "SOURCE_ENDED",
            message: "Fixture ended",
            retryable: false,
          },
        },
      });
      expect(changed.mock.calls).toEqual([[true], [true], [true], [false]]);
      const ended = h.workspace
        .getSnapshot()
        .state.streams.get(h.session.sessionId);
      expect(ended?.error).toMatchObject({ code: "SOURCE_ENDED" });
      expect(ended?.items).toHaveLength(104);
      expect(
        burstSnapshot.state.streams.get(h.session.sessionId)?.items,
      ).toHaveLength(102);
      h.workspace.dispose();
      await vi.runAllTimersAsync();
      expect(changed).toHaveBeenCalledTimes(4);
    } finally {
      unsubscribe();
      stop();
      h.workspace.dispose();
      vi.useRealTimers();
      historyProjection.mockRestore();
    }
  });

  it("combines ACK and credit without a redundant round trip while the reader has batch headroom", async () => {
    const h = await setupReader();
    h.connection.attachment.limits.maxBatchBytes = "262144";
    const fallback = vi.mocked(h.native.rawRequest).getMockImplementation()!;
    const credits: { position: string; grant: string }[] = [];
    vi.mocked(h.native.rawRequest).mockImplementation(
      async (request, generation) => {
        if (
          request.method !== "action.query" ||
          request.params.actionId !== "stream.credit"
        )
          return fallback(request, generation);
        const { ackCursor, grantedBytesTotal } = request.params.params;
        if (
          typeof ackCursor !== "object" ||
          !ackCursor ||
          Array.isArray(ackCursor) ||
          typeof ackCursor.position !== "string" ||
          typeof grantedBytesTotal !== "string"
        )
          throw new Error("credit fixture");
        credits.push({
          position: ackCursor.position,
          grant: grantedBytesTotal,
        });
        const bytes = (BigInt(ackCursor.position) * 640n).toString();
        return parseReply({
          ok: true,
          result: {
            kind: "stream_credit",
            value: {
              ackCursor,
              grantedBytesTotal,
              sentBytesTotal: bytes,
              acknowledgedBytesTotal: bytes,
            },
          },
        });
      },
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      await waitFor(() => expect(credits.length).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(credits).toEqual([{ position: "1", grant: "1000000" }]);
      h.batch(0, "1", "2");
      await waitFor(() =>
        expect(credits.some((value) => value.position === "2")).toBe(true),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(credits).toEqual([
        { position: "1", grant: "1000000" },
        { position: "2", grant: "1000640" },
      ]);
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("tops up a starved credit window once and waits for later data ACKs", async () => {
    const h = await setupReader();
    h.connection.attachment.limits.maxBatchBytes = "262144";
    const fallback = vi.mocked(h.native.rawRequest).getMockImplementation()!;
    const grants: string[] = [];
    vi.mocked(h.native.rawRequest).mockImplementation(
      async (request, generation) => {
        if (
          request.method !== "action.query" ||
          request.params.actionId !== "stream.credit"
        )
          return fallback(request, generation);
        const { ackCursor, grantedBytesTotal } = request.params.params;
        if (typeof grantedBytesTotal !== "string")
          throw new Error("credit fixture");
        grants.push(grantedBytesTotal);
        return parseReply({
          ok: true,
          result: {
            kind: "stream_credit",
            value: {
              ackCursor,
              grantedBytesTotal,
              sentBytesTotal: "1000000",
              acknowledgedBytesTotal: "640",
            },
          },
        });
      },
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1");
      await waitFor(() => expect(grants).toEqual(["1000000", "1000640"]));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(grants).toHaveLength(2);
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toBeNull();
    } finally {
      stop();
      h.workspace.dispose();
    }
  });

  it("resizes an active display cache without restarting its Raw subscription", async () => {
    setReceiveHistoryLimits({ maxRecords: 5000, maxBytes: 4 * 1024 * 1024 });
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    try {
      await waitFor(() => expect(h.deliveries).toHaveLength(1));
      h.batch(0, "0", "1500", 1500);
      const stream = () =>
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId);
      expect(stream()?.items).toHaveLength(1500);
      expect(stream()?.trimmed).toBe(false);
      setReceiveHistoryLimits({ maxRecords: 1000, maxBytes: 1024 * 1024 });
      expect(stream()?.items).toHaveLength(1000);
      expect(stream()?.trimmed).toBe(true);
      setReceiveHistoryLimits({ maxRecords: 5000, maxBytes: 4 * 1024 * 1024 });
      h.batch(0, "1500", "1600", 100);
      expect(stream()?.items).toHaveLength(1100);
      expect(stream()?.error).toBeNull();
      expect(h.deliveries).toHaveLength(1);
    } finally {
      stop();
      h.workspace.dispose();
      setReceiveHistoryLimits(DEFAULT_RECEIVE_HISTORY);
    }
  });

  it("retains a bounded display tail and replenishes Host credit using Host byte accounting", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => {
      const error = h.workspace
        .getSnapshot()
        .state.streams.get(h.session.sessionId)?.error;
      if (error) throw error;
      expect(h.deliveries).toHaveLength(1);
    });
    h.batch(0, "0", "1100", 1100);
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toHaveLength(1024);
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.trimmed,
    ).toBe(true);
    await waitFor(() =>
      expect(h.native.rawRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            actionId: "stream.credit",
            params: expect.objectContaining({ grantedBytesTotal: "1000640" }),
          }),
        }),
        "3",
      ),
    );
    expect(h.native.ack).toHaveBeenCalledWith("3", "raw-0", "data", "1");
    stop();
    h.workspace.dispose();
  });
  it("switches epoch once for shared views and discards deliveries from the old reader", async () => {
    const h = await setupReader();
    const first = h.workspace.watchSession(h.session.sessionId, () => {});
    const second = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => {
      const error = h.workspace
        .getSnapshot()
        .state.streams.get(h.session.sessionId)?.error;
      if (error) throw error;
      expect(h.deliveries).toHaveLength(1);
    });
    h.batch(0, "0", "1");
    h.updateSession({
      ...h.session,
      sessionEpoch: (BigInt(h.session.sessionEpoch) + 1n).toString(),
      revision: (BigInt(h.session.revision) + 1n).toString(),
    });
    await waitFor(() => expect(h.deliveries).toHaveLength(2));
    expect(h.native.rawUnsubscribe).toHaveBeenCalledWith("raw-0", "3");
    h.batch(0, "1", "2");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toHaveLength(0);
    h.batch(1, "0", "1");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toHaveLength(1);
    first();
    expect(h.native.rawUnsubscribe).not.toHaveBeenCalledWith("raw-1", "3");
    second();
    expect(h.native.rawUnsubscribe).toHaveBeenCalledWith("raw-1", "3");
    h.workspace.dispose();
  });
  it("rechecks repeated authorization changes from the last raw cursor without reviving old queues", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    h.batch(0, "0", "1");
    for (let index = 0; index < 5; index++) {
      const old = h.deliveries[index]!;
      old.lifecycle({
        requestId: old.query.requestId,
        channel: "raw",
        body: {
          type: "subscriptionEnded",
          subscriptionId: old.id,
          error: {
            code: "PERMISSION_DENIED",
            message: "Authorization changed",
            retryable: false,
          },
        },
      });
      await waitFor(() => expect(h.deliveries).toHaveLength(index + 2));
      expect(h.deliveries[index + 1]!.query.params.after).toMatchObject({
        position: "1",
      });
      h.batch(index, "1", "2");
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
      ).toHaveLength(1);
    }
    h.batch(5, "1", "2");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId),
    ).toMatchObject({ error: null, items: expect.any(Array) });
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toHaveLength(2);
    stop();
    h.workspace.dispose();
  });

  it("stops raw delivery when a new permission check is denied", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    vi.mocked(h.native.rawRequest).mockResolvedValue(
      parseReply({
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: "Revoked",
          retryable: false,
        },
      }),
    );
    const old = h.deliveries[0]!;
    old.lifecycle({
      requestId: old.query.requestId,
      channel: "raw",
      body: {
        type: "subscriptionEnded",
        subscriptionId: old.id,
        error: {
          code: "PERMISSION_DENIED",
          message: "Authorization changed",
          retryable: false,
        },
      },
    });
    await waitFor(() => expect(h.native.rawRequest).toHaveBeenCalledTimes(4));
    await waitFor(() =>
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toMatchObject({ code: "PERMISSION_DENIED" }),
    );
    h.batch(0, "0", "1");
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toEqual([]);
    expect(h.deliveries).toHaveLength(1);
    stop();
    h.workspace.dispose();
  });

  it("rechecks an interrupted recovery cursor query before opening a new raw reader", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => expect(h.deliveries).toHaveLength(1));
    vi.mocked(h.native.rawRequest).mockResolvedValueOnce(
      parseReply({
        ok: false,
        error: {
          code: "PERMISSION_DENIED",
          message: "Authorization changed",
          retryable: false,
        },
      }),
    );
    const old = h.deliveries[0]!;
    old.lifecycle({
      requestId: old.query.requestId,
      channel: "raw",
      body: {
        type: "subscriptionEnded",
        subscriptionId: old.id,
        error: {
          code: "PERMISSION_DENIED",
          message: "Authorization changed",
          retryable: false,
        },
      },
    });
    await waitFor(() => expect(h.deliveries).toHaveLength(2));
    expect(h.native.rawRequest).toHaveBeenCalledTimes(3);
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
    ).toBeNull();
    stop();
    h.workspace.dispose();
  });

  it("bounds authorization changes arriving during raw channel setup and releases every reader", async () => {
    const h = await setupReader();
    vi.mocked(h.native.rawSubscribe).mockImplementation(
      async (query, batch, lifecycle) => {
        const id = `raw-${h.deliveries.length}`;
        h.deliveries.push({ query, batch, lifecycle, id });
        if (h.deliveries.length === 1) h.batch(0, "0", "1");
        lifecycle({
          requestId: query.requestId,
          channel: "raw",
          body: {
            type: "subscriptionEnded",
            subscriptionId: id,
            error: {
              code: "PERMISSION_DENIED",
              message: "Authorization changed",
              retryable: false,
            },
          },
        });
        return id;
      },
    );
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() =>
      expect(
        h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
      ).toMatchObject({ code: "PERMISSION_DENIED" }),
    );
    expect(h.deliveries).toHaveLength(4);
    expect(h.deliveries.at(-1)?.query.params.after).toMatchObject({
      position: "1",
    });
    const denied = h.workspace
      .getSnapshot()
      .state.streams.get(h.session.sessionId);
    expect(denied?.items).toEqual([]);
    expect(denied?.sourceItems).toBeUndefined();
    await waitFor(() =>
      expect(h.native.rawUnsubscribe).toHaveBeenCalledTimes(4),
    );
    stop();
    h.workspace.dispose();
  });

  it("shows the Host lifecycle error without inventing an empty raw batch", async () => {
    const h = await setupReader();
    const stop = h.workspace.watchSession(h.session.sessionId, () => {});
    await waitFor(() => {
      const error = h.workspace
        .getSnapshot()
        .state.streams.get(h.session.sessionId)?.error;
      if (error) throw error;
      expect(h.deliveries).toHaveLength(1);
    });
    const delivery = h.deliveries[0];
    if (!delivery) throw new Error("reader");
    delivery.lifecycle({
      requestId: delivery.query.requestId,
      channel: "raw",
      body: {
        type: "subscriptionEnded",
        subscriptionId: delivery.id,
        error: {
          code: "CURSOR_EXPIRED",
          message: "slow reader",
          retryable: false,
        },
      },
    });
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.error,
    ).toMatchObject({ code: "CURSOR_EXPIRED" });
    expect(
      h.workspace.getSnapshot().state.streams.get(h.session.sessionId)?.items,
    ).toEqual([]);
    expect(h.native.ack).toHaveBeenCalledWith("3", "raw-0", "lifecycle", "1");
    stop();
    h.workspace.dispose();
  });
});
