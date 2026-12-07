/// <reference lib="webworker" />
import {
  createReplayChartScan,
  type ReplayChartColumns,
  type ReplayChartInput,
} from "./replay-range-chart-model";
import type { CaptureRecord } from "@serial-workbench/contracts";

export type ReplayChartWorkerRequest =
  | { kind: "start"; input: ReplayChartInput }
  | { kind: "page"; records: CaptureRecord[] }
  | { kind: "finish" };

export type ReplayChartWorkerReply =
  | { kind: "ready" }
  | { kind: "progress"; length: number; stopped: boolean }
  | { kind: "result"; columns: ReplayChartColumns }
  | { kind: "error" };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let scan: ReturnType<typeof createReplayChartScan> | undefined;
scope.onmessage = ({ data }: MessageEvent<ReplayChartWorkerRequest>) => {
  try {
    if (data.kind === "start") {
      scan = createReplayChartScan(data.input);
      scope.postMessage({ kind: "ready" } satisfies ReplayChartWorkerReply);
    } else if (!scan) {
      throw new Error("Replay chart worker is not initialized");
    } else if (data.kind === "page") {
      const progress = scan.push(data.records);
      scope.postMessage({
        kind: "progress",
        ...progress,
      } satisfies ReplayChartWorkerReply);
    } else {
      const columns = scan.result();
      scope.postMessage(
        { kind: "result", columns } satisfies ReplayChartWorkerReply,
        [
          columns.values.buffer,
          columns.firstRecords.buffer,
          columns.lastRecords.buffer,
          columns.breaks.buffer,
        ],
      );
      scan = undefined;
    }
  } catch {
    scan = undefined;
    scope.postMessage({ kind: "error" } satisfies ReplayChartWorkerReply);
  }
};
