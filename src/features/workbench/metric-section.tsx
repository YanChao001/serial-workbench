import type { ReactNode } from "react";
import type { WorkbenchLabels } from "./labels";
import { WorkbenchNotice } from "./workbench-notice";

export function MetricSection({
  name,
  device,
  labels,
  source,
  scope,
  snapshot,
  children,
}: {
  name: string;
  device?: string;
  labels: WorkbenchLabels;
  source: "serial" | "application";
  scope: readonly (string | undefined)[];
  snapshot: {
    loading: boolean;
    delayed?: boolean;
    value?: { observedAt: string };
    error?: { code?: string };
  };
  children: ReactNode;
}) {
  const { loading, delayed, error, value } = snapshot;
  const failure = error ? labels.operationText.failure(error.code) : undefined;
  const denied =
    error?.code === "PERMISSION_DENIED" || error?.code === "ACCESS_DENIED";
  return (
    <section
      aria-label={name}
      aria-busy={loading}
      className="workbench-metric-section"
    >
      <div className="workbench-metric-heading">
        <h3 className="font-medium">{name}</h3>
        {device && <span className="font-medium wrap-anywhere">{device}</span>}
        {value && (
          <dl>
            <div className="flex flex-wrap gap-x-2">
              <dt>{labels.observedAt}</dt>
              <dd title={value.observedAt}>
                <time dateTime={value.observedAt}>
                  {new Date(value.observedAt).toLocaleTimeString(undefined, {
                    hourCycle: "h23",
                  })}
                </time>
              </dd>
            </div>
          </dl>
        )}
      </div>
      <WorkbenchNotice
        inline
        noticeKey={JSON.stringify([...scope, "metrics", error?.code])}
        log={
          failure
            ? {
                module: source,
                level: "error",
                code: error?.code,
                message: failure,
                context: name,
              }
            : undefined
        }
      >
        {failure}
      </WorkbenchNotice>
      {loading && <p role="status">{labels.loading}</p>}
      {delayed && value && <p role="status">{labels.metricWaiting}</p>}
      {error && (
        <p role="status" title={denied ? undefined : failure}>
          <span>{labels.metricUnavailable}</span> ·{" "}
          {denied ? labels.metricDenied : labels.metricRetry}
        </p>
      )}
      {children}
    </section>
  );
}
