import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatSampleTime } from "./metric-format";
import { TransmitWaitResult } from "./session-transmit-wait";
import { QueuePurgeReceipt } from "./queue-purge";
import { useSessionAnnouncement } from "./use-session-announcement";
import type {
  ControlReceipt,
  Operation,
  SerialConfiguration,
} from "@serial-workbench/contracts";
import { CONFIG_FIELDS } from "./serial-configuration";
import { OperationDetails } from "./operation-details";
import { operationName } from "./operation-text";
import type { SessionControlsLabels } from "./session-controls";

export function configurationValue(
  field: keyof SerialConfiguration,
  value: unknown,
  labels: SessionControlsLabels,
): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return labels.unknown;
  switch (field) {
    case "parity":
      return value === "none" ||
        value === "even" ||
        value === "odd" ||
        value === "mark" ||
        value === "space"
        ? labels[value]
        : labels.unknown;
    case "stopBits":
      return value === "one" || value === "onePointFive" || value === "two"
        ? labels[value]
        : labels.unknown;
    case "flowControl":
      return value === "none" ||
        value === "rtsCts" ||
        value === "xonXoff" ||
        value === "dsrDtr"
        ? labels[value]
        : labels.unknown;
    default:
      return /^\d+$/.test(value) ? value : labels.unknown;
  }
}

function controlStatus(
  status: "confirmed" | "failed" | "unknown",
  labels: SessionControlsLabels,
) {
  return status === "confirmed"
    ? labels.confirmed
    : status === "failed"
      ? labels.operationText.states.failed
      : labels.unknown;
}

export function describeControlReceipt(
  { line, requested, actual, status }: ControlReceipt,
  labels: SessionControlsLabels,
) {
  // “已确认”指读回的实际电平，未必是请求的电平。
  const mismatch =
    status === "confirmed" && actual !== undefined && actual !== requested;
  const request = requested ? labels.on : labels.off;
  const outcome = mismatch ? ` (${labels.rejected})` : "";
  const effective =
    actual === undefined ? labels.unknown : actual ? labels.on : labels.off;
  return {
    mismatch,
    message: [
      line.toUpperCase(),
      `${labels.requested}: ${request}${outcome}`,
      `${labels.actual}: ${effective}`,
      mismatch ? labels.controlMismatch : controlStatus(status, labels),
    ].join(" · "),
  };
}

const RECENT_COUNT = 12;

export function SessionControlReceipts({
  operations,
  labels,
}: {
  operations: readonly Operation[];
  labels: SessionControlsLabels;
}) {
  const live = useSessionAnnouncement();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? operations : operations.slice(0, RECENT_COUNT);
  return (
    <section aria-label={labels.receipt} className="space-y-3" aria-live={live}>
      {operations.length === 0 && (
        <p className="text-sm text-muted-foreground">{labels.emptyReceipts}</p>
      )}
      {operations.length > RECENT_COUNT && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs tabular-nums text-muted-foreground">
            {visible.length} / {operations.length}
          </span>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? labels.hideEarlierReceipts : labels.showEarlierReceipts}
          </Button>
        </div>
      )}
      {visible.map((operation) => {
        const name = operationName(operation.actionId, labels.operationText);
        const time = formatSampleTime(operation.acceptedAt);
        const title = [name, time].join(" · ");
        const control =
          operation.result?.kind === "control"
            ? describeControlReceipt(operation.result.value, labels).message
            : undefined;
        const configuration =
          operation.result?.kind === "configuration"
            ? operation.result.value
            : undefined;
        const readback = configuration
          ? CONFIG_FIELDS.flatMap((field) => {
              const value = configurationValue(
                field,
                configuration.readback[field],
                labels,
              );
              return value === labels.unknown ? [] : [{ field, value }];
            })
          : [];
        return (
          <article
            key={operation.operationId}
            aria-label={title}
            className="space-y-1 border-t pt-2 wrap-anywhere"
          >
            <div className="flex items-center gap-2 text-xs">
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <time
                  className="text-muted-foreground tabular-nums"
                  dateTime={operation.acceptedAt}
                  title={operation.acceptedAt}
                >
                  <span className="sr-only">
                    {labels.operationText.detailFields.accepted}{" "}
                  </span>
                  {time}
                </time>
                <span className="font-medium">{name}</span>
              </div>
              <span
                className={
                  operation.state === "failed" ? "text-destructive" : undefined
                }
              >
                {labels.operationText.states[operation.state]}
              </span>
              <OperationDetails
                operation={operation}
                label={[labels.details, title].join(" · ")}
                text={labels.operationText}
              >
                {control && <p className="text-xs">{control}</p>}
                {readback.length > 0 && (
                  <section
                    aria-label={labels.readback}
                    className="grid gap-1 border-t pt-2"
                  >
                    <h3 className="text-xs font-medium">{labels.readback}</h3>
                    <dl className="workbench-capture-values">
                      {readback.map(({ field, value }) => (
                        <div key={field}>
                          <dt>{labels[field]}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                )}
              </OperationDetails>
            </div>
            {operation.error &&
              !(
                operation.actionId === "tx.waitBoundary" &&
                operation.error.code === "QUEUE_TIMEOUT"
              ) && <p>{labels.failure(operation.error.code)}</p>}
            {configuration && (
              <table
                aria-label={labels.configurationReceipt}
                className="w-full table-fixed text-xs"
              >
                <thead>
                  <tr>
                    <th>{labels.field}</th>
                    <th>{labels.requested}</th>
                    <th>{labels.status}</th>
                    <th>{labels.actual}</th>
                  </tr>
                </thead>
                <tbody>
                  {CONFIG_FIELDS.map((field) => {
                    const actual = configuration.fields.find(
                      (value) => value.field === field,
                    );
                    return (
                      <tr key={field}>
                        <th scope="row" className="py-1 text-start">
                          {labels[field]}
                        </th>
                        <td>
                          {configurationValue(
                            field,
                            configuration.requested[field],
                            labels,
                          )}
                        </td>
                        <td>
                          {actual?.status === "applied"
                            ? labels.applied
                            : actual?.status === "rejected"
                              ? labels.rejected
                              : labels.unknown}
                        </td>
                        <td>
                          {configurationValue(field, actual?.actual, labels)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {operation.result?.kind === "break" && (
              <dl
                aria-label={labels.breakReceipt}
                className="grid grid-cols-2 gap-2 text-xs"
              >
                <div>
                  <dt>{labels.on}</dt>
                  <dd>
                    {controlStatus(
                      operation.result.value.assert.status,
                      labels,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{labels.off}</dt>
                  <dd>
                    {controlStatus(operation.result.value.clear.status, labels)}
                  </dd>
                </div>
              </dl>
            )}
            {control && (
              <p aria-label={labels.controlReceipt} className="text-xs">
                {control}
              </p>
            )}
            {(operation.actionId === "tx.drain" ||
              operation.actionId === "tx.waitBoundary") && (
              <TransmitWaitResult operation={operation} labels={labels} />
            )}
            {operation.result?.kind === "purged" && (
              <QueuePurgeReceipt
                receipt={operation.result.value}
                labels={labels}
              />
            )}
          </article>
        );
      })}
    </section>
  );
}
