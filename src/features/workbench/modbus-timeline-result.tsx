import { CircleCheck, CircleAlert, Radio } from "lucide-react";
import { useI18n } from "@/providers/i18n";
import type { ModbusTransport } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import {
  type parseModbusTimeline,
  timelineAxis,
  timingMilliseconds,
  type TimelineAttempt,
} from "./modbus-timeline-model";

export type TimelineReport = ReturnType<typeof parseModbusTimeline> & {
  requestHex: string;
  draftKey: string;
  unit: number;
  code: string;
  address: number;
  transport: ModbusTransport;
  routing?: "gateway" | "direct";
  timeout: number;
  late: number;
  retryLimit: number;
  latency?: { min: bigint; max: bigint; count: number };
};

function AttemptAxis({
  attempt,
  timeout,
  lateWindow,
  axis,
}: {
  attempt: TimelineAttempt;
  timeout: number;
  lateWindow: number;
  axis: ReturnType<typeof timelineAxis>;
}) {
  const { t } = useI18n();
  const { tx, response } = attempt;
  if (!tx) return <p>{t("workbench.timeline.noSource")}</p>;
  const first = response ? response.first.ns - tx.ns : 0n;
  const last = response ? response.last.ns - tx.ns : 0n;
  const deadline = BigInt(timeout) * 1_000_000n;
  const window = BigInt(timeout + lateWindow) * 1_000_000n;
  const sharedAxis = axis?.clockId === tx.clockId ? axis : undefined;
  const left = sharedAxis ? sharedAxis.start - tx.ns : first < 0n ? first : 0n;
  const right = sharedAxis
    ? sharedAxis.end - tx.ns
    : last > window
      ? last
      : window;
  const percent = (value: bigint) =>
    (Number(value - left) / Number(right - left)) * 100;
  return (
    <div
      className="relative mx-1 my-2 h-4 rounded-sm bg-muted"
      aria-hidden="true"
    >
      <span
        className="absolute inset-y-0 border-l-2 border-foreground"
        style={{ left: `${percent(0n)}%` }}
      />
      <span
        className="absolute inset-y-0 border-l border-dashed border-muted-foreground"
        style={{ left: `${percent(deadline)}%` }}
      />
      {response ? (
        <span
          className="absolute top-1/2 h-2 min-w-1 -translate-y-1/2 rounded-sm bg-primary"
          style={{
            left: `${percent(first)}%`,
            width: `${percent(last) - percent(first)}%`,
          }}
        />
      ) : null}
    </div>
  );
}

function AttemptDetails({
  attempt,
  timeout,
  axis,
}: {
  attempt: TimelineAttempt;
  timeout: number;
  axis: ReturnType<typeof timelineAxis>;
}) {
  const { t } = useI18n();
  const { tx, response } = attempt;
  if (!tx) return null;
  const offset = axis?.clockId === tx.clockId ? tx.ns - axis.baseline : 0n;
  const first = response ? response.first.ns - tx.ns : 0n;
  const last = response ? response.last.ns - tx.ns : 0n;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] wrap-anywhere gap-x-3 gap-y-0.5 text-xs">
      <dt>{t("workbench.timeline.clock")}</dt>
      <dd className="break-all font-mono">{tx.clockId}</dd>
      <dt>TX</dt>
      <dd>
        <code>
          {timingMilliseconds(offset)} ms · #{String(tx.event)}
        </code>{" "}
        {t(`workbench.timeline.precision.${tx.source}`)} /{" "}
        {String(tx.resolution)} ns
      </dd>
      <dt>{t("workbench.timeline.deadline")}</dt>
      <dd>
        <code>{timeout} ms</code>
      </dd>
      {response ? (
        <>
          <dt>{response.late ? t("workbench.timeline.late") : "RX"}</dt>
          <dd>
            <code>
              {timingMilliseconds(first)}–{timingMilliseconds(last)} ms
            </code>{" "}
            {t(`workbench.timeline.precision.${response.first.source}`)} /{" "}
            {String(response.first.resolution)} ns
            {response.last.event !== response.first.event ? (
              <>
                {" "}
                → {t(
                  `workbench.timeline.precision.${response.last.source}`,
                )} / {String(response.last.resolution)} ns
              </>
            ) : null}
          </dd>
          <dt>{t("workbench.timeline.span")}</dt>
          <dd>
            <code>{timingMilliseconds(last - first)} ms</code>
          </dd>
          <dt>{t("workbench.timeline.bytes")}</dt>
          <dd>
            <code>
              #{String(response.first.event)}–#{String(response.last.event)} · [
              {String(response.byteStart)}, {String(response.byteEnd)})
            </code>
          </dd>
          {response.exceptionCode !== undefined ? (
            <>
              <dt>{t("workbench.timeline.exception")}</dt>
              <dd>
                <code>{response.exceptionCode}</code>
              </dd>
            </>
          ) : null}
        </>
      ) : null}
      {attempt.ignoredFrames ? (
        <>
          <dt>{t("workbench.timeline.ignored")}</dt>
          <dd>
            <code>{attempt.ignoredFrames}</code>
          </dd>
        </>
      ) : null}
    </dl>
  );
}

function ResultStatus({
  report,
  prior,
}: {
  report: TimelineReport;
  prior: boolean;
}) {
  const { t } = useI18n();
  const last = report.attempts.at(-1);
  const response = last?.response;
  const matched = last?.outcome === "matched";
  const Icon = last ? (matched ? CircleCheck : CircleAlert) : Radio;
  return (
    <div role="status" className="space-y-1 text-xs">
      {prior && (
        <p className="font-medium text-destructive">
          {t("workbench.timeline.prior")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong className="inline-flex items-center gap-1 text-sm">
          <Icon
            aria-hidden="true"
            className={last && !matched ? "size-4 text-destructive" : "size-4"}
          />
          {last ? (
            t(`workbench.timeline.outcome.${last.outcome}`)
          ) : (
            <span>
              {t("workbench.timeline.broadcast")}{" "}
              <span className="whitespace-nowrap">
                {report.turnaroundMs} ms
              </span>
            </span>
          )}
        </strong>
        {response?.late && <span>{t("workbench.timeline.lateReply")}</span>}
        {response?.exceptionCode !== undefined && (
          <span>
            {t("workbench.timeline.exception")} {response.exceptionCode}
          </span>
        )}
        {response &&
          last?.tx &&
          (response.attributionKnown ? (
            <span>
              {t(
                report.attempts.length > 1
                  ? "workbench.timeline.finalLatency"
                  : "workbench.timeline.elapsed",
              )}{" "}
              <span className="font-mono whitespace-nowrap">
                {timingMilliseconds(response.last.ns - last.tx.ns)} ms
              </span>
            </span>
          ) : (
            <span>{t("workbench.timeline.indeterminate")}</span>
          ))}
      </div>
      <p className="text-muted-foreground">
        {report.transport.toUpperCase()} ·{" "}
        {t("workbench.timeline.target", {
          unit: report.unit,
          code: report.code,
          address: report.address,
        })}
      </p>
      {report.retryLimit > 0 && (
        <p className="font-medium">
          {t("workbench.timeline.retryCount", {
            count: report.attempts.length - 1,
            limit: report.retryLimit,
          })}
          {report.retryStopped && (
            <> · {t(`workbench.timeline.stop.${report.retryStopped}`)}</>
          )}
        </p>
      )}
    </div>
  );
}

export function ModbusTimelineResult({
  report,
  prior,
}: {
  report: TimelineReport;
  prior: boolean;
}) {
  const { t } = useI18n();
  const axis = timelineAxis(
    report.attempts,
    BigInt(report.timeout + report.late) * 1_000_000n,
  );
  return (
    <>
      <ResultStatus report={report} prior={prior} />
      {report.attempts.length > 0 && (
        <ol className="space-y-1">
          {report.attempts.map((attempt, index) => (
            <li key={attempt.operationId}>
              {report.attempts.length > 1 && (
                <h3 className="text-xs font-medium">
                  {t("workbench.timeline.attempt")} {index + 1} ·{" "}
                  {t(`workbench.timeline.outcome.${attempt.outcome}`)}
                  {attempt.transactionId !== undefined && (
                    <> · ID {attempt.transactionId}</>
                  )}
                </h3>
              )}
              <AttemptAxis
                attempt={attempt}
                timeout={report.timeout}
                lateWindow={report.late}
                axis={axis}
              />
            </li>
          ))}
        </ol>
      )}
      <details className="border-0 text-xs wrap-anywhere open:space-y-2">
        <summary
          data-surface="transparent"
          className="w-fit cursor-pointer rounded-sm px-1 py-1 font-medium"
        >
          {t("workbench.timeline.details")}
        </summary>
        <p>
          {t("workbench.timeline.submitted")} · {report.transport.toUpperCase()}
          {report.routing && <> · {t(`workbench.modbus.${report.routing}`)}</>}
          <code className="block whitespace-normal break-all">
            {report.requestHex}
          </code>
        </p>
        {report.attempts.length > 0 && (
          <p>
            {t("workbench.timeline.deadline")} {report.timeout} ms ·{" "}
            {t("workbench.timeline.lateWindow")} {report.late} ·{" "}
            {t("workbench.timeline.timeouts")}{" "}
            {
              report.attempts.filter(
                (attempt) => attempt.outcome === "response_timeout",
              ).length
            }
            /{report.attempts.length}
            {" · "}
            {t("workbench.timeline.lateCount")}{" "}
            {report.attempts.filter((attempt) => attempt.response?.late).length}
          </p>
        )}
        {report.attempts.map((attempt, index) => (
          <div
            key={attempt.operationId}
            className="border-t border-border pt-1"
          >
            {attempt.transactionId !== undefined ||
            report.attempts.length > 1 ? (
              <p className="font-medium">
                {t("workbench.timeline.attempt")} {index + 1}
                {attempt.transactionId !== undefined && (
                  <>
                    {" "}
                    · {t("workbench.timeline.transactionId")}{" "}
                    {attempt.transactionId}
                  </>
                )}
              </p>
            ) : null}
            <AttemptDetails
              attempt={attempt}
              timeout={report.timeout}
              axis={axis}
            />
          </div>
        ))}
      </details>
    </>
  );
}
