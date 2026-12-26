import type { RefObject } from "react";
import { ModbusWriteReview } from "./modbus-write-review";
import { useI18n } from "@/providers/i18n";
import type { RegisterDraft } from "./modbus-register-model";
import type { ModbusTransactionAccess } from "./modbus-transaction";

export function ModbusRegisterReview({
  access,
  draft,
  unit,
  address,
  words,
  code,
  input,
  value,
  trigger,
  cancel,
  confirm,
}: {
  access: ModbusTransactionAccess;
  draft: RegisterDraft;
  unit: number;
  address: number;
  words: string;
  code: string;
  input: string;
  value: string;
  trigger: RefObject<HTMLButtonElement | null>;
  cancel: () => void;
  confirm: () => void;
}) {
  const { t } = useI18n();

  return (
    <ModbusWriteReview
      access={access}
      transport={draft.transport}
      routing={draft.routing}
      unit={unit}
      title={t("workbench.registers.review", { code })}
      trigger={trigger}
      onCancel={cancel}
      onConfirm={confirm}
    >
      <dt>{t("workbench.registers.writeAddress")}</dt>
      <dd>
        {address + Number(draft.base)} ·{" "}
        {t(
          draft.base === "0"
            ? "workbench.registers.zero"
            : "workbench.registers.one",
        )}{" "}
        · PDU {address}
      </dd>
      <dt>{t("workbench.registers.format")}</dt>
      <dd>
        {t(`workbench.registers.format.${draft.format}`)} · {draft.order}
      </dd>
      {input.trim() !== value && (
        <>
          <dt>{t("workbench.registers.entered")}</dt>
          <dd>{input}</dd>
        </>
      )}
      <dt>{t("workbench.registers.encoded")}</dt>
      <dd className="font-medium">{value}</dd>
      <dt>{t("workbench.registers.words")}</dt>
      <dd className="font-mono">{words}</dd>
    </ModbusWriteReview>
  );
}
