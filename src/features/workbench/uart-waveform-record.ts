import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import { sameJsonValue } from "./workspace-model";
import {
  alignWaveform,
  sessionMarkers,
  type MarkerSource,
} from "./uart-waveform-alignment";
import {
  isWaveformTick,
  readWaveformSource,
  WaveformInputError,
  type WaveformAccess,
  type WaveformClock,
  type WaveformInput,
} from "./uart-waveform-model";

export type AlignmentWaveform = Pick<WaveformInput, "format" | "sha256"> &
  Omit<WaveformClock, "channels"> & {
    sampleRateHz?: string;
    rx?: string;
    tx?: string;
    uart: {
      baud: string;
      dataBits: number;
      parity: string;
      stopBits: string;
      inverted: boolean;
    };
  };

function invalid(): never {
  throw new WaveformInputError("workbench.uart.invalidAlignment");
}

function point(raw: unknown, linked: boolean) {
  if (
    !isRecord(raw) ||
    !isWaveformTick(raw.tick) ||
    typeof raw.sourceMonoNs !== "string" ||
    parseU64(raw.sourceMonoNs) === undefined
  )
    invalid();
  const { tick, sourceMonoNs, eventSeq, direction } = raw;
  if (linked) {
    if (
      typeof eventSeq !== "string" ||
      parseU64(eventSeq) === undefined ||
      (direction !== "RX" && direction !== "TX")
    )
      invalid();
    return { tick, sourceMonoNs, eventSeq, direction };
  }
  if (eventSeq !== undefined || direction !== undefined) invalid();
  return { tick, sourceMonoNs };
}

// 记录只能校时，不允许它改变解码输入或选择当前会话。
export function parseAlignment(
  raw: unknown,
  waveform: AlignmentWaveform,
  clock: WaveformClock,
  source?: MarkerSource,
) {
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== 1 ||
    (raw.mode !== "manual" && raw.mode !== "session") ||
    typeof raw.clockId !== "string" ||
    !raw.clockId.trim() ||
    !Array.isArray(raw.anchors) ||
    raw.anchors.length !== 2
  )
    invalid();
  if (!sameJsonValue(waveform, raw.waveform))
    throw new WaveformInputError("workbench.uart.alignmentMismatch");
  const linked = raw.mode === "session";
  const a = point(raw.anchors[0], linked);
  const b = point(raw.anchors[1], linked);
  const c = raw.check === undefined ? undefined : point(raw.check, linked);
  const markers = {
    clockId: raw.clockId.trim(),
    tickA: a.tick,
    nsA: a.sourceMonoNs,
    tickB: b.tick,
    nsB: b.sourceMonoNs,
    tickC: c?.tick ?? "",
    nsC: c?.sourceMonoNs ?? "",
  };
  const alignment = alignWaveform(clock, markers);
  if (!alignment || alignment.deltaNs !== raw.durationDeltaNs) invalid();
  if (c) {
    const residual = alignment.check(c.tick, c.sourceMonoNs);
    if (
      !isRecord(raw.check) ||
      typeof residual !== "string" ||
      raw.check.residualNs !== residual ||
      raw.check.estimatedNs !== alignment.estimate(c.tick)
    )
      invalid();
  }
  if (!linked) {
    if (raw.session !== undefined) invalid();
    return { markers, mode: "manual" as const };
  }
  const session = raw.session;
  if (
    !isRecord(session) ||
    typeof session.hostId !== "string" ||
    !session.hostId ||
    typeof session.sessionId !== "string" ||
    !session.sessionId ||
    parseU64(session.instanceEpoch) === undefined ||
    parseU64(session.sessionEpoch) === undefined
  )
    invalid();

  // 历史文件不能授权读取。只和用户当前能看到的同一段连续事件核对。
  if (
    source &&
    source.target.hostId === session.hostId &&
    source.instanceEpoch === session.instanceEpoch &&
    source.target.sessionId === session.sessionId &&
    source.target.sessionEpoch === session.sessionEpoch
  ) {
    const snapshot = sessionMarkers(source, {
      first: a.eventSeq!,
      last: b.eventSeq!,
    });
    const matches = (p: typeof a) =>
      snapshot.some(
        (item) =>
          item.clockId === markers.clockId &&
          item.seq === p.eventSeq &&
          item.ns === p.sourceMonoNs &&
          item.direction === p.direction,
      );
    if (matches(a) && matches(b) && (!c || matches(c))) {
      return {
        markers,
        mode: "session" as const,
        snapshot,
        selected: {
          nsA: a.eventSeq!,
          nsB: b.eventSeq!,
          nsC: c?.eventSeq ?? "",
        },
      };
    }
  }
  return { markers, mode: "detached" as const };
}

export async function pickAlignment(
  access: WaveformAccess,
  waveform: AlignmentWaveform,
  clock: WaveformClock,
  signal: AbortSignal,
  source?: MarkerSource,
) {
  const file = await access.pickFile("source", signal);
  signal.throwIfAborted();
  if (!file) return;
  const size = parseU64(file.length);
  if (!/\.json$/i.test(file.name) || !size || size > 65536n) invalid();
  const { bytes } = await readWaveformSource(access, file, signal);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    invalid();
  }
  return parseAlignment(raw, waveform, clock, source);
}

export type AlignmentPreview = ReturnType<typeof parseAlignment>;
