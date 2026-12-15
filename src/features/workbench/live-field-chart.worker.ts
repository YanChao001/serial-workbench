/// <reference lib="webworker" />
import type { RawEvent } from "@serial-workbench/contracts";
import {
  createLiveChart,
  type AlarmSnapshot,
  type LiveChartInput,
  type LiveChartPreview,
  type LiveChartPreviewWork,
  type LiveChartView,
} from "./live-field-chart-model";

export type LiveChartWorkerRequest =
  | { kind: "start"; input: LiveChartInput; measureWork?: boolean }
  | {
      kind: "page";
      events: RawEvent[];
      watermark?: bigint;
      view?: LiveChartView;
    }
  | { kind: "preview"; view: LiveChartView };

type LiveChartWork = LiveChartPreviewWork & {
  pageMs: number;
  previewMs: number;
};

export type LiveChartWorkerReply = (
  | { kind: "ready" }
  | {
      kind: "progress";
      total: number;
      stopped: boolean;
      alarm?: AlarmSnapshot;
      preview?: LiveChartPreview;
    }
  | { kind: "preview"; value: LiveChartPreview }
  | { kind: "error" }
) & { work?: LiveChartWork };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let chart: ReturnType<typeof createLiveChart> | undefined;
let measureWork = false;

function preparePreview(
  chart: ReturnType<typeof createLiveChart>,
  view: LiveChartView,
  work?: LiveChartWork,
) {
  if (!work) return chart.preview(view);
  const started = performance.now();
  const preview = chart.preview(view, work);
  work.previewMs = performance.now() - started;
  return preview;
}

scope.onmessage = ({ data }: MessageEvent<LiveChartWorkerRequest>) => {
  try {
    let reply: LiveChartWorkerReply;
    const work: LiveChartWork | undefined =
      measureWork && data.kind !== "start"
        ? { pageMs: 0, previewMs: 0, scanMs: 0, sampleMs: 0, pathMs: 0 }
        : undefined;
    if (data.kind === "start") {
      measureWork = data.measureWork === true;
      chart = createLiveChart(data.input);
      reply = { kind: "ready" };
    } else if (!chart) {
      throw new Error("Live chart worker is not initialized");
    } else if (data.kind === "page") {
      const started = work ? performance.now() : 0;
      reply = { kind: "progress", ...chart.push(data.events, data.watermark) };
      if (work) work.pageMs = performance.now() - started;
      if (data.view) reply.preview = preparePreview(chart, data.view, work);
    } else {
      reply = {
        kind: "preview",
        value: preparePreview(chart, data.view, work),
      };
    }
    if (work) reply.work = work;
    scope.postMessage(reply);
  } catch {
    chart = undefined;
    scope.postMessage({ kind: "error" } satisfies LiveChartWorkerReply);
  }
};
