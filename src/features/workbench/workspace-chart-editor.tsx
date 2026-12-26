import { useMemo, useRef, useState } from "react";
import type { WorkspaceView } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChartEditDialog, ChartConfirmation } from "./chart-edit-dialog";
import { maxDefinitionLength } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { useI18n } from "@/providers/i18n";
import { liveChartChannelLimit } from "./live-field-chart-model";
import { DashboardEditor } from "./dashboard-editor";
import { workspaceChartFields } from "./workspace-chart-model";

export default function WorkspaceChartEditor({
  chart,
  disabled,
  onChange,
}: {
  chart: WorkspaceView["chart"];
  disabled: boolean;
  onChange: (chart: WorkspaceView["chart"]) => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const used = new Set(
    chart?.pages?.flatMap((page) => page.widgets.map((widget) => widget.field)),
  );
  const { definition, format } = chart ?? {};
  const channels = useMemo(
    () =>
      definition && format ? workspaceChartFields(definition, format) : [],
    [definition, format],
  );
  const stale = chart?.fields.some((field) => !channels.includes(field));
  function parse(source: string) {
    const json = workspaceChartFields(source, "json");
    return json.length
      ? { format: "json" as const, available: json }
      : {
          format: "yaml" as const,
          available: workspaceChartFields(source, "yaml"),
        };
  }
  function prepare(source: string) {
    if (source.length > maxDefinitionLength)
      return t("workbench.chartEditor.limit", { limit: maxDefinitionLength });
    const { available, format } = parse(source);
    if (!available.length) return t("workbench.chartEditor.invalid");
    const missing = [...used].filter((id) => !available.includes(id));
    if (missing.length)
      return t("workbench.dashboardEditor.mismatch") + " " + missing.join(", ");
    const retained = chart?.fields.filter((id) => available.includes(id));
    return () =>
      onChange({
        ...chart,
        definition: source,
        format,
        fields: retained?.length ? retained : available.slice(0, 2),
      });
  }
  const edit = t(
    chart ? "workbench.chartEditor.edit" : "workbench.chartEditor.create",
  );
  const remove = t("workbench.chartEditor.remove");
  return (
    <div className="mt-2 grid min-w-0 gap-2 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          ref={trigger}
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => setEditing(true)}
        >
          {edit}
        </Button>
        {chart && (
          <>
            <span className="text-muted-foreground">
              {chart.format.toUpperCase()} · {chart.fields.length}/
              {liveChartChannelLimit}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ms-auto"
              disabled={disabled || !!chart.pages?.length}
              onClick={() => setRemoving(true)}
            >
              {remove}
            </Button>
          </>
        )}
      </div>
      {editing && (
        <ChartEditDialog
          title={edit}
          description={t("workbench.chartEditor.paste")}
          label={t("workbench.chartEditor.source")}
          initial={definition ?? ""}
          multiline
          chart={chart}
          disabled={disabled}
          prepare={prepare}
          action={t("workbench.chartEditor.apply")}
          close={() => setEditing(false)}
          afterApply={trigger}
        />
      )}
      {removing && chart && (
        <ChartConfirmation
          chart={chart}
          title={remove}
          description={t("workbench.chartEditor.removeBody", {
            fields: chart.fields.join(", "),
          })}
          disabled={disabled || !!chart.pages?.length}
          close={() => setRemoving(false)}
          action={remove}
          apply={() => onChange(undefined)}
          afterApply={trigger}
        />
      )}
      {stale && <p role="alert">{t("workbench.chartEditor.stale")}</p>}
      {chart && (
        <>
          {!stale && (
            <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1.5">
              <legend className="mb-1">
                {t("workbench.chartEditor.channels", {
                  count: liveChartChannelLimit,
                })}
              </legend>
              {channels.map((field) => {
                const checked = chart.fields.includes(field);
                return (
                  <label
                    key={field}
                    className="flex min-w-0 items-center gap-1.5"
                  >
                    <Checkbox
                      checked={checked}
                      disabled={
                        disabled ||
                        (checked
                          ? chart.fields.length === 1 || used.has(field)
                          : chart.fields.length >= liveChartChannelLimit)
                      }
                      onCheckedChange={(next) =>
                        onChange({
                          ...chart,
                          fields:
                            next === true
                              ? [...chart.fields, field]
                              : chart.fields.filter((id) => id !== field),
                        })
                      }
                    />
                    <span className="break-all">{field}</span>
                  </label>
                );
              })}
            </fieldset>
          )}
          <DashboardEditor
            chart={chart}
            disabled={disabled}
            onChange={onChange}
          />
          {!!chart.pages?.length && (
            <p className="text-muted-foreground">
              {t("workbench.dashboardEditor.blocked")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
