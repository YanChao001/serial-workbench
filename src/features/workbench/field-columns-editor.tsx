import { useId } from "react";
import type { WorkspaceDocument } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SingleTokenInput } from "./single-token-input";
import { useI18n } from "@/providers/i18n";

type Layout = WorkspaceDocument["layout"];
type Columns = NonNullable<Layout["fieldColumns"]>;
const widths = [
  ["nameWidth", "workbench.fields.name"],
  ["valueWidth", "workbench.fields.value"],
  ["unitWidth", "workbench.fieldTable.unit"],
  ["qualityWidth", "workbench.fieldTable.quality"],
  ["detailsWidth", "workbench.columns.details"],
] as const;
const visibility = [
  ["hideUnit", "workbench.columns.showUnit"],
  ["hideDetails", "workbench.columns.showDetails"],
] as const;
type WidthKey = (typeof widths)[number][0];
export type InvalidWidths = Partial<Record<WidthKey, string>>;

export function FieldColumnsEditor({
  layout,
  invalid,
  disabled,
  onInvalid,
  onChange,
}: {
  layout: Layout;
  invalid: InvalidWidths;
  disabled: boolean;
  onInvalid: (invalid: InvalidWidths) => void;
  onChange: (layout: Layout) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { fieldColumns, ...rest } = layout;
  const hasErrors = Object.keys(invalid).length > 0;

  function update(next: Columns) {
    onChange(Object.keys(next).length ? { ...rest, fieldColumns: next } : rest);
  }
  function setWidth(key: WidthKey, raw: string) {
    const width = Number(raw);
    if (raw && (!/^\d+$/.test(raw) || width < 64 || width > 640)) {
      // 暂存未完成的输入，工作区草稿只接收有效尺寸。
      onInvalid({ ...invalid, [key]: raw });
      return;
    }
    const remaining = { ...invalid };
    delete remaining[key];
    onInvalid(remaining);
    const next: Columns = { ...fieldColumns };
    if (raw) next[key] = width;
    else delete next[key];
    update(next);
  }

  return (
    <details className="min-w-0 rounded-sm border p-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("workbench.columns.title")}
        {hasErrors && (
          <span role="alert" className="ms-2 text-xs text-destructive">
            {t("workbench.columns.error")}
          </span>
        )}
      </summary>
      <p id={id} className="my-2 text-xs text-muted-foreground">
        {t("workbench.columns.hint")}
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-2">
        {widths.map(([key, label]) => (
          <label key={key} className="grid min-w-0 gap-1">
            {t(label)}
            <SingleTokenInput
              aria-label={t("workbench.columns.width", { column: t(label) })}
              aria-describedby={id}
              aria-invalid={invalid[key] !== undefined}
              inputMode="numeric"
              placeholder={t("workbench.columns.auto")}
              disabled={disabled}
              value={invalid[key] ?? fieldColumns?.[key] ?? ""}
              onValueChange={(nextText) => setWidth(key, nextText)}
            />
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {visibility.map(([key, label]) => (
          <label key={key} className="flex items-center gap-2">
            <Checkbox
              disabled={disabled}
              checked={!fieldColumns?.[key]}
              onCheckedChange={(checked) => {
                const next: Columns = { ...fieldColumns };
                if (checked) delete next[key];
                else next[key] = true;
                update(next);
              }}
            />
            {t(label)}
          </label>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || (!fieldColumns && !hasErrors)}
          onClick={() => {
            onInvalid({});
            update({});
          }}
        >
          {t("workbench.columns.reset")}
        </Button>
      </div>
    </details>
  );
}
