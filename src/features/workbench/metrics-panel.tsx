import type { ReactNode } from "react";
import type { HostContextValue } from "@/providers/host-context";
import { SessionMetricsView } from "./session-metrics";
import type {
  HostMetrics,
  SessionSnapshot,
  Target,
} from "@serial-workbench/contracts";
import { formatByteSize } from "./metric-format";
import { useMetricsReader } from "./use-metrics-reader";
import type { WorkbenchLabels } from "./labels";
import { MetricSection } from "./metric-section";
export type MetricsReader = (signal?: AbortSignal) => Promise<HostMetrics>;
export function MetricsPanel({
  read,
  readSession,
  target,
  device,
  session,
  frameInspector,
  contextKey,
  labels,
}: {
  read: MetricsReader;
  readSession?: HostContextValue["sessionMetrics"];
  target?: Target;
  device?: string;
  session?: SessionSnapshot;
  frameInspector?: ReactNode;
  contextKey?: string;
  labels: WorkbenchLabels;
}) {
  const snapshot = useMetricsReader(read, contextKey);
  const { value } = snapshot;
  return (
    <section aria-label={labels.metrics} className="workbench-metrics">
      <h2 className="sr-only">{labels.metrics}</h2>
      {readSession &&
        target?.kind === "session" &&
        target.sessionId &&
        target.sessionEpoch && (
          <SessionMetricsView
            key={JSON.stringify([
              contextKey,
              target.hostId,
              target.kind,
              target.id,
              target.sessionId,
              target.sessionEpoch,
            ])}
            read={readSession}
            target={target}
            session={session}
            device={device}
            frameInspector={frameInspector}
            labels={labels}
          />
        )}
      <MetricSection
        name={labels.hostMetrics}
        labels={labels}
        source="application"
        scope={[contextKey]}
        snapshot={snapshot}
      >
        {value && (
          <dl className="workbench-metrics-values">
            <div>
              <dt>{labels.rss}</dt>
              <dd title={value.rssBytes ?? undefined}>
                {formatByteSize(value.rssBytes)}
              </dd>
            </div>
            <div>
              <dt>{labels.rssPeak}</dt>
              <dd title={value.rssPeakBytes ?? undefined}>
                {formatByteSize(value.rssPeakBytes)}
              </dd>
            </div>
            {(
              [
                ["source", labels.sourceMemory],
                ["reader", labels.readerMemory],
                ["captureQueue", labels.captureMemory],
              ] as const
            ).map(([key, name]) => (
              <div key={key}>
                <dt>{name}</dt>
                <dd
                  className="workbench-metric-budget"
                  title={`${value[key].usedBytes} / ${value[key].limitBytes}`}
                >
                  <span>
                    {formatByteSize(value[key].usedBytes)} /{" "}
                    {formatByteSize(value[key].limitBytes)}
                  </span>
                  <span className="workbench-metric-peak">
                    {labels.peak}:{" "}
                    <span title={value[key].peakBytes}>
                      {formatByteSize(value[key].peakBytes)}
                    </span>
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </MetricSection>
    </section>
  );
}
