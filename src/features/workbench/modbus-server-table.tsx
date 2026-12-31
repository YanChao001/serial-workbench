import { useMemo, type RefObject, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogDescription,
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
import { ModbusValues } from "./modbus-values";
import {
  keepComposition,
  useDraftFields,
  useSingleLinePreedit,
} from "./use-draft-input";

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
  replace,
}: {
  disabled: boolean;
  replace?: { area: Area; unit: number; start: number; count: number };
  onDefinition: (value: string) => void;
}) {
  const { t } = useI18n();
  const [area, setArea] = useState<Area>(replace?.area ?? "holdingRegisters");
  const [draft, setDraft] = useState(() => ({
    unit: String(replace?.unit ?? 1),
    address: String(replace?.start ?? 0),
    count: String(replace?.count ?? 16),
  }));
  const { unit, address: start, count } = draft;
  const { field, composing, protect } = useDraftFields(draft, (key, value) =>
    setDraft((old) => ({ ...old, [key]: value })),
  );
  const fields = [
    { key: "unit", min: 0, max: 255 },
    { key: "address", min: 0, max: 65535 },
    {
      key: "count",

      min: 1,
      max:
        /^\d{1,5}$/.test(start) && Number(start) <= 65535
          ? Math.min(modbusServerLimits.cells, 65536 - Number(start))
          : modbusServerLimits.cells,
    },
  ] as const;
  const valid = ({ key, min, max }: (typeof fields)[number]) => {
    const value = draft[key];
    return (
      /^\d{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max
    );
  };
  const ready = fields.every(valid);
  return (
    <>
      <fieldset
        disabled={disabled}
        className="grid min-w-0 gap-2 [&>label]:grid [&>label]:gap-1"
      >
        <legend className="sr-only">{t("workbench.modbusServer.map")}</legend>
        <OptionsSelect<Area>
          disabled={composing}
          value={area}
          label={t("workbench.registers.table")}
          onValueChange={setArea}
          options={tables.map((value) => ({
            value,
            label: t(`workbench.modbusServer.area.${value}`),
          }))}
        />
        {fields.map((item) => {
          const { onChange, ...input } = field(item.key);
          return (
            <label key={item.key}>
              {t(`workbench.registers.${item.key}`)}
              <NumericDraftInput
                {...input}
                min={item.min}
                max={item.max}
                step={1}
                onValueChange={onChange}
                aria-invalid={!valid(item) || undefined}
              />
            </label>
          );
        })}
        {!ready && (
          <p role="status" className="text-xs text-destructive">
            {t("workbench.modbusServer.invalidRange")}
          </p>
        )}
      </fieldset>
      <DialogFooter>
        {composing && <CompositionHint />}
        <DialogCancel>{t("common.cancel")}</DialogCancel>
        <Button
          type="button"
          variant={replace ? "destructive" : "default"}
          {...protect}
          disabled={disabled || composing || !ready}
          onKeyDown={guardControlActivation}
          onClick={() => {
            if (!ready || disabled || composing) return;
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
          {t(
            replace
              ? "workbench.modbusServer.replace"
              : "workbench.modbusServer.create",
          )}
        </Button>
      </DialogFooter>
    </>
  );
}

function CompositionHint() {
  const { t } = useI18n();
  return (
    <span
      role="status"
      className="self-center text-xs text-muted-foreground sm:me-auto"
    >
      {t("workbench.finishComposition")}
    </span>
  );
}

function EditServerValue({
  initial,
  bit,
  disabled,
  onApply,
}: {
  initial: string;
  bit: boolean;
  disabled: boolean;
  onApply: (value: number) => void;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  const { input, composing } = useSingleLinePreedit(value, setValue);
  const max = bit ? 1 : 65535;
  const valid = /^\d{1,5}$/.test(value) && Number(value) <= max;
  const ready = valid && !disabled && !composing;
  return (
    <>
      <label className="grid gap-1">
        {t("workbench.fields.value")} (0 – {max})
        <NumericDraftInput
          {...input}
          min={0}
          max={max}
          step={1}
          aria-invalid={!valid}
        />
      </label>
      <DialogFooter>
        {composing && <CompositionHint />}
        <DialogCancel>{t("common.cancel")}</DialogCancel>
        <Button
          type="button"
          {...(composing && keepComposition)}
          disabled={!ready}
          onClick={() => {
            if (ready) onApply(Number(value));
          }}
        >
          {t("workbench.modbusServer.apply")}
        </Button>
      </DialogFooter>
    </>
  );
}

export function ModbusServerTable({
  definition,
  current,
  disabled,
  onDefinition,
  rebuild,
}: {
  definition: string;
  current?: Model;
  disabled: boolean;
  rebuild: RefObject<HTMLButtonElement | null>;
  onDefinition: (value: string) => void;
}) {
  const { t } = useI18n();
  const parsed = useMemo(
    () => current ?? initialModel(definition),
    [current, definition],
  );
  const [area, setArea] = useState<Area>("holdingRegisters");
  const [page, setPage] = useState(0);
  const [replacement, setReplacement] = useState<Model>();
  if (replacement && (replacement !== parsed || disabled))
    setReplacement(undefined);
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
    return (
      <div className="modbus-grid">
        <Dialog>
          <DialogTrigger asChild>
            <Button
              className="justify-self-start"
              size="sm"
              disabled={disabled}
              onKeyDown={guardControlActivation}
            >
              {t("workbench.modbusServer.create")}
            </Button>
          </DialogTrigger>
          <DialogContent
            returnFocusRef={rebuild}
            onKeyDownCapture={guardControlActivation}
          >
            <DialogHeader>
              <DialogTitle>{t("workbench.modbusServer.create")}</DialogTitle>
            </DialogHeader>
            <NewServerRange disabled={disabled} onDefinition={onDefinition} />
          </DialogContent>
        </Dialog>
        <span className="text-xs text-muted-foreground">
          {t("workbench.registers.preview")} ·{" "}
          {t("workbench.modbusServer.area.holdingRegisters")}
        </span>
        <ModbusValues
          caption={t("workbench.registers.preview")}
          readings={Array.from({ length: 16 }, (_, i) => ({
            address: String(i),
            value: "—",
            hex: "—",
          }))}
        />
      </div>
    );
  if (!parsed || !table)
    return (
      <p className="text-xs text-muted-foreground">
        {t("workbench.modbusServer.noTable")}
      </p>
    );
  const pages = Math.ceil(cells.length / pageSize);
  const first = Math.min(page, pages - 1) * pageSize;
  const bit = table === "coils" || table === "discreteInputs";
  const title = t(
    current
      ? "workbench.modbusServer.runningValues"
      : "workbench.modbusServer.initialValues",
  );
  return (
    <div className="modbus-grid">
      {replacement && replacement === parsed && !disabled && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReplacement(undefined);
          }}
        >
          <DialogContent
            returnFocusRef={rebuild}
            onKeyDownCapture={guardControlActivation}
          >
            <DialogHeader>
              <DialogTitle>{t("workbench.modbusServer.rebuild")}</DialogTitle>
              <DialogDescription>
                {t("workbench.modbusServer.replaceHint")}
              </DialogDescription>
            </DialogHeader>
            <NewServerRange
              disabled={disabled}
              replace={{
                area: table,
                unit: parsed.unitId,
                start: cells[0]!.address,
                count: cells.length,
              }}
              onDefinition={(next) => {
                setPage(0);
                setReplacement(undefined);
                onDefinition(next);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
      <div className="modbus-range flex flex-wrap items-center gap-2">
        <strong className="text-xs">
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
        <Button
          ref={rebuild}
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onKeyDown={guardControlActivation}
          onClick={() => setReplacement(parsed)}
        >
          {t("workbench.modbusServer.rebuild")}
        </Button>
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
      <ModbusValues
        caption={t("workbench.modbusServer.map")}
        disabled={disabled}
        readings={cells
          .slice(first, first + pageSize)
          .map(({ address, value }) => ({
            address: String(address),
            value: String(Number(value)),
            hex: bit ? undefined : wordText(Number(value)),
            editLabel: current
              ? undefined
              : t("workbench.modbusServer.edit", { address: String(address) }),
          }))}
        onEdit={(key) => {
          const cell = cells.find((c) => String(c.address) === key);
          if (!cell || current || disabled) return;
          setEdit({
            source: parsed,
            area: table,
            address: cell.address,
            value: String(Number(cell.value)),
          });
        }}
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
            <EditServerValue
              initial={edit.value}
              disabled={disabled}
              bit={bit}
              onApply={(confirmed) => {
                const rows = parsed.tables[table].map((block) => ({
                  ...block,
                  values: block.values.map((value, i) =>
                    block.start + i === edit.address
                      ? bit
                        ? Boolean(confirmed)
                        : confirmed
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
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
