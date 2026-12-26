import { useCallback, type ReactNode } from "react";
import type { SessionSnapshot, Target } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import type { WorkbenchLabels } from "./labels";
import { formatByteSize, formatElapsedTime } from "./metric-format";
import { formatSerialLine } from "./serial-configuration";
import { useMetricsReader } from "./use-metrics-reader";
import { MetricSection } from "./metric-section";

const counts = new Intl.NumberFormat();
const lineReportLabels = [
  ["framing", "lineFraming"],
  ["parity", "lineParity"],
  ["overrun", "lineOverrun"],
  ["rxOverflow", "lineRxOverflow"],
  ["breakSignal", "lineBreakSignal"],
] as const;

export function SessionMetricsView({
  read,
  target,
  session,
  device,
  frameInspector,
  labels,
}: {
  read: HostContextValue["sessionMetrics"];
  target: Target;
  session?: SessionSnapshot;
  device?: string;
  frameInspector?: ReactNode;
  labels: WorkbenchLabels;
}) {
  const { hostId, sessionId, sessionEpoch } = target;
  const readCurrent = useCallback(
    async (signal?: AbortSignal) => {
      const current: Target = {
        hostId,
        kind: "session",
        id: target.id,
        sessionId,
        sessionEpoch,
      };
      const result = await read(current, signal);
      if (
        result.sessionId !== sessionId ||
        result.sessionEpoch !== sessionEpoch
      )
        throw { code: "EPOCH_MISMATCH" };
      return result;
    },
    [read, hostId, target.id, sessionId, sessionEpoch],
  );
  const snapshot = useMetricsReader(readCurrent);
  const current = snapshot.value;
  const reports = current?.lineErrorReports;
  const lineSession =
    session?.state === "open" &&
    session.sessionId === sessionId &&
    session.sessionEpoch === sessionEpoch &&
    session.capabilities.configuration &&
    session.txGate !== "closing" &&
    session.txGate !== "disconnected"
      ? session
      : undefined;
  return (
    <MetricSection
      name={labels.sessionMetrics}
      device={device}
      labels={labels}
      source="serial"
      scope={[hostId, sessionId, sessionEpoch]}
      snapshot={snapshot}
    >
      {current && (
        <dl className="workbench-metrics-values workbench-session-values">
          {lineSession && (
            <div>
              <dt>{labels.lineSettings}</dt>
              <dd>
                {lineSession.txGate === "configuration_pending"
                  ? labels.configurationPending
                  : formatSerialLine(lineSession.configuration)}
              </dd>
            </div>
          )}
          {(
            [
              "connectionDuration",
              "rxBytesPerSecond",
              "txAcceptedBytesPerSecond",
              "rxBytes",
              "txAcceptedBytes",
              "rxReadErrors",
              "txWriteErrors",
              "txUnknownBytes",
            ] as const
          ).map((field) => {
            const raw =
              current[
                field === "connectionDuration" ? "connectionDurationMs" : field
              ];
            const display =
              raw === null
                ? "—"
                : field === "connectionDuration"
                  ? formatElapsedTime(raw)
                  : field === "rxBytesPerSecond" ||
                      field === "txAcceptedBytesPerSecond"
                    ? `${formatByteSize(raw)}/s`
                    : field === "rxBytes" ||
                        field === "txAcceptedBytes" ||
                        field === "txUnknownBytes"
                      ? formatByteSize(raw)
                      : counts.format(BigInt(raw));
            return (
              <div
                key={field}
                className={
                  field === "connectionDuration"
                    ? "workbench-duration"
                    : undefined
                }
              >
                <dt>{labels[field]}</dt>
                <dd title={raw ?? undefined}>{display}</dd>
              </div>
            );
          })}
          <div>
            <dt>{labels.frameCounts}</dt>
            <dd>{labels.metricUnavailable}</dd>
          </div>
          <div className="workbench-line-reports">
            <dt>{labels.lineErrors}</dt>
            <dd>
              {reports
                ? lineReportLabels.map(([field, label]) => (
                    <span
                      key={field}
                      className="flex flex-wrap justify-between gap-x-2"
                    >
                      <span>{labels[label]}</span>
                      <span title={reports[field]}>
                        {counts.format(BigInt(reports[field]))}
                      </span>
                    </span>
                  ))
                : labels.metricUnavailable}
              {reports && (
                <span className="mt-1 block text-left text-xs whitespace-normal text-muted-foreground">
                  {labels.lineReportScope}
                </span>
              )}
            </dd>
          </div>
        </dl>
      )}
      {current && frameInspector}
    </MetricSection>
  );
}
