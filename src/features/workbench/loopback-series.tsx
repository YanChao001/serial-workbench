import { Button } from "@/components/ui/button";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";

type Totals = { sentBytes: number; comparedBits: number; bitErrors: number };
type Round = Totals & {
  firstErrorSequence: number | null;
  operationId: string;
  runTag: string;
  elapsedMs: number;
  latencyMs: number | null;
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
  return { ...totals, errorRounds, firstErrorRound, firstErrorSequence };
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
  function save() {
    void action.run(async () => {
      // 只导出本次核验过的轮次，不等待迟到的内存样本。
      const report = {
        schemaVersion: 1,
        source: "virtual_echo",
        origin: series.origin,
        plannedRounds: series.total,
        completedRounds: series.rows.length,
        complete: series.rows.length === series.total,
        settings: series.settings,
        stopReason: series.stopReason,
        totals,
        memory,
        interruptedRound: series.interruptedRound,
        rounds: series.rows.map((row) => ({
          ...row,
          rssBytes: samples[row.runTag] ?? null,
        })),
      };
      await saveTextExport(
        "loopback-series.json",
        JSON.stringify(report, null, 2),
      );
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
        {t("loopback.exportRounds")}
      </Button>
      {action.error && <p role="alert">{action.error}</p>}
    </div>
  );
}
