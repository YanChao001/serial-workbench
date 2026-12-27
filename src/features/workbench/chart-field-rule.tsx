import { useId, useMemo, useState } from "react";
import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { useI18n } from "@/providers/i18n";
import { ruleDefinitionLimit, validExactThreshold } from "./rule-definition";
import { workspaceChartSource } from "./workspace-chart-model";

export function ChartFieldRule({
  chart,
  disabled,
  onCreate,
}: {
  chart: WorkspaceChartBinding;
  disabled: boolean;
  onCreate: (draft: string) => void;
}) {
  const { t } = useI18n();
  const source = useMemo(
    () => workspaceChartSource(chart.definition, chart.format),
    [chart.definition, chart.format],
  );
  const [field, selectField] = useState(chart.fields[0]);
  const [operator, setOperator] = useState<"gte" | "lte">("gte");
  const issueId = useId();
  const [expected, setExpected] = useState("");
  const channel = source?.channels.find(({ id }) => id === field);
  if (
    !source ||
    !channel ||
    !chart.fields.every((id) =>
      source.channels.some((entry) => entry.id === id),
    )
  )
    return <p className="text-sm">{t("ruleTrigger.chartInvalid")}</p>;
  // 保留十进制原文，避免超过安全整数的阈值被浏览器舍入。
  const valid = validExactThreshold(expected);
  const message = [
    channel.id,
    operator === "gte" ? "≥" : "≤",
    expected,
    channel.unit,
  ]
    .filter(Boolean)
    .join(" ");
  const rule = valid
    ? {
        version: 1,
        startAtBoundary: true,
        observationMs: 30000,
        condition: {
          kind: "field",
          definition: source.definition,
          fieldId: channel.id,
          operator,
          expected,
          compare: "decoded",
        },
        effect: { kind: "notify", message },
      }
    : undefined;
  const formatted = rule ? JSON.stringify(rule, null, 2) : "";
  const draft =
    formatted.length > ruleDefinitionLimit ? JSON.stringify(rule) : formatted;
  const tooLong = draft.length > ruleDefinitionLimit || message.length > 256;
  return (
    <details className="min-w-0 rounded-md border p-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("ruleTrigger.chart")}
      </summary>
      <fieldset disabled={disabled} className="mt-2 grid min-w-0 gap-2">
        <p className="text-muted-foreground">
          {t("ruleTrigger.chartHint", { bytes: source.byteLength })}
        </p>
        <OptionsSelect
          label={t("ruleTrigger.chartField")}
          value={channel.id}
          options={chart.fields.map((id) => ({ label: id, value: id }))}
          onValueChange={(id) => {
            selectField(id);
            setExpected("");
          }}
        />
        <OptionsSelect<"gte" | "lte">
          label={t("ruleTrigger.chartDirection")}
          value={operator}
          onValueChange={setOperator}
          options={[
            { value: "gte", label: t("ruleTrigger.atLeast") },
            { value: "lte", label: t("ruleTrigger.atMost") },
          ]}
        />
        <label className="grid gap-1 wrap-anywhere">
          {t("ruleTrigger.chartThreshold")}
          {channel.unit ? " (" + channel.unit + ")" : ""}
          <SingleTokenInput
            value={expected}
            inputMode="decimal"
            aria-invalid={(!!expected && !valid) || undefined}
            aria-describedby={expected && !valid ? issueId : undefined}
            onValueChange={setExpected}
          />
        </label>
        {expected && !valid && (
          <p role="alert" id={issueId} className="text-destructive">
            {t("ruleTrigger.invalidThreshold")}
          </p>
        )}
        {tooLong && <p role="alert">{t("ruleTrigger.chartTooLong")}</p>}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!valid || tooLong}
          onClick={() => onCreate(draft)}
        >
          {t("ruleTrigger.createNotification")}
        </Button>
      </fieldset>
    </details>
  );
}
