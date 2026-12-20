import { expect, it, vi } from "vitest";
import {
  findRxBatch,
  inspectRxBacklog,
  previewPages,
} from "./http-push-preview";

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

it("counts RX pages, including zero-byte messages, within one fixed interval", async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({
      ...preview,
      nextEventSeq: "19",
      batch: { ...preview.batch, endEventSeq: "20", byteCount: 0 },
    });
  expect(
    await inspectRxBacklog("1", read, new AbortController().signal, 20n),
  ).toEqual({
    outcome: "backlog",
    cursor: "20",
    count: 2,
    bytes: 2,
    batches: 2,
  });
  expect(read.mock.calls).toEqual([
    ["1", 1],
    ["17", 2],
    ["19", 3],
  ]);
});

it("shares one page budget across all batches and retains 64-bit bounds", async () => {
  const first = 9007199254740993n;
  const read = vi.fn(async (cursor: string) => ({
    ...preview,
    nextEventSeq: cursor,
    batch: { ...preview.batch, endEventSeq: String(BigInt(cursor) + 1n) },
  }));
  expect(
    await inspectRxBacklog(
      String(first),
      read,
      new AbortController().signal,
      first + 100n,
    ),
  ).toEqual({
    outcome: "backlog",
    cursor: String(first + BigInt(previewPages)),
    bytes: 2 * previewPages,
    count: previewPages,
    batches: previewPages,
  });
  expect(read).toHaveBeenCalledTimes(previewPages);
});

it("stops at the available end without claiming future events", async () => {
  const read = vi.fn(async () => ({
    ...empty,
    nextEventSeq: "1",
    hasMore: false,
  }));
  expect(
    await inspectRxBacklog("1", read, new AbortController().signal, 8n),
  ).toEqual({
    outcome: "backlog",
    cursor: "1",
    bytes: 0,
    count: 0,
    batches: 0,
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it("drops accumulated counts after a gap, an overshoot, or cancellation", async () => {
  const controller = new AbortController();
  const scan = (last: () => Promise<unknown>) =>
    inspectRxBacklog(
      "17",
      vi.fn().mockResolvedValueOnce(preview).mockImplementationOnce(last),
      controller.signal,
      20n,
    );
  expect(await scan(async () => ({ ...empty, outcome: "gap" }))).toEqual({
    outcome: "gap",
  });
  await expect(
    scan(async () => ({ ...empty, nextEventSeq: "21" })),
  ).rejects.toThrow("Invalid empty page");
  await expect(
    scan(async () => {
      controller.abort();
      return { ...empty, nextEventSeq: "20" };
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
});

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
