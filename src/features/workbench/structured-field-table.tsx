import { memo, useContext, type ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useI18n } from "@/providers/i18n";
import { FieldColumnsContext } from "./field-columns";

export type StructuredFieldRow = {
  id: string;
  name: string;
  value: ReactNode;
  unit?: string;
  quality: string;
  details?: string;
  action?: ReactNode;
};

type Column = {
  key: Exclude<keyof StructuredFieldRow, "id">;
  label: string;
  width?: number;
  cellClass?: string;
};

export const StructuredFieldTable = memo(function StructuredFieldTable({
  caption,
  nameLabel,
  detailsLabel,
  actions,
  showUnit = true,
  showQuality = true,
  selectedId,
  rows,
}: {
  caption: string;
  nameLabel?: string;
  detailsLabel?: string;
  actions?: boolean;
  showUnit?: boolean;
  showQuality?: boolean;
  selectedId?: string;
  rows: readonly StructuredFieldRow[];
}) {
  const { t } = useI18n();
  const layout = useContext(FieldColumnsContext);
  const columns: Column[] = [
    {
      key: "name",
      label: nameLabel ?? t("workbench.fields.name"),
      width: layout?.nameWidth,
      cellClass: "h-auto whitespace-normal wrap-anywhere text-start",
    },
    {
      key: "value",
      label: t("workbench.fields.value"),
      width: layout?.valueWidth,
      cellClass: "whitespace-normal wrap-anywhere font-mono tabular-nums",
    },
  ];
  if (showUnit && !layout?.hideUnit)
    columns.push({
      key: "unit",
      label: t("workbench.fieldTable.unit"),
      width: layout?.unitWidth,
    });
  if (showQuality)
    columns.push({
      key: "quality",
      label: t("workbench.fieldTable.quality"),
      width: layout?.qualityWidth,
      cellClass: "whitespace-normal",
    });
  if (detailsLabel !== undefined && !layout?.hideDetails)
    columns.push({
      key: "details",
      label: detailsLabel,
      width: layout?.detailsWidth,
      cellClass: "font-mono",
    });
  if (actions)
    columns.push({ key: "action", label: t("workbench.fieldTable.actions") });

  // 仅自动列分配剩余空间。全部定宽时不让表格拉伸到容器宽度。
  const width = columns.every((column) => column.width !== undefined)
    ? columns.reduce((sum, column) => sum + (column.width ?? 0), 0)
    : undefined;
  return (
    <Table
      containerProps={{
        role: "region",
        "aria-label": caption,
        tabIndex: 0,
        className:
          "max-h-72 overflow-auto rounded-sm focus-visible:outline-2 focus-visible:outline-ring",
      }}
      className="border-collapse text-start"
      style={width ? { width, tableLayout: "fixed" } : undefined}
    >
      <TableCaption className="sr-only">{caption}</TableCaption>
      <TableHeader className="sticky top-0 bg-card text-muted-foreground">
        <TableRow>
          {columns.map(({ key, label, width }) => (
            <TableHead
              key={key}
              scope="col"
              className={
                "h-auto px-2 py-1 text-start" +
                (width ? " whitespace-normal wrap-anywhere" : "")
              }
              style={width ? { width, minWidth: width } : undefined}
            >
              {label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow
            key={row.id}
            aria-current={row.id === selectedId || undefined}
          >
            {columns.map(({ key, cellClass, width }) => {
              const Cell = key === "name" ? TableHead : TableCell;
              return (
                <Cell
                  key={key}
                  scope={key === "name" ? "row" : undefined}
                  className={
                    "px-2 py-1 align-top " +
                    (cellClass ?? "") +
                    (width ? " whitespace-normal wrap-anywhere" : "")
                  }
                >
                  {key === "unit" ? (row.unit ?? "—") : row[key]}
                </Cell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
});
