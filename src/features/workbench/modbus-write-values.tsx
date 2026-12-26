import { useI18n } from "@/providers/i18n";
import { wordText } from "./modbus-register-model";

export function ModbusWriteValues({
  address,
  values,
  transactionId,
}: {
  address: number;
  values: readonly (number | boolean)[];
  transactionId?: number;
}) {
  const { t } = useI18n();
  const coils = typeof values[0] === "boolean";
  const group = coils ? 16 : 1;
  return (
    <>
      {transactionId !== undefined && (
        <>
          <dt>{t("workbench.timeline.transactionId")}</dt>
          <dd>{transactionId}</dd>
        </>
      )}
      <dt>{t("workbench.timeline.pduRange")}</dt>
      <dd>
        {address}
        {values.length > 1 && "–" + (address + values.length - 1)} ·{" "}
        {t(
          coils
            ? "workbench.timeline.coilCount"
            : "workbench.timeline.wordCount",
          { count: values.length },
        )}
      </dd>
      <dt className="col-span-2">
        {t(
          coils
            ? "workbench.timeline.coilValues"
            : "workbench.timeline.wordValues",
        )}
      </dt>
      <dd className="col-span-2">
        <div className="grid gap-x-3 gap-y-1 font-mono text-xs tabular-nums sm:grid-cols-2">
          {Array.from(
            { length: Math.ceil(values.length / group) },
            (_, index) => {
              const start = index * group;
              const items = values.slice(start, start + group);
              const first = address + start;
              const value = items[0]!;
              return (
                <div
                  key={first}
                  className="flex flex-wrap justify-between gap-x-2 border-b py-1"
                >
                  <span className="text-muted-foreground">
                    {first}
                    {items.length > 1 && "–" + (first + items.length - 1)}
                  </span>
                  <span>
                    {typeof value === "number"
                      ? value + " · 0x" + wordText(value)
                      : items.map(Number).join("")}
                  </span>
                </div>
              );
            },
          )}
        </div>
      </dd>
    </>
  );
}
