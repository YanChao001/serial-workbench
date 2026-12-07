import {
  ContractValidationError,
  type CaptureRecord,
  type SessionSnapshot,
} from "@serial-workbench/contracts";
import {
  ARCHIVE_PAGE_RECORDS,
  checkedArchivePage,
  type ArchivePage,
  type ReplayReader,
  type ReplayRecordReader,
} from "./replay-archive-page";
import type {
  ReplayChartWorkerReply,
  ReplayChartWorkerRequest,
} from "./replay-range-chart.worker";
import type { ReplayChartInput } from "./replay-range-chart-model";

export type ReplayChartAccess = {
  archive: ArchivePage;
  session: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">;
  read: ReplayReader;
  readRecord: ReplayRecordReader;
};

function requestWorker(
  worker: Worker,
  message: ReplayChartWorkerRequest,
  signal: AbortSignal,
): Promise<ReplayChartWorkerReply> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function clear() {
      worker.removeEventListener("message", reply);
      worker.removeEventListener("error", failure);
      signal.removeEventListener("abort", abort);
    }
    function reply(event: MessageEvent<ReplayChartWorkerReply>) {
      clear();
      resolve(event.data);
    }
    function failure() {
      clear();
      reject(new Error("Replay chart worker failed"));
    }
    function abort() {
      clear();
      reject(signal.reason);
    }
    worker.addEventListener("message", reply);
    worker.addEventListener("error", failure);
    signal.addEventListener("abort", abort, { once: true });
    try {
      worker.postMessage(message);
    } catch (error) {
      clear();
      reject(error);
    }
  });
}

export async function loadReplayChart(
  { archive, session, read, readRecord }: ReplayChartAccess,
  input: ReplayChartInput,
  signal: AbortSignal,
  onProgress: (length: number) => void,
) {
  signal.throwIfAborted();
  const worker = new Worker(
    new URL("./replay-range-chart.worker.ts", import.meta.url),
    {
      type: "module",
    },
  );

  const terminate = () => worker.terminate();
  signal.addEventListener("abort", terminate, { once: true });

  async function readPage(record: string) {
    const range = { kind: "from", record } as const;
    const result = await read(
      {
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
        archive: range,
        maxRecords: String(ARCHIVE_PAGE_RECORDS),
        maxBytes: "65536",
      },
      signal,
    );
    signal.throwIfAborted();
    const page = checkedArchivePage(range, result, 0);
    if (
      (result.mode && result.mode !== "raw") ||
      result.readerGeneration !== archive.result.readerGeneration ||
      page.total !== archive.total
    )
      throw new ContractValidationError("Replay chart archive changed");
    return result;
  }

  try {
    const ready = await requestWorker(worker, { kind: "start", input }, signal);
    if (ready.kind !== "ready")
      throw new Error("Invalid replay chart definition");

    let cursor = String(archive.first);
    let lastProgress = performance.now();
    while (true) {
      const page = await readPage(cursor);
      if (!page.records.length) break;
      const records: CaptureRecord[] = [];
      for (const entry of page.records) {
        const record =
          entry.kind === "inline"
            ? entry.record
            : await readRecord(entry, signal);
        signal.throwIfAborted();
        if (
          entry.kind === "reference" &&
          record.recordOrdinal !== entry.recordOrdinal
        )
          throw new ContractValidationError("Replay chart record changed");
        records.push(record);
      }
      const result = await requestWorker(
        worker,
        { kind: "page", records },
        signal,
      );
      if (result.kind !== "progress")
        throw new Error("Replay chart decoding failed");
      const now = performance.now();
      if (now - lastProgress >= 100) {
        onProgress(result.length);
        lastProgress = now;
      }
      if (result.stopped || page.atEnd) break;
      cursor = page.nextRecord;
    }

    const result = await requestWorker(worker, { kind: "finish" }, signal);
    if (result.kind !== "result")
      throw new Error("Replay chart result is unavailable");
    await readPage(String(archive.total + 1n));
    signal.throwIfAborted();
    return result.columns;
  } finally {
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}
