import { useId, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
import type { RawEvent } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  const [result, setResult] = useState<
    ReturnType<typeof readModbusTrace> | "timeoutInput"
  >();
  const scan = () => {
    const from = parseU64(start.trim());
    if (start.trim() && from === undefined) return setResult("range");
    if (!/^[1-9]\d{0,4}$/.test(timeout) || Number(timeout) > 60000)
      return setResult("timeoutInput");
    setResult(
      readModbusTrace(source, { from, routing, timeoutMs: Number(timeout) }),
    );
  };
  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-muted-foreground">
        {t("workbench.trace.help")}
      </p>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <div>
          <label htmlFor={id}>{t("workbench.modbus.routing")}</label>
          <OptionsSelect<TraceSettings["routing"]>
            id={id}
            value={routing}
            onValueChange={setRouting}
            options={[
              { value: "gateway", label: t("workbench.modbus.gateway") },
              { value: "direct", label: t("workbench.modbus.direct") },
            ]}
          />
        </div>
        <label>
          {t("workbench.trace.start")}
          <Input
            className="w-40"
            inputMode="numeric"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </label>
        <label>
          {t("workbench.timeline.timeout")}
          <Input
            className="w-28"
            inputMode="numeric"
            value={timeout}
            onChange={(event) => setTimeoutText(event.target.value)}
          />
        </label>
        <Button size="sm" type="button" onClick={scan}>
          {t("workbench.trace.scan")}
        </Button>
      </div>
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
