import { useRef, type RefObject } from "react";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  const cancelButton = useRef<HTMLButtonElement>(null);
  const { target, sourceName } = access;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        initialFocusRef={cancelButton}
        returnFocusRef={trigger}
        showCloseButton={false}
        {...confirmationKeys(false, cancel)}
        onKeyDownCapture={guardControlActivation}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{t("workbench.registers.review", { code })}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {t("workbench.registers.destination", {
              device: sourceName ?? target.sessionId ?? target.id,
              transport: draft.transport.toUpperCase(),
              unit,
            })}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm tabular-nums wrap-anywhere [&>dt]:text-muted-foreground">
          <dt>{t("workbench.sessionLabel")}</dt>
          <dd>
            {target.hostId} / {target.sessionId ?? target.id} ·{" "}
            {t("workbench.registers.epoch", {
              epoch: target.sessionEpoch ?? "—",
            })}
          </dd>
          {draft.transport === "tcp" && (
            <>
              <dt>{t("workbench.modbus.routing")}</dt>
              <dd>
                {t(
                  draft.routing === "gateway"
                    ? "workbench.modbus.gateway"
                    : "workbench.modbus.direct",
                )}
              </dd>
            </>
          )}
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
        </dl>
        <DialogFooter>
          <DialogCancel ref={cancelButton}>{t("common.cancel")}</DialogCancel>
          <Button type="button" onClick={confirm}>
            {t("workbench.registers.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
