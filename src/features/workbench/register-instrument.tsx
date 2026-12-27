import { useId } from "react";
import { NumericDraftInput } from "./numeric-draft-input";
import { useI18n } from "@/providers/i18n";
import { fieldAxis } from "./field-chart-scale";
import { registerScale, type RegisterDraft } from "./modbus-register-model";

export type InstrumentLimits = readonly [string, string];

export function RegisterInstrument({
  draft,
  address,
  reading,
  current,
  limits,
  onLimitsChange,
}: {
  draft: RegisterDraft;
  address: string;
  reading?: number;
  current: boolean;
  limits?: InstrumentLimits;
  onLimitsChange: (limits: InstrumentLimits) => void;
}) {
  const { t } = useI18n();
  const hintId = useId();
  const scale = registerScale(draft, limits);
  const low = limits?.[0] ?? String(scale?.[0] ?? "");
  const high = limits?.[1] ?? String(scale?.[1] ?? "");
  const valid = reading !== undefined && Number.isFinite(reading);
  const outside = valid && scale && (reading < scale[0] || reading > scale[1]);
  const fraction =
    valid && scale
      ? Math.max(0, Math.min(1, fieldAxis(scale[0], scale[1], 0, 1)(reading)))
      : undefined;
  const state =
    reading === undefined
      ? "waiting"
      : !valid
        ? "invalid"
        : !current
          ? "previous"
          : outside
            ? "outside"
            : "confirmed";
  return (
    <section
      aria-label={t("workbench.instrument.reading")}
      className="grid gap-2 rounded-md border bg-muted/30 p-2 tabular-nums"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-medium">
          {t("workbench.instrument.target", { unit: draft.unit, address })}
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs">
          <span
            aria-hidden="true"
            className={
              state === "confirmed"
                ? "size-2 rounded-full bg-primary"
                : state === "invalid" || state === "outside"
                  ? "size-2 rounded-full bg-destructive"
                  : "size-2 rounded-full bg-muted-foreground"
            }
          />
          {t(`workbench.instrument.${state}`)}
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <svg aria-hidden="true" className="w-24 shrink-0" viewBox="0 0 104 58">
          <path
            d="M6 52a46 46 0 0 1 92 0"
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            className="stroke-border"
          />
          {fraction !== undefined && (
            <>
              {fraction > 0 && (
                <path
                  d="M6 52a46 46 0 0 1 92 0"
                  pathLength="1"
                  strokeDasharray={fraction + " 1"}
                  fill="none"
                  strokeWidth="8"
                  strokeLinecap="round"
                  className={outside ? "stroke-destructive" : "stroke-primary"}
                />
              )}
              <path
                d="M52 52H14"
                transform={"rotate(" + fraction * 180 + " 52 52)"}
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <circle cx="52" cy="52" r="4" fill="currentColor" />
            </>
          )}
        </svg>
        <div className="grid min-w-0 grow gap-1">
          <span className="font-mono text-lg font-medium wrap-anywhere">
            {valid ? String(reading) : "—"}
          </span>
          {scale && valid && fraction !== undefined && (
            <div
              role="meter"
              aria-label={t("workbench.instrument.reading")}
              aria-valuemin={scale[0]}
              aria-valuemax={scale[1]}
              aria-valuenow={Math.max(scale[0], Math.min(scale[1], reading))}
              aria-valuetext={String(reading)}
              className="h-1.5 overflow-hidden rounded-full bg-border"
            >
              <div
                className={
                  outside ? "h-full bg-destructive" : "h-full bg-primary"
                }
                style={{ width: fraction * 100 + "%" }}
              />
            </div>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1">
          {t("workbench.instrument.minimum")}
          <NumericDraftInput
            step={draft.format === "f32" ? "any" : 1}
            aria-invalid={(limits && !scale) || undefined}
            aria-describedby={!scale ? hintId : undefined}
            value={low}
            onValueChange={(value) => onLimitsChange([value, high])}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {t("workbench.instrument.maximum")}
          <NumericDraftInput
            step={draft.format === "f32" ? "any" : 1}
            aria-invalid={(limits && !scale) || undefined}
            aria-describedby={!scale ? hintId : undefined}
            value={high}
            onValueChange={(value) => onLimitsChange([low, value])}
          />
        </label>
      </div>
      {!scale && (
        <p
          id={hintId}
          className={limits ? "text-destructive" : "text-muted-foreground"}
        >
          {t("workbench.instrument.scaleHint")}
        </p>
      )}
    </section>
  );
}
