import { useMemo, useState } from "react";
import type { WorkspaceView } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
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
  const [invalid, setInvalid] = useState(false);
  const [mismatch, setMismatch] = useState(false);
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
  function bind(source: string) {
    if (disabled) return;
    const json = workspaceChartFields(source, "json");
    const available = json.length ? json : workspaceChartFields(source, "yaml");
    const incompatible =
      available.length > 0 && [...used].some((id) => !available.includes(id));
    setMismatch(incompatible);
    setInvalid(!available.length);
    if (incompatible) return;
    if (!available.length) return;
    const retained = chart?.fields.filter((field) => available.includes(field));
    onChange({
      ...chart,
      definition: source,
      format: json.length ? "json" : "yaml",
      fields: retained?.length ? retained : available.slice(0, 2),
    });
  }
  return (
    <div className="mt-2 grid min-w-0 gap-2 text-xs">
      <label className="grid min-w-0 gap-1">
        {t("workbench.chartEditor.paste")}
        <Textarea
          rows={3}
          spellCheck={false}
          value={definition ?? ""}
          disabled={disabled}
          onChange={(event) => bind(event.currentTarget.value)}
          onPaste={(event) => {
            event.preventDefault();
            bind(event.clipboardData.getData("text/plain"));
          }}
        />
      </label>
      {invalid ? (
        <p role="alert">{t("workbench.chartEditor.invalid")}</p>
      ) : (
        stale && <p role="alert">{t("workbench.chartEditor.stale")}</p>
      )}
      {mismatch && (
        <p role="alert">{t("workbench.dashboardEditor.mismatch")}</p>
      )}
      {chart && (
        <>
          {!stale && (
            <fieldset className="grid min-w-0 gap-1.5">
              <legend className="mb-1">
                {chart.format.toUpperCase()} ·{" "}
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
            onChange={(next) => {
              setMismatch(false);
              onChange(next);
            }}
          />
          {!!chart.pages?.length && (
            <p className="text-muted-foreground">
              {t("workbench.dashboardEditor.blocked")}
            </p>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || !!chart.pages?.length}
            onClick={() => {
              setInvalid(false);
              onChange(undefined);
            }}
          >
            {t("workbench.chartEditor.remove")}
          </Button>
        </>
      )}
    </div>
  );
}
