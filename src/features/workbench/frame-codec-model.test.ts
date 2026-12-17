import { createHash, webcrypto } from "node:crypto";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { Operation, Target } from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";
import { frameCodecAction } from "./framing-action";
import { operation } from "./test-fixtures";
import { codecOutput, convertFrame } from "./frame-codec-model";

const hostTarget: Target = { kind: "host", hostId: "host", id: "host" };
const id = "swb.market.lua-codec";
const digest = "1".repeat(64);
const query = vi.hoisted(() => vi.fn());
vi.mock("../plugins/node-management", () => ({ queryNode: query }));
const connection = { hostTarget } as HostConnection;
const runtime = (generation = "1", archiveSha256 = digest) => ({
  kind: "node_package_runtime",
  value: { id, phase: "active", generation, archiveSha256 },
});

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  query.mockReset().mockResolvedValue(runtime());
});
afterEach(() => vi.unstubAllGlobals());

function setup(receiptDigest = digest) {
  const fileRef = {
    kind: "plugin_result",
    id: "operation",
    hostId: "host",
    revision: "1",
  };
  const body = Buffer.from(
    JSON.stringify({ status: "ok", bytesBase64: "AP8=" }),
  );
  const accepted: Operation = {
    ...operation(),
    actionId: frameCodecAction,
    target: hostTarget,
    state: "queued",
  };
  const finished: Operation = {
    ...accepted,
    state: "succeeded",
    dependencies: [{ id, version: "0.1.0", digest: receiptDigest }],
    result: { kind: "reference", value: { resultRef: fileRef } },
  };
  const host = {
    invoke: vi.fn(async () => accepted),
    waitForOperation: vi.fn(async () => finished),
    readFile: vi.fn(async () => ({
      fileRef,
      offset: "0",
      nextOffset: String(body.length),
      totalBytes: String(body.length),
      bytesBase64: body.toString("base64"),
      fingerprint: createHash("sha256").update(body).digest("hex"),
      atEnd: true,
    })),
  };
  const readSource = vi.fn<() => Uint8Array | undefined>(() =>
    Uint8Array.of(0xaa, 0, 255),
  );
  const run = () =>
    convertFrame(
      { host, connection, readSource },
      "decode",
      new AbortController().signal,
    );
  return { run, readSource, host };
}
it("delivers only bytes from this operation and active package", async () => {
  const { host, run } = setup();
  expect(await run()).toEqual(Uint8Array.of(0, 255));
  expect(host.invoke).toHaveBeenCalledWith(
    {
      actionId: frameCodecAction,
      executionMode: "independent",
      target: hostTarget,
      params: { direction: "decode", bytesBase64: "qgD/" },
    },
    expect.any(AbortSignal),
  );
});
it("rejects another package digest before reading a file", async () => {
  const { host, run } = setup("2".repeat(64));
  await expect(run()).rejects.toThrow();
  expect(host.readFile).not.toHaveBeenCalled();
});
it.each([runtime("2"), runtime("1", "2".repeat(64))])(
  "drops replies after plugin replacement",
  async (next) => {
    query.mockResolvedValueOnce(runtime()).mockResolvedValueOnce(next);
    await expect(setup().run()).resolves.toBe("unavailable");
  },
);
it("does not invoke an inactive codec or convert an expired source", async () => {
  const { host, run, readSource } = setup();
  query.mockResolvedValueOnce({
    kind: "node_package_runtime",
    value: { id, phase: "inactive" },
  });
  await expect(run()).resolves.toBe("unavailable");
  readSource.mockReturnValueOnce(undefined);
  await expect(run()).resolves.toBe("expired");
  expect(host.invoke).not.toHaveBeenCalled();
  readSource
    .mockReturnValueOnce(Uint8Array.of(1))
    .mockReturnValueOnce(undefined);
  await expect(run()).resolves.toBe("expired");
});
it("accepts empty output but rejects ambiguous or oversized data", () => {
  expect(codecOutput({ status: "ok", bytesBase64: "" })).toHaveLength(0);
  for (const bytesBase64 of [
    "/x==",
    Buffer.alloc(16385).toString("base64"),
    null,
  ])
    expect(() => codecOutput({ status: "ok", bytesBase64 })).toThrow();
  expect(codecOutput({ status: "timeout" })).toBe("timeout");
});
