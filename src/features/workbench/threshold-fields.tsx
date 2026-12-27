import { useId, useMemo, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { NumericDraftInput } from "./numeric-draft-input";
import { OptionsSelect } from "@/components/options-select";
import { useI18n } from "@/providers/i18n";
import {
  liveRecoveryBoundary,
  validLiveThreshold,
} from "./live-field-threshold";

export function useThresholdFields(
  fields: readonly string[],
  channels: readonly { id: string; unit?: string }[],
  running: boolean,
  enabled = true,
  continuous?: { onEdit: () => void },
) {
  const { t } = useI18n();
  const id = useId();
  const [field, setField] = useState(continuous ? (fields[0] ?? "") : "");
  const [below, setBelow] = useState(false);
  const [limitEdited, setLimitEdited] = useState(false);
  const [draft, setDraft] = useState({
    limit: "",
    hysteresis: "0",
    consecutive: "2",
  });
  function selectDefault() {
    if (!field) setField(fields[0] ?? "");
  }
  const selected = fields.includes(field) ? field : "";
  const { rule, invalid, recovery } = useMemo(() => {
    if (!enabled)
      return { rule: undefined, invalid: false, recovery: undefined };
    const rule = {
      field: selected,
      ...(below ? { low: Number(draft.limit) } : { high: Number(draft.limit) }),
      hysteresis: Number(draft.hysteresis),
      consecutive: Number(draft.consecutive),
    };
    const invalid =
      !validLiveThreshold(rule) ||
      Object.values(draft).some((value) => !value.trim());
    return {
      rule,
      invalid,
      recovery: invalid ? undefined : liveRecoveryBoundary(rule),
    };
  }, [enabled, selected, below, draft]);
  const samples = Number(draft.consecutive);
  const invalidInputs = {
    limit:
      limitEdited &&
      (!draft.limit.trim() || !Number.isFinite(Number(draft.limit))),
    hysteresis:
      !draft.hysteresis.trim() ||
      !Number.isFinite(Number(draft.hysteresis)) ||
      Number(draft.hysteresis) < 0,
    consecutive: !Number.isInteger(samples) || samples < 1 || samples > 10000,
  };
  const showError =
    invalid &&
    (limitEdited ||
      !rule?.field ||
      invalidInputs.hysteresis ||
      invalidInputs.consecutive);
  const errors = {
    limit: "workbench.alarm.invalidLimit",
    hysteresis: "workbench.alarm.invalidHysteresis",
    consecutive: "workbench.alarm.invalidSamples",
  } as const;
  const unit = channels.find((channel) => channel.id === rule?.field)?.unit;
  const controls = rule && (
    <>
      <label className="flex w-fit items-center gap-2">
        <Checkbox
          checked={below}
          disabled={running}
          onCheckedChange={(value) => {
            continuous?.onEdit();
            setBelow(value === true);
          }}
        />
        {t("workbench.alarm.below")}
      </label>
      <div className="grid min-w-0 gap-2 @sm:grid-cols-2 @2xl:grid-cols-4">
        <div className="grid min-w-0 gap-1">
          <label htmlFor={id}>{t("workbench.alarm.field")}</label>
          <OptionsSelect
            id={id}
            multiline
            placeholder="—"
            aria-invalid={!rule.field}
            aria-describedby={!rule.field ? id + "-error" : undefined}
            options={fields.map((name) => ({ value: name, label: name }))}
            value={rule.field}
            onValueChange={(value) => {
              if (!value || value === field) return;
              continuous?.onEdit();
              setField(value);
              setLimitEdited(false);
              setDraft({
                limit: "",
                hysteresis: "0",
                consecutive: draft.consecutive,
              });
            }}
            disabled={running || !fields.length}
          />
        </div>
        {(["limit", "hysteresis", "consecutive"] as const).map((key) => (
          <div className="grid min-w-0 content-start gap-1" key={key}>
            <label htmlFor={id + "-" + key}>
              {key === "limit"
                ? continuous
                  ? t("monitor.limit")
                  : t(below ? "workbench.alarm.low" : "workbench.alarm.high")
                : t(`workbench.alarm.${key}`)}
              {key !== "consecutive" && unit ? ` (${unit})` : null}
            </label>
            <NumericDraftInput
              id={id + "-" + key}
              disabled={running}
              aria-required={key === "limit" || undefined}
              placeholder={
                key === "limit" ? t("workbench.alarm.enterLimit") : undefined
              }
              aria-invalid={(showError && invalidInputs[key]) || undefined}
              aria-describedby={
                showError && invalidInputs[key]
                  ? id + "-" + key + "-error"
                  : undefined
              }
              step={key === "consecutive" ? 1 : "any"}
              min={key === "limit" ? undefined : key === "hysteresis" ? 0 : 1}
              max={key === "consecutive" ? 10000 : undefined}
              value={draft[key]}
              onValueChange={(value) => {
                continuous?.onEdit();
                if (key === "limit") setLimitEdited(true);
                setDraft({ ...draft, [key]: value });
              }}
            />
            {showError && invalidInputs[key] && (
              <p
                id={id + "-" + key + "-error"}
                role="alert"
                className="text-destructive wrap-anywhere"
              >
                {t(errors[key])}
              </p>
            )}
          </div>
        ))}
      </div>
      {(!continuous || recovery) && (
        <p className="text-muted-foreground wrap-anywhere">
          {continuous ? (
            <>
              {t("workbench.alarm.active")} {below ? "≤" : "≥"} {draft.limit}
              {unit ? " " + unit : ""} ·
            </>
          ) : (
            t(below ? "workbench.alarm.lowHint" : "workbench.alarm.hint")
          )}{" "}
          {recovery && (
            <span className="inline-block max-w-full font-medium text-foreground">
              {t("workbench.alarm.recoveryBoundary", {
                comparison: recovery.comparison,
                value: String(recovery.value) + (unit ? " " + unit : ""),
              })}
            </span>
          )}
        </p>
      )}
      {showError &&
        (!rule.field || !Object.values(invalidInputs).some(Boolean)) && (
          <p id={id + "-error"} role="alert" className="text-destructive">
            {field && !rule.field
              ? t("workbench.alarm.missingField", { field })
              : t("workbench.alarm.invalid")}
          </p>
        )}
    </>
  );
  return { rule, invalid, controls, selectDefault };
}
