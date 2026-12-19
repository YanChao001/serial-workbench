import { useState } from "react";
import { Button } from "@/components/ui/button";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";

type Totals = { sentBytes: number; comparedBits: number; bitErrors: number };
type Round = Totals & {
  firstErrorSequence: number | null;
  operationId: string;
  runTag: string;
  elapsedMs: number;
  latencyMs: number | null;
  frameLatencyNs: (number | null)[];
  roundTripVariation: { pairs: number; meanAbsoluteDeltaMs: number } | null;
  throughputBytesPerSecond: number | null;
};

export type LoopbackSeries = {
  origin: {
    hostId: string;
    instanceEpoch: string;
    sessionId: string;
    sessionEpoch: string;
    configurationRevision: string;
  };
  total: number;
  settings: {
    count: number;
    seed: number;
    frameBytes: number;
    timeoutMs: number;
    intervalSeconds: number;
    stopOnBitError: boolean;
  };
  rows: Round[];
  stopReason?:
    | "bit_errors"
    | "user_stop"
    | "access_lost"
    | "session_changed"
    | "round_interrupted"
    | "round_unverified";
  interruptedRound?: Round & {
    outcome: string;
    confirmedFrames: number;
    comparedFrames: number;
    missingBytes: number | null;
    lastFrame: {
      sequence: number;
      operationId: string;
      receivedBytes: number;
    } | null;
  };
};

// Completed rounds have exactly settings.count verified comparisons.
// Missing reports cannot distinguish unsent frames from unobserved writes.
export function seriesFrames(series: LoopbackSeries) {
  const planned = series.total * series.settings.count;
  const completed = series.rows.length * series.settings.count;
  const partial = series.interruptedRound;
  const confirmed = completed + (partial?.confirmedFrames ?? 0);
  const compared = completed + (partial?.comparedFrames ?? 0);
  const unconfirmed = partial?.outcome === "transmit_unconfirmed" ? 1 : 0;
  return {
    planned,
    confirmed,
    compared,
    uncompared: confirmed - compared,
    unconfirmed,
    unreported: planned - confirmed - unconfirmed,
  };
}

// At most 100 rounds of 16 frames. Use the nearest rank without interpolating
// timings, and keep the first peak when several frames tie.
export function seriesLatency(rows: readonly Pick<Round, "frameLatencyNs">[]) {
  const values: number[] = [];
  let peak: { round: number; sequence: number; ns: number } | null = null;
  let frames = 0;
  for (const [index, row] of rows.entries()) {
    frames += row.frameLatencyNs.length;
    for (const [frame, ns] of row.frameLatencyNs.entries()) {
      if (ns === null) continue;
      values.push(ns);
      if (!peak || ns > peak.ns)
        peak = { round: index + 1, sequence: frame + 1, ns };
    }
  }
  if (!peak) return null;
  values.sort((a, b) => a - b);
  const rank = (percent: number) =>
    values[Math.ceil((values.length * percent) / 100) - 1]!;
  return {
    frames,
    samples: values.length,
    p50Ns: rank(50),
    p95Ns: rank(95),
    p99Ns: rank(99),
    peak,
  };
}

export function seriesTotals(rows: Round[]) {
  const totals = { sentBytes: 0, comparedBits: 0, bitErrors: 0 };
  let errorRounds = 0;
  let firstErrorRound: number | null = null;
  let firstErrorSequence: number | null = null;
  for (const [index, row] of rows.entries()) {
    if (row.bitErrors > 0) {
      errorRounds++;
      if (firstErrorRound === null) {
        firstErrorRound = index + 1;
        firstErrorSequence = row.firstErrorSequence;
      }
    }
    totals.sentBytes += row.sentBytes;
    totals.comparedBits += row.comparedBits;
    totals.bitErrors += row.bitErrors;
  }
  return {
    ...totals,
    errorRounds,
    firstErrorRound,
    firstErrorSequence,
    latency: seriesLatency(rows),
  };
}

export function seriesMemory(
  rows: Pick<Round, "runTag">[],
  samples: Record<string, string>,
) {
  const readings = rows.flatMap(({ runTag }, index) => {
    const bytes = samples[runTag];
    return bytes === undefined ? [] : [{ round: index + 1, bytes }];
  });
  const first = readings[0];
  const last = readings.at(-1);
  if (!first || !last) return null;
  const peak = readings.reduce((max, entry) =>
    BigInt(entry.bytes) > BigInt(max.bytes) ? entry : max,
  );
  return {
    count: readings.length,
    first,
    last,
    peak,
    changeBytes:
      readings.length < 2
        ? null
        : String(BigInt(last.bytes) - BigInt(first.bytes)),
  };
}

export function MemoryTrend({
  rows,
  samples,
}: Pick<LoopbackSeries, "rows"> & { samples: Record<string, string> }) {
  const { t } = useI18n();
  const [cursor, setCursor] = useState(0);
  const values = rows.map(({ runTag }) => samples[runTag]);
  const bytes = values.flatMap((value) =>
    value === undefined ? [] : [BigInt(value)],
  );
  if (rows.length < 2 || !bytes.length) return null;
  const low = bytes.reduce((a, b) => (a < b ? a : b));
  const high = bytes.reduce((a, b) => (a > b ? a : b));
  const x = (index: number) => (index * 1000) / (rows.length - 1);
  // Subtract before scaling so a small difference between large counters survives.
  const path = values
    .map((value, index) => {
      if (value === undefined) return "";
      const y =
        low === high
          ? 50
          : 95 - Number(((BigInt(value) - low) * 90n) / (high - low));
      return (
        (values[index - 1] === undefined ? "M" : "L") +
        x(index) +
        " " +
        y +
        "h0"
      );
    })
    .join(" ");
  const round = cursor + 1;
  const label = t("loopback.rssRound", {
    round,
    elapsed: rows[cursor]!.elapsedMs,
    value:
      values[cursor] === undefined
        ? t("loopback.rssMissing")
        : values[cursor] + " B",
  });
  return (
    <div className="grid min-w-0 gap-1 py-2 text-xs wrap-anywhere">
      <span>
        {t("loopback.rssScale", { min: String(low), max: String(high) })}
      </span>
      <svg
        aria-hidden="true"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        className="h-16 w-full overflow-visible bg-muted/40"
      >
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          className="text-primary"
          strokeLinecap="round"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={x(cursor)}
          x2={x(cursor)}
          y1="0"
          y2="100"
          stroke="currentColor"
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <input
        type="range"
        min={1}
        max={rows.length}
        value={round}
        aria-label={t("loopback.rssCursor")}
        aria-valuetext={label}
        onChange={(event) => setCursor(event.currentTarget.valueAsNumber - 1)}
      />
      <span>{label}</span>
    </div>
  );
}

export function SeriesExport({
  series,
  samples,
  memory,
  totals,
}: {
  series: LoopbackSeries;
  samples: Record<string, string>;
  memory: ReturnType<typeof seriesMemory>;
  totals: ReturnType<typeof seriesTotals>;
}) {
  const { t } = useI18n();
  const action = useToolAction(() => t("loopback.exportFailed"));
  const [savedThrough, setSavedThrough] = useState<number>();
  const count = series.rows.length;
  const inProgress = count < series.total && !series.stopReason;
  function save() {
    void action.run(async (signal) => {
      // 只导出本次核验过的轮次，不等待迟到的内存样本。
      const report = {
        schemaVersion: 1,
        source: "virtual_echo",
        origin: series.origin,
        plannedRounds: series.total,
        completedRounds: count,
        complete: count === series.total,
        inProgress: inProgress || undefined,
        settings: series.settings,
        stopReason: series.stopReason,
        totals,
        frameCounts: seriesFrames(series),
        memory,
        interruptedRound: series.interruptedRound,
        rounds: series.rows.map((row) => ({
          ...row,
          rssBytes: samples[row.runTag] ?? null,
        })),
      };
      const saved = await saveTextExport(
        inProgress ? `loopback-snapshot-${count}.json` : "loopback-series.json",
        JSON.stringify(report, null, 2),
      );
      if (saved && !signal.aborted)
        setSavedThrough(inProgress ? count : undefined);
    });
  }
  return (
    <div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-disabled={action.busy || undefined}
        onClick={save}
      >
        {t(inProgress ? "loopback.exportSnapshot" : "loopback.exportRounds")}
      </Button>
      {savedThrough !== undefined && (
        <p role="status" className="text-xs wrap-anywhere">
          {t(
            isTauri() ? "loopback.snapshotSaved" : "loopback.snapshotRequested",
            {
              round: savedThrough,
            },
          )}
        </p>
      )}
      {action.error && <p role="alert">{action.error}</p>}
    </div>
  );
}
