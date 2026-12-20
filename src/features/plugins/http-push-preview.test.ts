import { expect, it, vi } from "vitest";
import { findRxBatch, previewPages } from "./http-push-preview";

const empty = {
  outcome: "empty",
  status: 0,
  attempts: 0,
  rxCount: 0,
  nextEventSeq: "17",
  hasMore: true,
};
const preview = {
  ...empty,
  outcome: "preview",
  rxCount: 1,
  batch: { endEventSeq: "19", sha256: "2".repeat(64), byteCount: 2 },
};

it("stops at the first RX page and binds the batch to its own cursor", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({
      ...preview,
      batch: {
        ...preview.batch,
        unexpectedPayload: "omit from receipts and retries",
      },
    });
  expect(await findRxBatch("1", read, new AbortController().signal)).toEqual({
    outcome: "preview",
    cursor: "17",
    preview: { batch: preview.batch, rxCount: 1, hasMore: true },
  });
  expect(read.mock.calls).toEqual([
    ["1", 1],
    ["17", 2],
  ]);
});

it("keeps only the Host authentication mode on the RX preview", async () => {
  const signal = new AbortController().signal;
  const read = async () => ({
    ...preview,
    authMode: "host_bearer",
    unexpectedCredential: "not part of the preview",
  });
  expect(await findRxBatch("17", read, signal)).toEqual({
    outcome: "preview",
    cursor: "17",
    preview: {
      batch: preview.batch,
      rxCount: 1,
      hasMore: true,
      authMode: "host_bearer",
    },
  });
  for (const authMode of ["", "basic", null, true, ["host_bearer"]]) {
    await expect(
      findRxBatch("17", async () => ({ ...preview, authMode }), signal),
    ).rejects.toThrow("Invalid preview authentication mode");
  }
});

it("ends empty scans at the exclusive bound and rejects overshooting reports", async () => {
  const signal = new AbortController().signal;
  const read = vi.fn(async () => empty);
  expect(await findRxBatch("1", read, signal, 17n)).toEqual({
    outcome: "empty",
    cursor: "17",
    hasMore: false,
  });
  expect(read).toHaveBeenCalledOnce();
  await expect(findRxBatch("1", read, signal, 16n)).rejects.toThrow(
    "Invalid empty page",
  );
  await expect(
    findRxBatch("17", async () => preview, signal, 18n),
  ).rejects.toThrow("Invalid RX page");
});

it("bounds a growing backlog and retains exact u64 cursors", async () => {
  const start = 9007199254740993n;
  const read = vi.fn(async (cursor: string) => ({
    ...empty,
    nextEventSeq: String(BigInt(cursor) + 16n),
  }));
  expect(
    await findRxBatch(String(start), read, new AbortController().signal),
  ).toEqual({ outcome: "empty", cursor: String(start + 128n), hasMore: true });
  expect(read).toHaveBeenCalledTimes(previewPages);
});

it("accepts a stationary cursor only at the tail", async () => {
  const read = vi.fn().mockResolvedValue({ ...empty, hasMore: false });
  expect(await findRxBatch("17", read, new AbortController().signal)).toEqual({
    outcome: "empty",
    cursor: "17",
    hasMore: false,
  });
  expect(read).toHaveBeenCalledOnce();
});

it.each([
  { nextEventSeq: "1" },
  { nextEventSeq: "18" },
  { nextEventSeq: "0" },
  { nextEventSeq: "01" },
  { rxCount: 1 },
  { attempts: 1 },
  { batch: preview.batch },
  { status: 200 },
])("does not skip a contradictory empty receipt %j", async (change) => {
  const read = vi.fn().mockResolvedValue({ ...empty, ...change });
  await expect(
    findRxBatch("1", read, new AbortController().signal),
  ).rejects.toThrow();
  expect(read).toHaveBeenCalledOnce();
});

it.each(["busy", "gap"])(
  "drops the tentative cursor on %s",
  async (outcome) => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({ ...empty, outcome });
    expect(await findRxBatch("1", read, new AbortController().signal)).toEqual({
      outcome,
    });
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it("discards a late RX result after stop and never requests a later page", async () => {
  const controller = new AbortController();
  const read = vi
    .fn()
    .mockResolvedValueOnce(empty)
    .mockImplementationOnce(async () => {
      controller.abort();
      return preview;
    });
  await expect(findRxBatch("1", read, controller.signal)).rejects.toMatchObject(
    { name: "AbortError" },
  );
  expect(read).toHaveBeenCalledTimes(2);
});

it("does not retry a revoked read or expose a partial result", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(empty)
    .mockRejectedValueOnce(new Error("revoked"));
  await expect(
    findRxBatch("1", read, new AbortController().signal),
  ).rejects.toThrow("revoked");
  expect(read).toHaveBeenCalledTimes(2);
});
