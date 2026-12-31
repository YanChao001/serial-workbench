import { useId, useMemo, useState, useRef, useLayoutEffect } from "react";
import { OptionsSelect } from "@/components/options-select";
import { HelpTooltip } from "@/components/help-tooltip";
import { revealHorizontalItem } from "./reveal-horizontal-item";
import { useI18n } from "@/providers/i18n";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { BusTrend, type BusMetric } from "./bus-trend";
import {
  busIntervals,
  busLoad,
  busRates,
  type BusInterval,
} from "./bus-load-model";
import type { FramingInspection } from "./framing-anomalies-model";

export function BusLoad({
  inspection,
  definition,
  format,
}: {
  inspection: FramingInspection;
  definition: string;
  format: FieldDefinitionFormat;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [interval, setInterval] = useState<BusInterval>(100);
  const [metric, setMetric] = useState<BusMetric>("received");
  const [cursor, setCursor] = useState<{ source: string; offset: bigint }>();
  const tablePane = useRef<HTMLDivElement>(null);
  const model = useMemo(() => {
    if (!open) return;
    let codec;
    if (definition.trim()) {
      try {
        codec = compileProtocolFieldDocument(definition, format).codec;
      } catch (error) {
        if (!(error instanceof ProtocolFieldError)) throw error;
      }
    }
    return busLoad(inspection, interval, codec);
  }, [open, definition, format, inspection, interval]);
  const number = new Intl.NumberFormat(language);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const rows = model?.buckets.map((bucket) => ({
    bucket,
    range:
      number.format(bucket.offsetMs) +
      "–" +
      number.format(bucket.offsetMs + BigInt(interval)),
    rates: busRates(bucket, interval, model.hasCodec),
    coverage: bucket.gaps.size
      ? Array.from(bucket.gaps, (kind) => t(`workbench.busLoad.${kind}`))
      : bucket.framesComplete
        ? []
        : [
            t(
              bucket.complete
                ? "workbench.busLoad.rawOnly"
                : "workbench.busLoad.partial",
            ),
          ],
  }));
  // 窗宽可变，保留所选时间点。换源时不能沿用上次的窗口编号。
  const source = JSON.stringify([
    inspection.target,
    model?.clock,
    model?.origin,
  ]);
  const active =
    cursor?.source === source && rows
      ? Math.max(
          0,
          rows.findIndex(
            ({ bucket }) =>
              bucket.offsetMs <= cursor.offset &&
              cursor.offset < bucket.offsetMs + BigInt(interval),
          ),
        )
      : 0;
  useLayoutEffect(() => {
    const pane = tablePane.current;
    const row = pane?.querySelector("tr[aria-current=true]");
    if (!pane || !row) return;
    const reveal = () => {
      const bounds = pane.getBoundingClientRect();
      const top =
        pane.querySelector("thead")?.getBoundingClientRect().bottom ??
        bounds.top;
      const rect = row.getBoundingClientRect();
      // 工具正文也可滚动。窗口离开视区时优先贴近表头，不移动外层对话框。
      if (rect.top < top || rect.bottom > bounds.top + pane.clientHeight)
        pane.scrollTop += rect.top - top;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [active, interval, source, language]);
  // 纵向换时间点时保留用户手动横滚查看的其他列。
  useLayoutEffect(() => {
    const pane = tablePane.current;
    const column = pane?.querySelector<HTMLElement>("th[aria-current=true]");
    const pinned = pane?.querySelector<HTMLElement>("thead th:first-child");
    if (pane && column && pinned)
      return revealHorizontalItem(pane, column, pinned);
  }, [metric, source, interval, language, model?.resolutionTooCoarse]);
  const observedBytes = (bytes: bigint) =>
    bytes
      ? t("workbench.busLoad.observedBytes", { bytes: number.format(bytes) })
      : "—";
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="@container min-w-0 rounded-md border px-3 py-2"
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.busLoad.title")}
      </summary>
      {open ? (
        <section
          aria-label={t("workbench.busLoad.title")}
          className="mt-2 grid min-w-0 grid-cols-1 gap-2 text-xs"
        >
          <div className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-end gap-2 text-sm @xl:items-center @xl:gap-4">
            <div className="grid min-w-0 gap-1 @xl:grid-cols-[auto_minmax(0,1fr)] @xl:items-center @xl:gap-2">
              <label htmlFor={id}>{t("workbench.busLoad.interval")}</label>
              <OptionsSelect
                id={id}
                value={String(interval)}
                onValueChange={(value) => {
                  const match = busIntervals.find((ms) => String(ms) === value);
                  if (match) setInterval(match);
                }}
                options={busIntervals.map((ms) => ({
                  value: String(ms),
                  label: t("workbench.busLoad.milliseconds", { ms }),
                }))}
              />
            </div>
            {model && !model.resolutionTooCoarse && (
              <div className="grid min-w-0 gap-1 @xl:grid-cols-[auto_minmax(0,1fr)] @xl:items-center @xl:gap-2">
                <label htmlFor={id + "-metric"}>
                  {t("workbench.busLoad.metric")}
                </label>
                <OptionsSelect<BusMetric>
                  id={id + "-metric"}
                  value={metric}
                  onValueChange={setMetric}

                  multiline
                  options={(
                    ["received", "accepted", "frames", "errors"] as const
                  ).map((value) => ({
                    value,
                    label: t(`workbench.busLoad.${value}`),
                  }))}
                />
              </div>
            )}
          </div>
          {model && rows ? (
            <>
              <div className="flex items-center justify-between gap-2 text-muted-foreground">
                <p className="wrap-anywhere">
                  {t("workbench.busLoad.clock", {
                    clock: model.clock,
                    resolution: model.resolution,
                    origin: model.origin,
                    observedThrough: model.observedThrough,
                  })}
                </p>
                <HelpTooltip label={t("workbench.busLoad.help")}>
                  {t("workbench.busLoad.scope")}
                  {!model.hasCodec && (
                    <span className="mt-1 block">
                      {t("workbench.busLoad.noDefinition")}
                    </span>
                  )}
                </HelpTooltip>
              </div>
              {model.unresolved ? (
                <p role="status">
                  {t("workbench.busLoad.unresolved", {
                    count: model.unresolved,
                  })}
                </p>
              ) : null}
              {!model.hasCodec &&
              metric === "errors" &&
              !model.resolutionTooCoarse ? (
                <p className="text-muted-foreground">
                  {t("workbench.busLoad.noDefinition")}
                </p>
              ) : null}
              {model.resolutionTooCoarse ? (
                <p role="status">{t("workbench.busLoad.precision")}</p>
              ) : (
                <BusTrend
                  metric={metric}
                  active={active}
                  select={(index) =>
                    setCursor({ source, offset: rows[index]!.bucket.offsetMs })
                  }
                  rows={rows}
                  number={number}
                  percent={percent}
                />
              )}
              <div
                ref={tablePane}
                tabIndex={0}
                role="group"
                aria-label={t("workbench.busLoad.title")}
                className="max-h-[clamp(10rem,32dvh,16rem)] min-w-0 overflow-auto rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
              >
                <table
                  aria-label={t("workbench.busLoad.title")}
                  className="w-full min-w-[41rem] border-separate border-spacing-0 text-start tabular-nums [&_td]:border-t [&_td]:px-1.5 [&_td]:py-1.5"
                >
                  <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
                    <tr>
                      {(
                        [
                          "offset",
                          "received",
                          "accepted",
                          "unknown",
                          "frames",
                          "errors",
                          "coverage",
                        ] as const
                      ).map((key) => (
                        <th
                          key={key}
                          scope="col"
                          aria-current={
                            !model.resolutionTooCoarse && key === metric
                              ? true
                              : undefined
                          }
                          className="px-1.5 py-1.5 text-start font-medium first:sticky first:left-0 first:bg-card aria-current:bg-primary/10 aria-current:text-primary @max-xl:last:w-[6.5rem] @max-xl:[&:nth-last-child(2)]:w-[4.5rem] @max-xl:[&:nth-last-child(3)]:w-[4.5rem]"
                        >
                          {t(`workbench.busLoad.${key}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ bucket, range, rates, coverage }, index) => (
                      <tr
                        key={String(bucket.offsetMs)}
                        aria-current={index === active ? true : undefined}
                        className="aria-current:bg-primary/10 aria-current:[&>th]:font-semibold aria-current:[&>th]:text-primary"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 border-t bg-card px-1.5 py-1.5 text-start font-medium whitespace-nowrap"
                        >
                          {range}
                        </th>
                        <td>
                          {rates.received !== undefined
                            ? number.format(rates.received)
                            : observedBytes(bucket.receivedBytes)}
                        </td>
                        <td>
                          {rates.accepted !== undefined
                            ? number.format(rates.accepted)
                            : observedBytes(bucket.acceptedBytes)}
                        </td>
                        <td>{number.format(bucket.unknownBytes)}</td>
                        <td>
                          {rates.frames !== undefined
                            ? number.format(rates.frames)
                            : "—"}
                        </td>
                        <td>
                          {rates.errors !== undefined
                            ? percent.format(rates.errors)
                            : "—"}
                        </td>
                        <td>
                          {coverage.length
                            ? coverage.map((label) => (
                                <span key={label} className="block">
                                  {label}
                                </span>
                              ))
                            : t("workbench.busLoad.complete")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p role="status">{t("workbench.busLoad.unavailable")}</p>
          )}
        </section>
      ) : null}
    </details>
  );
}
