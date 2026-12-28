import { useRef, type RefObject, type ReactNode } from "react";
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

import type { ModbusTransactionAccess } from "./modbus-transaction";
import type { ModbusTransport } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import type { ModbusUnitRouting } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";

export function ModbusWriteDestination({
  access,
  transport,
  unit,
}: {
  access: Pick<ModbusTransactionAccess, "sourceName" | "target">;
  transport: ModbusTransport;
  unit: number | undefined;
}) {
  const { t } = useI18n();
  const { sourceName, target } = access;
  return t("workbench.registers.destination", {
    device: sourceName ?? target.sessionId ?? target.id,
    transport: transport.toUpperCase(),
    unit: unit ?? "—",
  });
}

export function ModbusWriteReview({
  access,
  transport,
  routing,
  unit,
  title,
  confirmLabel,
  broadcast = false,
  trigger,
  onCancel,
  onConfirm,
  children,
}: {
  access: Pick<ModbusTransactionAccess, "sourceName" | "target">;
  transport: ModbusTransport;
  routing: ModbusUnitRouting;
  unit: number;
  confirmLabel?: string;
  title: string;
  broadcast?: boolean;
  trigger: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const { target } = access;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        initialFocusRef={cancelButton}
        returnFocusRef={trigger}
        showCloseButton={false}
        {...confirmationKeys(false, onCancel)}
        onKeyDownCapture={guardControlActivation}
        className="grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            <ModbusWriteDestination
              access={access}
              transport={transport}
              unit={unit}
            />
            {broadcast && (
              <strong className="mt-1 block text-destructive">
                {t("workbench.timeline.broadcastWarning")}
              </strong>
            )}
          </DialogDescription>
        </DialogHeader>
        <dl
          tabIndex={0}
          aria-label={title}
          className="outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring grid min-h-0 min-w-0 content-start overflow-y-auto grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm tabular-nums wrap-anywhere [&>dt]:text-muted-foreground"
        >
          <dt>{t("workbench.sessionLabel")}</dt>
          <dd>
            {target.hostId} / {target.sessionId ?? target.id} ·{" "}
            {t("workbench.registers.epoch", {
              epoch: target.sessionEpoch ?? "—",
            })}
          </dd>
          {transport === "tcp" && (
            <>
              <dt>{t("workbench.modbus.routing")}</dt>
              <dd>
                {t(
                  routing === "gateway"
                    ? "workbench.modbus.gateway"
                    : "workbench.modbus.direct",
                )}
              </dd>
            </>
          )}
          {children}
        </dl>
        <DialogFooter>
          <DialogCancel ref={cancelButton}>{t("common.cancel")}</DialogCancel>
          <Button
            type="button"
            variant={broadcast ? "destructive" : "default"}
            onClick={onConfirm}
          >
            {confirmLabel ??
              t(
                broadcast
                  ? "workbench.timeline.confirmBroadcast"
                  : "workbench.registers.confirm",
              )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
