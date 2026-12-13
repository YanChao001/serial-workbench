import { expect, it, vi } from "vitest";
import type { DerivedReadResult, Target } from "@serial-workbench/contracts";
import { bindHostConnection } from "@/lib/host-client";
import { operation } from "@/features/workbench/test-fixtures";
import { readBrowserViewDerived } from "./browser-view-derived";

const target = {
  hostId: "host",
  kind: "session",
  id: "port",
  sessionId: "port",
  sessionEpoch: "3",
} satisfies Target;
const operationId = "chart-sampling";
const packageId = "swb.builtin.chart";
const parserId = packageId + ".sample";

function page(after: number): DerivedReadResult {
  return {
    operationId,
    instanceEpoch: "1",
    nextPosition: String(after + 32),
    hasMore: after === 64,
    samples: Array.from({ length: 32 }, (_, index) => {
      const n = after + index + 1;
      return {
        position: String(n),
        value: n % 10,
        provenance: {
          parserId,
          parserVersion: "0.1.3",
          configurationDigest: "0".repeat(64),
          unit: "V",
          quality: ["complete", "transformed"],
          sources: [
            {
              hostId: target.hostId,
              sessionId: target.sessionId,
              sessionEpoch: target.sessionEpoch,
              direction: "rx",
              eventStart: String(n),
              eventEnd: String(n + 1),
              byteStart: String(2 * n - 2),
              byteEnd: String(2 * n),
            },
          ],
        },
      };
    }),
  };
}

it("resumes an expired derived feed from its oldest sample without skipping the frame acknowledgement", async () => {
  const reads: string[] = [];
  const connection = bindHostConnection(
    {
      getAttachment: () => ({
        hostId: target.hostId,
        instanceEpoch: "1",
        protocolVersion: "1.0",
        catalogVersion: "1",
        actorId: "actor",
        clientId: "client",
        requestContext: "signed-context",
        requestContextAcceptUntil: "2026-12-01T00:00:00Z",
        limits: {
          maxRequestBytes: "1048576",
          maxReaderQueueBytes: "1048576",
          maxBatchBytes: "262144",
          maxPageItems: "100",
          maxLeaseTtlMs: "1000",
          resultRetentionMs: "1000",
        },
      }),
      resolveScope: () => target,
      setScopes: vi.fn(),
      openChannel: vi.fn(),
      openRawChannel: vi.fn(),
      dispose: vi.fn(),
      async request() {
        return {
          ok: true,
          result: {
            operation: {
              ...operation(operationId, target.id),
              requestId: crypto.randomUUID(),
              target,
              actionId: parserId,
              state: "running",
            },
          },
        };
      },
      async rawRequest(request) {
        if (request.method !== "action.query")
          throw new Error("Expected a query");
        const { actionId, params } = request.params;
        expect(actionId).toBe("stream.derivedRead");
        expect(params).toMatchObject({
          operationId,
          maxSamples: "32",
          maxBytes: "65536",
        });
        const { after } = params;
        if (typeof after !== "string")
          throw new Error("Missing derived cursor");
        reads.push(after);
        // 首批尚未确认时，Host 已发布至 128，留存窗口仅剩 65–128。
        if (after === "32")
          return {
            ok: false,
            error: {
              code: "CURSOR_EXPIRED",
              message: "Derived cursor is outside retention",
              retryable: false,
              details: { oldestPosition: "65" },
            },
          };
        return {
          ok: true,
          result: { kind: "stream_derived_read", value: page(Number(after)) },
        };
      },
    },
    () => "1",
    vi.fn(),
  );

  const owner = new AbortController();
  const { port1, port2 } = new MessageChannel();
  const delivered = vi.spyOn(port1, "postMessage");
  const fail = vi.fn();
  const ack = async (data: string) => {
    port1.onmessage?.(new MessageEvent("message", { data }));
    await vi.advanceTimersByTimeAsync(1);
  };
  const checkPage = (
    index: number,
    previousPosition: string,
    after: number,
  ) => {
    expect(delivered).toHaveBeenNthCalledWith(index, {
      previousPosition,
      after: String(after),
      reply: {
        ok: true,
        result: { kind: "stream_derived_read", value: page(after) },
      },
    });
  };
  vi.useFakeTimers();
  try {
    await readBrowserViewDerived(
      connection,
      {
        operationId,
        target,
        packageId,
        viewId: packageId + ".view",
        archiveSha256: "a".repeat(64),
      },
      port1,
      async () => {},
      fail,
      owner.signal,
    );
    checkPage(1, "0", 0);
    await ack("31");
    expect(reads).toEqual(["0"]);

    await ack("32");
    expect(reads).toEqual(["0", "32", "64"]);
    checkPage(2, "32", 64);
    await ack("32");
    expect(delivered).toHaveBeenCalledTimes(2);
    await ack("96");
    checkPage(3, "96", 96);
    owner.abort();
    await ack("128");
    await vi.advanceTimersByTimeAsync(10001);
    expect(reads).toEqual(["0", "32", "64", "96"]);
    expect(fail).not.toHaveBeenCalled();
  } finally {
    owner.abort();
    port1.close();
    port2.close();
    vi.useRealTimers();
  }
});
