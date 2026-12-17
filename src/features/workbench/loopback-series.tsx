import { Button } from "@/components/ui/button";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";

type Totals = { sentBytes: number; comparedBits: number; bitErrors: number };
type Round = Totals & {
  operationId: string;
  runTag: string;
  elapsedMs: number;
  latencyMs: number | null;
  throughputBytesPerSecond: number | null;
};

export type LoopbackSeries = {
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
  stopReason?: "bit_errors";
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

export function seriesTotals(rows: Round[]): Totals {
  const totals = { sentBytes: 0, comparedBits: 0, bitErrors: 0 };
  for (const row of rows) {
    totals.sentBytes += row.sentBytes;
    totals.comparedBits += row.comparedBits;
    totals.bitErrors += row.bitErrors;
  }
  return totals;
}

export function SeriesExport({
  series,
  samples,
  totals,
}: {
  series: LoopbackSeries;
  samples: Record<string, string>;
  totals: Totals;
}) {
  const { t } = useI18n();
  const action = useToolAction(() => t("loopback.exportFailed"));
  function save() {
    void action.run(async () => {
      // 只导出本次核验过的轮次，不等待迟到的内存样本。
      const report = {
        schemaVersion: 1,
        source: "virtual_echo",
        plannedRounds: series.total,
        completedRounds: series.rows.length,
        complete: series.rows.length === series.total,
        settings: series.settings,
        stopReason: series.stopReason,
        totals,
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
