/// <reference lib="webworker" />
import type { RawEvent } from "@serial-workbench/contracts";
import {
  createLiveChart,
  type LiveChartInput,
  type LiveChartPreview,
  type LiveChartView,
} from "./live-field-chart-model";

export type LiveChartWorkerRequest =
  | { kind: "start"; input: LiveChartInput }
  | { kind: "page"; events: RawEvent[]; view?: LiveChartView }
  | { kind: "preview"; view: LiveChartView };

export type LiveChartWorkerReply =
  | { kind: "ready" }
  | {
      kind: "progress";
      total: number;
      stopped: boolean;
      preview?: LiveChartPreview;
    }
  | { kind: "preview"; value: LiveChartPreview }
  | { kind: "error" };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let chart: ReturnType<typeof createLiveChart> | undefined;

scope.onmessage = ({ data }: MessageEvent<LiveChartWorkerRequest>) => {
  try {
    let reply: LiveChartWorkerReply;
    if (data.kind === "start") {
      chart = createLiveChart(data.input);
      reply = { kind: "ready" };
    } else if (!chart) {
      throw new Error("Live chart worker is not initialized");
    } else if (data.kind === "page") {
      reply = { kind: "progress", ...chart.push(data.events) };
      if (data.view) reply.preview = chart.preview(data.view);
    } else {
      reply = { kind: "preview", value: chart.preview(data.view) };
    }
    scope.postMessage(reply);
  } catch {
    chart = undefined;
    scope.postMessage({ kind: "error" } satisfies LiveChartWorkerReply);
  }
};
