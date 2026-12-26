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

export function SessionControlReceipts({
  operations,
  labels,
}: {
  operations: readonly Operation[];
  labels: SessionControlsLabels;
}) {
  const live = useSessionAnnouncement();
  return (
    <section aria-label={labels.receipt} className="space-y-3" aria-live={live}>
      {operations.map((operation) => {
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
            className="space-y-2 border-t pt-2"
          >
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                {operationName(operation.actionId, labels.operationText)}
              </span>
              <span>{labels.operationText.states[operation.state]}</span>
              <OperationDetails
                operation={operation}
                label={labels.details}
                text={labels.operationText}
              >
                <p className="text-xs">{labels.waitOutcome}</p>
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
                className="w-full text-xs"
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
            {operation.result?.kind === "control" && (
              <p aria-label={labels.controlReceipt} className="text-xs">
                {describeControlReceipt(operation.result.value, labels).message}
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
