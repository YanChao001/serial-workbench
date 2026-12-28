import { useMemo, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogCancel,
} from "@/components/ui/dialog";
import { useI18n } from "@/providers/i18n";
import {
  parseModbusServerModel,
  modbusServerLimits,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-server";
import { NumericDraftInput } from "./numeric-draft-input";
import { wordText } from "./modbus-register-model";
import { StructuredFieldTable } from "./structured-field-table";

type Model = ReturnType<typeof parseModbusServerModel>;
const tables = [
  "holdingRegisters",
  "inputRegisters",
  "coils",
  "discreteInputs",
] as const;
type Area = (typeof tables)[number];
const pageSize = 32;

function initialModel(text: string) {
  if (!text.trim() || text.length > modbusServerLimits.definition) return;
  try {
    const input: unknown = JSON.parse(text);
    return parseModbusServerModel(input);
  } catch {
    // 未完成的 JSON 由原编辑器校验，不显示上一次的地址和值。
    return;
  }
}

function NewServerRange({
  disabled,
  onDefinition,
}: {
  disabled: boolean;
  onDefinition: (value: string) => void;
}) {
  const { t } = useI18n();
  const [area, setArea] = useState<Area>("holdingRegisters");
  const [unit, setUnit] = useState("1");
  const [start, setStart] = useState("0");
  const [count, setCount] = useState("16");
  const fields = [
    { key: "unit", value: unit, set: setUnit, min: 0, max: 255 },
    { key: "address", value: start, set: setStart, min: 0, max: 65535 },
    {
      key: "count",
      value: count,
      set: setCount,
      min: 1,
      max:
        /^\d{1,5}$/.test(start) && Number(start) <= 65535
          ? Math.min(modbusServerLimits.cells, 65536 - Number(start))
          : modbusServerLimits.cells,
    },
  ] as const;
  const valid = ({ value, min, max }: (typeof fields)[number]) =>
    /^\d{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max;
  const ready = fields.every(valid);
  return (
    <div className="modbus-grid">
      <fieldset disabled={disabled} className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">
          {t("workbench.modbusServer.map")}
        </legend>
        <OptionsSelect<Area>
          value={area}
          label={t("workbench.registers.table")}
          onValueChange={setArea}
          options={tables.map((value) => ({
            value,
            label: t(`workbench.modbusServer.area.${value}`),
          }))}
        />
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,7rem),1fr))]">
          {fields.map((field) => (
            <label key={field.key} className="grid content-end gap-1 text-xs">
              {t(`workbench.registers.${field.key}`)}
              <NumericDraftInput
                min={field.min}
                max={field.max}
                value={field.value}
                step={1}
                onValueChange={field.set}
                aria-invalid={!valid(field) || undefined}
              />
            </label>
          ))}
        </div>
        {ready ? (
          <p className="text-xs tabular-nums text-muted-foreground">
            PDU {Number(start)} – {Number(start) + Number(count) - 1}
          </p>
        ) : (
          <p role="status" className="text-xs text-destructive">
            {t("workbench.modbusServer.invalidRange")}
          </p>
        )}
        <Button
          type="button"
          size="sm"
          disabled={!ready}
          onKeyDown={guardControlActivation}
          onClick={() => {
            if (!ready || disabled) return;
            const values = Array<number | boolean>(Number(count)).fill(
              area === "coils" || area === "discreteInputs" ? false : 0,
            );
            onDefinition(
              JSON.stringify(
                {
                  unitId: Number(unit),
                  tables: { [area]: [{ start: Number(start), values }] },
                },
                null,
                2,
              ),
            );
          }}
        >
          {t("workbench.modbusServer.create")}
        </Button>
      </fieldset>
    </div>
  );
}

export function ModbusServerTable({
  definition,
  current,
  disabled,
  onDefinition,
}: {
  definition: string;
  current?: Model;
  disabled: boolean;
  onDefinition: (value: string) => void;
}) {
  const { t } = useI18n();
  const parsed = useMemo(
    () => current ?? initialModel(definition),
    [current, definition],
  );
  const [area, setArea] = useState<Area>("holdingRegisters");
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<{
    source: Model;
    area: Area;
    address: number;
    value: string;
  }>();
  const available = tables.filter((key) => parsed?.tables[key].length);
  const table = available.includes(area) ? area : available[0];
  if (
    edit &&
    (disabled || edit.source !== parsed || current || edit.area !== table)
  )
    setEdit(undefined);
  const cells = useMemo(
    () =>
      table && parsed
        ? parsed.tables[table].flatMap((block) =>
            block.values.map((value, i) => ({
              address: block.start + i,
              value,
            })),
          )
        : [],
    [parsed, table],
  );
  if (!definition.trim() && !current)
    return <NewServerRange disabled={disabled} onDefinition={onDefinition} />;
  if (!parsed || !table)
    return (
      <p className="text-xs text-muted-foreground">
        {t("workbench.modbusServer.noTable")}
      </p>
    );
  const pages = Math.ceil(cells.length / pageSize);
  const first = Math.min(page, pages - 1) * pageSize;
  const bit = table === "coils" || table === "discreteInputs";
  const valid =
    edit &&
    /^\d{1,5}$/.test(edit.value) &&
    Number(edit.value) <= (bit ? 1 : 65535);
  const title = t(
    current
      ? "workbench.modbusServer.runningValues"
      : "workbench.modbusServer.initialValues",
  );
  return (
    <div className="modbus-grid">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">
          {title} · {t("workbench.registers.unit")} {parsed.unitId}
        </strong>
        <OptionsSelect
          label={t("workbench.modbusServer.map")}
          value={table}
          onValueChange={(key) => {
            setArea(key);
            setPage(0);
          }}
          options={available.map((value) => ({
            value,
            label: t(`workbench.modbusServer.area.${value}`),
          }))}
        />
        {pages > 1 && (
          <OptionsSelect
            label={t("workbench.registers.address")}
            value={String(first)}
            onValueChange={(value) => setPage(Number(value) / pageSize)}
            options={Array.from({ length: pages }, (_, index) => {
              const start = index * pageSize;
              return {
                value: String(start),
                label:
                  cells[start]!.address +
                  " – " +
                  cells[Math.min(start + pageSize, cells.length) - 1]!.address,
              };
            })}
          />
        )}
      </div>
      <StructuredFieldTable
        caption={t("workbench.modbusServer.map")}
        showUnit={false}
        showQuality={false}
        nameLabel={t("workbench.registers.address")}
        detailsLabel={bit ? undefined : "HEX"}
        actions={!current}
        rows={cells
          .slice(first, first + pageSize)
          .map(({ address, value }) => ({
            id: String(address),
            name: String(address),
            value: String(Number(value)),
            details: bit ? String(Number(value)) : wordText(Number(value)),
            quality: title,
            action: !current ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                onKeyDown={guardControlActivation}
                aria-label={t("workbench.modbusServer.edit", {
                  address: String(address),
                })}
                onClick={() =>
                  setEdit({
                    source: parsed,
                    area: table,
                    address,
                    value: String(Number(value)),
                  })
                }
              >
                {t("workbench.modbusServer.editCell")}
              </Button>
            ) : undefined,
          }))}
      />
      {edit && !current && edit.source === parsed && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setEdit(undefined);
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            onKeyDownCapture={guardControlActivation}
          >
            <DialogHeader>
              <DialogTitle>
                {t("workbench.modbusServer.edit", {
                  address: String(edit.address),
                })}{" "}
                · {t(`workbench.modbusServer.area.${table}`)}
              </DialogTitle>
            </DialogHeader>
            <label className="grid gap-1">
              {t("workbench.fields.value")} (0 – {bit ? 1 : 65535})
              <NumericDraftInput
                min={0}
                max={bit ? 1 : 65535}
                step={1}
                value={edit.value}
                aria-invalid={!valid}
                onValueChange={(value) => setEdit({ ...edit, value })}
              />
            </label>
            <DialogFooter>
              <DialogCancel>{t("common.cancel")}</DialogCancel>
              <Button
                type="button"
                disabled={!valid || disabled}
                onClick={() => {
                  if (!valid || disabled) return;
                  const rows = parsed.tables[table].map((block) => ({
                    ...block,
                    values: block.values.map((value, i) =>
                      block.start + i === edit.address
                        ? bit
                          ? Boolean(Number(edit.value))
                          : Number(edit.value)
                        : value,
                    ),
                  }));
                  const next = {
                    ...parsed,
                    tables: { ...parsed.tables, [table]: rows },
                  };
                  const compact = JSON.stringify(next);
                  const formatted = JSON.stringify(next, null, 2);
                  onDefinition(
                    formatted.length <= modbusServerLimits.definition
                      ? formatted
                      : compact,
                  );
                  setEdit(undefined);
                }}
              >
                {t("workbench.modbusServer.apply")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
