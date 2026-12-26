import type { RawEvent } from "@serial-workbench/contracts";
import { streamSourceKey } from "@/lib/stream-source";
import { parseU64 } from "@/lib/u64";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { createLiveMonitor, type LiveThreshold } from "./live-field-threshold";
import { compileChartSampler } from "./field-chart-model";
import { fieldAxis } from "./field-chart-scale";
import { collectColumnTrace, sampleFieldTrace } from "./field-chart-trace";
import { createFixedReceiveScan } from "./fixed-receive-frame-scan";

export const liveChartCapacity = 1_000_000;
export const liveChartChannelLimit = 4;
export const liveChartWindow = 4096;

export type AlarmEvent = {
  source: Pick<
    RawEvent,
    | "hostId"
    | "instanceEpoch"
    | "sessionId"
    | "sessionEpoch"
    | "configurationRevision"
    | "eventSeq"
    | "time"
  >;
  active: boolean;
  value: number;
  index: number;
  eventStart: string;
  eventEnd: string;
  byteStart: string;
  byteEnd: string;
};
export type AlarmSnapshot = {
  active: boolean;
  total: number;
  events: readonly AlarmEvent[];
};

export type LiveChartInput = {
  alarm?: LiveThreshold;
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
  markers?: string;
  validCount: number;
  selectedCount: number;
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
  missingFrameSlots: bigint;
  // One path shared by all channels. firstAfter is a one-based frame number.
  gaps?: { firstAfter: number; path: string };
  checksumFailures: number;
  decodeFailures: number;
  sample?: {
    index: number;
    values: readonly number[];
    byteStart: string;
    byteEnd: string;
    eventStart: string;
    eventEnd: string;
  };
};

export function liveChartX(index: number, start: number, end: number) {
  return 16 + ((index - start) * 608) / Math.max(end - start - 1, 1);
}

export function createLiveChart(input: LiveChartInput) {
  const { width, fields } = input;
  const anchor = parseU64(input.anchor);
  const document = compileProtocolFieldDocument(input.definition, input.format);
  if (
    anchor === undefined ||
    width !== document.codec.byteLength ||
    !fields.length ||
    fields.length > liveChartChannelLimit ||
    new Set(fields).size !== fields.length
  )
    throw new Error("Invalid live chart source");

  const monitor = input.alarm && createLiveMonitor(input.alarm);
  const channelIndex = input.alarm ? fields.indexOf(input.alarm.field) : -1;
  if (monitor && channelIndex < 0) throw new Error("Unknown alarm field");
  let head: bigint | undefined;
  let transitions = 0;
  const recent: AlarmEvent[] = [];
  const columns = fields.map(() => new Float64Array(liveChartCapacity));
  const values = new Float64Array(fields.length);
  const sample = compileChartSampler(document, fields);
  const offsets = new BigUint64Array(liveChartCapacity);
  const firstEvents = new BigUint64Array(liveChartCapacity);
  const lastEvents = new BigUint64Array(liveChartCapacity);
  const breaks = new Uint8Array(liveChartCapacity);
  // 0 连续，1 段首。整帧失败时所有列均断开，复用同一字节记录原因。
  const checksumBreak = 2,
    decodeBreak = 3;
  let lastRejected = -1;
  let total = 0;
  let stopped = false;

  const scanner = createFixedReceiveScan(
    { sourceKey: input.sourceKey, anchor, width },
    ({ bytes, byteStart, eventStart, eventEnd, breakBefore }, lastEvent) => {
      const slot = total % liveChartCapacity;
      offsets[slot] = byteStart;
      firstEvents[slot] = BigInt(eventStart);
      lastEvents[slot] = eventEnd;
      const failure = sample(bytes, values);
      if (failure) lastRejected = total;
      if (monitor && head !== undefined && firstEvents[slot]! > head) {
        const value = failure ? NaN : values[channelIndex]!;
        const active = monitor(value, breakBefore);
        if (active !== undefined) {
          transitions++;
          // 同一 RX 可补齐多帧。只保留触发或恢复时的来源，不持有原始数据块。
          const {
            hostId,
            instanceEpoch,
            sessionId,
            sessionEpoch,
            configurationRevision,
            eventSeq,
            time,
          } = lastEvent;
          recent.unshift({
            source: {
              hostId,
              instanceEpoch,
              sessionId,
              sessionEpoch,
              configurationRevision,
              eventSeq,
              time,
            },
            active,
            value,
            index: total,
            byteStart: String(byteStart),
            byteEnd: String(byteStart + BigInt(width)),
            eventStart,
            eventEnd: String(eventEnd),
          });
          if (recent.length > 32) recent.pop();
        }
      }
      breaks[slot] =
        failure === "checksum"
          ? checksumBreak
          : failure === "decode"
            ? decodeBreak
            : Number(breakBefore);
      for (let index = 0; index < columns.length; index++) {
        columns[index]![slot] = values[index]!;
      }
      total++;
    },
  );

  function push(
    events: readonly RawEvent[],
    watermark?: bigint,
  ): { total: number; stopped: boolean; alarm?: AlarmSnapshot } {
    head ??= watermark;
    const previous = transitions;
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
    if (transitions !== previous)
      return {
        total,
        stopped,
        alarm: {
          active: recent[0]!.active,
          total: transitions,
          events: recent.slice(),
        },
      };
    return { total, stopped };
  }

  function trace(
    channel: number,
    start: number,
    end: number,
    mark?: (phase: keyof LiveChartPreviewWork) => void,
  ): Trace {
    const {
      segments,
      validCount,
      min: minimum,
      max: maximum,
      scale,
    } = collectColumnTrace(columns[channel]!, breaks, start, end);
    mark?.("scanMs");
    const id = fields[channel]!;
    if (!segments.length)
      return {
        id,
        path: "",
        minimum: undefined,
        maximum: undefined,
        validCount: 0,
        selectedCount: 0,
      };

    const x = (index: number) => liveChartX(index, start, end);
    const y = fieldAxis(minimum, maximum, 88, 8);
    const sampled = sampleFieldTrace(segments, 640, scale);
    mark?.("sampleMs");
    // 按真实选点计数。保留断段端点可能超出目标，省略共线绘图指令不再扣减。
    let selectedCount = 0;
    // 稀疏曲线突出实际读数，尤其是缺口两侧的孤立点。整条曲线共用一条标记路径。
    let markers = "";
    const path = sampled
      .map((segment) => {
        selectedCount += segment.length;
        const coordinate = ({ index, value }: (typeof segment)[number]) =>
          `${x(index).toFixed(2)} ${y(value).toFixed(2)}`;
        if (validCount <= 32) {
          for (const point of segment) markers += `M${coordinate(point)}h0.1`;
        }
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
    return {
      id,
      path,
      markers: markers || undefined,
      minimum,
      maximum,
      validCount,
      selectedCount,
    };
  }

  let plotted:
    | Pick<
        LiveChartPreview,
        | "start"
        | "end"
        | "traces"
        | "missingFrameSlots"
        | "gaps"
        | "checksumFailures"
        | "decodeFailures"
      >
    | undefined;
  // Only scan windows with a known byte gap. Adjacent missing slots share a
  // boundary and repeated boundaries in one plot pixel share a marker.
  function gapMarkers(start: number, end: number) {
    let previous = offsets[start % liveChartCapacity]!;
    const step = BigInt(width);
    let firstAfter: number | undefined;
    let path = "";
    let lastX = -1;
    for (let index = start + 1; index < end; index++) {
      const next = offsets[index % liveChartCapacity]!;
      if (next - previous > step) {
        firstAfter ??= index;
        const x = Math.round(liveChartX(index - 0.5, start, end));
        if (x !== lastX) {
          path += `M${x} 4v88`;
          lastX = x;
        }
      }
      previous = next;
    }
    return firstAfter === undefined ? undefined : { firstAfter, path };
  }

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
    if (plotted?.start !== start || plotted.end !== end) {
      let checksumFailures = 0,
        decodeFailures = 0;
      if (lastRejected >= start)
        for (let index = start; index < end; index++) {
          const reason = breaks[index % liveChartCapacity];
          if (reason === checksumBreak) checksumFailures++;
          else if (reason === decodeBreak) decodeFailures++;
        }
      // 扫描器按锚点对齐。只核对窗口首末完整帧之间的空位，不把窗口外历史或读数无效算作丢帧。
      const missingFrameSlots =
        start === end
          ? 0n
          : (offsets[(end - 1) % liveChartCapacity]! -
              offsets[start % liveChartCapacity]!) /
              BigInt(width) -
            BigInt(end - start - 1);

      plotted = {
        start,
        end,
        checksumFailures,
        decodeFailures,
        missingFrameSlots,
        gaps: missingFrameSlots > 0n ? gapMarkers(start, end) : undefined,
        traces: fields.map((_, channel) => trace(channel, start, end, mark)),
      };
    }
    const common = { oldest, total, ...plotted };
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
