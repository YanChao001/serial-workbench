import type { RawEvent } from "@serial-workbench/contracts";
import { streamSourceKey } from "@/lib/stream-source";
import { parseU64 } from "@/lib/u64";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import {
  compileIntegerSampler,
  ProtocolFieldError,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { chartReadingValue } from "./field-chart-model";
import { sampleFieldTrace } from "./field-chart-trace";
import { createFixedReceiveScan } from "./fixed-receive-frame-scan";

export const liveChartCapacity = 1_000_000;
export const liveChartChannelLimit = 4;
export const liveChartWindow = 4096;

export type LiveChartInput = {
  sourceKey: string;
  configurationRevision: string;
  clockId: string;
  anchor: string;
  width: number;
  fields: readonly string[];
  definition: string;
  format: FieldDefinitionFormat;
};

export type LiveChartView = {
  start?: number;
  cursor?: number;
  version: number;
};
type Trace = {
  id: string;
  path: string;
  minimum: number | undefined;
  maximum: number | undefined;
};

export type LiveChartPreviewWork = {
  scanMs: number;
  sampleMs: number;
  pathMs: number;
};

export type LiveChartPreview = {
  oldest: number;
  total: number;
  start: number;
  end: number;
  traces: readonly Trace[];
  sample?: {
    index: number;
    values: readonly number[];
    byteStart: string;
    byteEnd: string;
    eventStart: string;
    eventEnd: string;
  };
};

export function createLiveChart(input: LiveChartInput) {
  const { width, fields } = input;
  const anchor = parseU64(input.anchor);
  const { codec, definition } = compileProtocolFieldDocument(
    input.definition,
    input.format,
  );
  if (
    anchor === undefined ||
    width !== codec.byteLength ||
    !fields.length ||
    fields.length > liveChartChannelLimit ||
    new Set(fields).size !== fields.length
  )
    throw new Error("Invalid live chart source");

  const columns = fields.map(() => new Float64Array(liveChartCapacity));
  const values = new Float64Array(fields.length);
  const sample =
    compileIntegerSampler(definition, width, fields) ??
    ((bytes: Uint8Array, values: Float64Array) => {
      try {
        const readings = codec.decode(bytes);
        for (const [index, field] of fields.entries()) {
          values[index] = chartReadingValue(readings, field) ?? NaN;
        }
      } catch (error) {
        if (!(error instanceof ProtocolFieldError)) throw error;
        values.fill(NaN);
      }
    });
  const offsets = new BigUint64Array(liveChartCapacity);
  const firstEvents = new BigUint64Array(liveChartCapacity);
  const lastEvents = new BigUint64Array(liveChartCapacity);
  const breaks = new Uint8Array(liveChartCapacity);
  let total = 0;
  let stopped = false;

  const scanner = createFixedReceiveScan(
    { sourceKey: input.sourceKey, anchor, width },
    ({ bytes, byteStart, eventStart, eventEnd, breakBefore }) => {
      const slot = total % liveChartCapacity;
      offsets[slot] = byteStart;
      firstEvents[slot] = BigInt(eventStart);
      lastEvents[slot] = eventEnd;
      breaks[slot] = Number(breakBefore);
      sample(bytes, values);
      for (let index = 0; index < columns.length; index++) {
        columns[index]![slot] = values[index]!;
      }
      total++;
    },
  );

  function push(events: readonly RawEvent[]) {
    if (stopped) return { total, stopped };
    for (const event of events) {
      if (
        streamSourceKey(event) !== input.sourceKey ||
        event.configurationRevision !== input.configurationRevision ||
        event.time.clockId !== input.clockId
      ) {
        stopped = true;
        break;
      }
      scanner.push({ kind: "source", event });
      if (scanner.state().stop) {
        stopped = true;
        break;
      }
    }
    return { total, stopped };
  }

  function trace(
    channel: number,
    start: number,
    end: number,
    mark?: (phase: keyof LiveChartPreviewWork) => void,
  ): Trace {
    const column = columns[channel]!;
    const segments: { index: number; value: number }[][] = [];
    let current: (typeof segments)[number] | undefined;
    let minimum = Infinity;
    let maximum = -Infinity;
    for (let index = start; index < end; index++) {
      const slot = index % liveChartCapacity;
      const value = column[slot]!;
      if (!Number.isFinite(value)) {
        current = undefined;
        continue;
      }
      if (!current || breaks[slot]) {
        current = [];
        segments.push(current);
      }
      current.push({ index, value });
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    mark?.("scanMs");
    const id = fields[channel]!;
    if (!segments.length)
      return { id, path: "", minimum: undefined, maximum: undefined };

    const scale = Math.max(Math.abs(minimum), Math.abs(maximum)) || 1;
    const min = minimum / scale;
    const range = maximum / scale - min;
    const x = (index: number) =>
      16 + ((index - start) * 608) / Math.max(end - start - 1, 1);
    const y = (value: number) =>
      range ? 88 - ((value / scale - min) * 80) / range : 48;
    const sampled = sampleFieldTrace(segments, 640, scale);
    mark?.("sampleMs");
    const path = sampled
      .map((segment) => {
        const coordinate = ({ index, value }: (typeof segment)[number]) =>
          `${x(index).toFixed(2)} ${y(value).toFixed(2)}`;
        let previous = segment[0]!;
        let line = `M${coordinate(previous)}`;
        for (let index = 1; index < segment.length; index++) {
          const point = segment[index]!;
          const next = segment[index + 1];
          if (next) {
            const rise =
              (point.value - previous.value) * (next.index - point.index);
            const nextRise =
              (next.value - point.value) * (point.index - previous.index);
            if (Number.isFinite(rise) && rise === nextRise) continue;
          }
          line += `L${coordinate(point)}`;
          previous = point;
        }
        return segment.length === 1 ? `${line}h0.1` : line;
      })
      .join("");
    mark?.("pathMs");
    return { id, path, minimum, maximum };
  }

  let plotted: { start: number; end: number; traces: Trace[] } | undefined;
  function preview(
    view: LiveChartView,
    work?: LiveChartPreviewWork,
  ): LiveChartPreview {
    let phaseStarted = work ? performance.now() : 0;
    const mark =
      work &&
      ((phase: keyof LiveChartPreviewWork) => {
        const now = performance.now();
        work[phase] += now - phaseStarted;
        phaseStarted = now;
      });
    const oldest = Math.max(0, total - liveChartCapacity);
    const latest = Math.max(oldest, total - liveChartWindow);
    const start = Math.max(oldest, Math.min(latest, view.start ?? latest));
    const end = Math.min(total, start + liveChartWindow);
    if (plotted?.start !== start || plotted.end !== end)
      plotted = {
        start,
        end,
        traces: fields.map((_, channel) => trace(channel, start, end, mark)),
      };
    const common = { oldest, total, start, end, traces: plotted.traces };
    if (start === end) return common;
    const index = Math.max(start, Math.min(end - 1, view.cursor ?? end - 1));
    const slot = index % liveChartCapacity;
    return {
      ...common,
      sample: {
        index,
        values: columns.map((column) => column[slot]!),
        byteStart: String(offsets[slot]),
        byteEnd: String(offsets[slot]! + BigInt(width)),
        eventStart: String(firstEvents[slot]),
        eventEnd: String(lastEvents[slot]),
      },
    };
  }

  return { push, preview };
}
