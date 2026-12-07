import { DatabaseSync } from "node:sqlite";
import { validateNodeCaptureExportRecord } from "@serial-workbench/contracts";
import type {
  NodeCaptureExportRecord,
  NodeRegister,
  NodeTaskContext,
} from "@serial-workbench/plugin-sdk/node";
import { SqliteLogWriter } from "./database.ts";

const action = "swb.market.sqlite-log.export";
const batchBudget = 256 * 1024;

async function exportCapture(task: NodeTaskContext): Promise<true> {
  const opened = await task.files.captureExport({ kind: "open" });
  if (opened.kind !== "opened")
    throw new Error("Capture snapshot was not opened");
  const { signal } = task;
  signal.throwIfAborted();
  const database = new DatabaseSync(opened.stagingPath);
  try {
    // The file is task-private and disposable until Host publication. Rollback
    // pages can stay in memory, avoiding a sidecar left behind on interruption.
    database.exec("PRAGMA journal_mode = MEMORY");
    const writer = new SqliteLogWriter(database, opened.source);
    const fragments: Buffer[] = [];
    let recordBytes = 0;
    let batch: NodeCaptureExportRecord[] = [];
    let batchBytes = 0;
    let written = 0n;
    const flush = () => {
      if (batch.length === 0) return;
      writer.append(batch, signal);
      written += BigInt(batch.length);
      batch = [];
      batchBytes = 0;
      task.progress.report({
        completed: written.toString(),
        total: opened.source.recordCount,
        unit: "records",
      });
    };

    for (let sequence = 0n; ; sequence += 1n) {
      signal.throwIfAborted();
      const part = await task.files.captureExport({
        kind: "read",
        sequence: sequence.toString(),
      });
      if (part.kind === "end") {
        if (fragments.length !== 0)
          throw new Error("Incomplete capture record");
        break;
      }
      if (part.kind !== "chunk" || part.bytesBase64.length === 0) {
        throw new Error("Invalid capture record chunk");
      }
      const bytes = Buffer.from(part.bytesBase64, "base64");
      let start = 0;
      for (
        let end = bytes.indexOf(10);
        end !== -1;
        end = bytes.indexOf(10, start)
      ) {
        fragments.push(bytes.subarray(start, end));
        recordBytes += end - start;
        const row: unknown = JSON.parse(
          Buffer.concat(fragments, recordBytes).toString("utf8"),
        );
        if (!validateNodeCaptureExportRecord(row))
          throw new Error("Invalid capture record");
        if (batchBytes + recordBytes > batchBudget) flush();
        batch.push(row as NodeCaptureExportRecord);
        batchBytes += recordBytes;
        fragments.length = 0;
        recordBytes = 0;
        if (batchBytes >= batchBudget) flush();
        start = end + 1;
      }
      if (start < bytes.length) {
        fragments.push(bytes.subarray(start));
        recordBytes += bytes.length - start;
      }
      if (part.recordEnd !== (recordBytes === 0))
        throw new Error("Invalid capture chunk boundary");
    }

    flush();
    writer.finish(signal);
    return true;
  } finally {
    database.close();
  }
}

export const register: NodeRegister = (context) => {
  context.actions.register(action, (_call, task) => exportCapture(task));
  return () => {};
};
