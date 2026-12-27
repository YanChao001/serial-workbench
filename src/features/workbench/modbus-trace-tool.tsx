import { useId, useRef, useState, type FormEvent } from "react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { formatHex } from "@serial-workbench/host-client";
import type { RawEvent } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { timingMilliseconds } from "./modbus-timeline-model";
import {
  readModbusTrace,
  type TraceSource,
  type TraceSettings,
} from "./modbus-trace-model";

function stamp(e: RawEvent) {
  return BigInt(e.time.sourceMonoNs);
}

function Evidence({ event, label }: { event: RawEvent; label: string }) {
  const { t } = useI18n();
  const { precision } = event.time;
  return (
    <span>
      {label} #{event.eventSeq} ·{" "}
      {t(`workbench.timeline.precision.${precision.source}`)} /{" "}
      {precision.resolutionNs} ns
    </span>
  );
}

type Report = Exclude<ReturnType<typeof readModbusTrace>, string>;
function Results({ report }: { report: Report }) {
  const { t } = useI18n();
  const { rows, first, last, settings, spreads } = report;
  const origin = stamp(first);
  const span = stamp(last) - origin;
  const position = (e: RawEvent) =>
    span ? Number(((stamp(e) - origin) * 10000n) / span) / 100 : 0;
  return (
    <section
      aria-label={t("workbench.trace.result")}
      className="space-y-2 text-xs tabular-nums"
    >
      <p className="break-words">
        {t("workbench.sessionLabel")} {first.sessionId} / {first.sessionEpoch} ·{" "}
        {t("workbench.timeline.clock")} {first.time.clockId} · #{first.eventSeq}
        –#{last.eventSeq} · 0–{timingMilliseconds(span)} ms ·{" "}
        {t(`workbench.modbus.${settings.routing}`)} ·{" "}
        {t("workbench.timeline.deadline")} {settings.timeoutMs} ms
      </p>
      {report.cut && <p>{t("workbench.trace.cut")}</p>}
      {report.partial && <p role="status">{t("workbench.trace.partial")}</p>}

      {!rows.length && <p role="status">{t("workbench.trace.empty")}</p>}
      <div className="max-h-24 overflow-y-auto">
        {spreads.map(({ firstId, count, min, max }, index) => (
          <p key={"group" + index} className="py-1">
            {t("workbench.trace.spread", { id: firstId, count })}{" "}
            {timingMilliseconds(max - min)} ms
          </p>
        ))}
      </div>
      <ol className="max-h-80 divide-y overflow-y-auto">
        {rows.map((row, index) => {
          const { tx, rxStart, rx } = row;
          const left = position(tx ?? rxStart!);
          const right = position(rx ?? last);
          return (
            <li key={index} className="space-y-1 py-2">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <code>
                  ID {row.id} · {t("workbench.trace.unit")} {row.unit} · FC{" "}
                  {row.fc}
                </code>
                <span className="font-medium">
                  {t(`workbench.trace.${row.state}`)}
                </span>
                {row.exceptionCode !== undefined && (
                  <span>
                    {t("workbench.timeline.exception")} {row.exceptionCode}
                  </span>
                )}
                {row.elapsed !== undefined && (
                  <code className="ml-auto">
                    {timingMilliseconds(row.elapsed)} ms
                  </code>
                )}
              </div>
              <div
                aria-hidden="true"
                className="relative h-2 overflow-hidden rounded-sm bg-muted"
              >
                <span
                  className={
                    rx && tx
                      ? "absolute inset-y-0 bg-primary"
                      : "absolute inset-y-0 border-y border-dashed border-foreground"
                  }
                  style={{
                    left: `min(${left}%, calc(100% - 2px))`,
                    width: `max(2px, ${right - left}%)`,
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-x-3 text-muted-foreground">
                {tx && <Evidence label="TX" event={tx} />}
                {rxStart && rxStart !== rx && (
                  <Evidence label="RX" event={rxStart} />
                )}
                {rx && <Evidence label="RX" event={rx} />}
              </div>
              {row.request && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">
                    {t("workbench.timeline.bytes")} · TX
                  </summary>
                  <code className="break-all">{formatHex(row.request)}</code>
                </details>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export default function ModbusTraceTool({ source }: { source: TraceSource }) {
  const { t } = useI18n();
  const id = useId();
  const [routing, setRouting] = useState<TraceSettings["routing"]>("gateway");
  const [timeout, setTimeoutText] = useState("1000");
  const [start, setStart] = useState("");
  const [result, setResult] = useState<ReturnType<typeof readModbusTrace>>();
  const [issue, setIssue] = useState<"startInput" | "timeoutInput">();
  const startField = useRef<HTMLInputElement>(null);
  const timeoutField = useRef<HTMLInputElement>(null);
  const report = typeof result === "object" ? result : undefined;
  const from = parseU64(start.trim());
  const invalidStart = !!start.trim() && from === undefined;
  const invalidTimeout =
    !/^[1-9]\d{0,4}$/.test(timeout) || Number(timeout) > 60000;
  const changed =
    report &&
    (invalidStart ||
      invalidTimeout ||
      report.settings.from !== from ||
      report.settings.routing !== routing ||
      report.settings.timeoutMs !== Number(timeout));
  function edit() {
    setIssue(undefined);
    if (typeof result === "string") setResult(undefined);
  }
  function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalidStart || invalidTimeout) {
      setIssue(invalidStart ? "startInput" : "timeoutInput");
      (invalidStart ? startField : timeoutField).current?.focus();
      return;
    }
    setIssue(undefined);
    setResult(
      readModbusTrace(source, { from, routing, timeoutMs: Number(timeout) }),
    );
  }
  return (
    <div className="@container mt-2 min-w-0 space-y-2">
      <p className="text-xs text-muted-foreground">
        {t("workbench.trace.help")}
      </p>
      <form
        className="grid grid-cols-2 items-end gap-2 text-sm @2xl:grid-cols-[1.4fr_1fr_1fr_auto] [&>label]:grid [&>label]:min-w-0 [&>label]:gap-1"
        onSubmit={scan}
        onKeyDownCapture={guardControlActivation}
      >
        <div className="col-span-full grid min-w-0 gap-1 @2xl:col-span-1">
          <label htmlFor={id}>{t("workbench.modbus.routing")}</label>
          <OptionsSelect<TraceSettings["routing"]>
            id={id}
            value={routing}
            onValueChange={(next) => {
              edit();
              setRouting(next);
            }}
            options={[
              { value: "gateway", label: t("workbench.modbus.gateway") },
              { value: "direct", label: t("workbench.modbus.direct") },
            ]}
          />
        </div>
        <label>
          {t("workbench.trace.start")}
          <SingleTokenInput
            ref={startField}
            aria-invalid={issue === "startInput"}
            aria-describedby={
              issue === "startInput" ? id + "-error" : undefined
            }
            className="w-full min-w-0"
            onKeyDown={guardActionEnter}
            inputMode="numeric"
            value={start}
            onValueChange={(nextText) => {
              edit();
              setStart(nextText);
            }}
          />
        </label>
        <label>
          {t("workbench.timeline.timeout")}
          <SingleTokenInput
            ref={timeoutField}
            aria-invalid={issue === "timeoutInput"}
            aria-describedby={
              issue === "timeoutInput" ? id + "-error" : undefined
            }
            className="w-full min-w-0"
            onKeyDown={guardActionEnter}
            inputMode="numeric"
            value={timeout}
            onValueChange={(nextText) => {
              edit();
              setTimeoutText(nextText);
            }}
          />
        </label>
        <Button
          size="sm"
          type="submit"
          className="col-span-full justify-self-start @2xl:col-span-1"
        >
          {t("workbench.trace.scan")}
        </Button>
      </form>
      {issue ? (
        <p id={id + "-error"} role="alert" className="text-xs text-destructive">
          {t(`workbench.trace.${issue}`)}
        </p>
      ) : (
        changed && (
          <p role="status" className="text-xs text-muted-foreground">
            {t("workbench.trace.changed")}
          </p>
        )
      )}
      {typeof result === "string" ? (
        <p role="alert" className="text-xs">
          {t(`workbench.trace.${result}`)}
        </p>
      ) : (
        result && <Results report={result} />
      )}
    </div>
  );
}
