import { useI18n } from "@/providers/i18n";
import type { FieldColumns } from "./field-columns";

export function FieldColumnsSummary({ columns }: { columns: FieldColumns }) {
  const { t } = useI18n();
  const parts: string[] = [];
  function add(label: string, width?: number, hidden?: boolean) {
    if (!hidden && width === undefined) return;
    const size = width === undefined ? "" : width + " px";
    const state = hidden ? t("workbench.columns.hidden") : "";
    parts.push([label, state, size].filter(Boolean).join(" "));
  }
  add(t("workbench.fields.name"), columns?.nameWidth);
  add(t("workbench.fields.value"), columns?.valueWidth);
  add(t("workbench.fieldTable.unit"), columns?.unitWidth, columns?.hideUnit);
  add(t("workbench.fieldTable.quality"), columns?.qualityWidth);
  add(
    t("workbench.columns.details"),
    columns?.detailsWidth,
    columns?.hideDetails,
  );
  return <span>{parts.join(" · ") || t("workbench.columns.auto")}</span>;
}
