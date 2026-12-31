import { useId, useRef, useState } from "react";
import { GuardedActionButton } from "./guarded-action-button";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";
import type { Translate } from "@/i18n/translate";

export function DeviceFileDeleteDialog({
  path,
  deviceName,
  destination,
  available,
  t,
  onClose,
  onDelete,
}: {
  path: string;
  deviceName: string;
  destination?: string;
  available: boolean;
  t: Translate;
  onClose(): void;
  onDelete(confirmedPath: string): void;
}) {
  const field = useId();
  const input = useRef<HTMLInputElement>(null);
  const [confirmedPath, setConfirmedPath] = useState("");
  const [rejected, setRejected] = useState(false);
  const [ready, setReady] = useState(false);
  const draft = useSingleLinePreedit(confirmedPath, (value) => {
    setConfirmedPath(value);
    setRejected(false);
  });
  if (!available && (confirmedPath || ready || rejected || draft.composing)) {
    draft.reset();
    setRejected(false);
    setConfirmedPath("");
    setReady(false);
  }
  const canDelete =
    available && !draft.composing && confirmedPath === path && ready;
  const pathError = rejected
    ? t("workbench.deviceFiles.rejectedPath")
    : ready && !draft.composing && confirmedPath && confirmedPath !== path
      ? t("workbench.deviceFiles.pathMismatch")
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={false}
        initialFocusRef={input}
      >
        <DialogHeader>
          <DialogTitle>{t("workbench.deviceFiles.deleteTitle")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {destination ??
              t("workbench.deviceFiles.deleteDevice", { device: deviceName })}
          </DialogDescription>
        </DialogHeader>
        <code className="min-w-0 select-text wrap-anywhere whitespace-break-spaces">
          {path}
        </code>
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <label htmlFor={field}>
              {t("workbench.deviceFiles.deletePath")}
            </label>
            {draft.composing && (
              <span
                className="text-xs text-muted-foreground"
                id={field + "-pending"}
              >
                {t("workbench.finishComposition")}
              </span>
            )}
          </div>
          <SingleLineDraftInput
            // 撤权后替换输入节点，隔离原输入法在恢复权限后才送达的事件。
            key={String(available)}
            type="text"
            className="font-mono"
            aria-invalid={!!pathError || undefined}
            aria-describedby={
              pathError
                ? field + "-error"
                : draft.composing
                  ? field + "-pending"
                  : undefined
            }
            id={field}
            ref={input}
            autoComplete="off"
            spellCheck={false}
            disabled={!available}
            {...draft.input}
            onRejected={() => {
              setRejected(true);
              setReady(false);
            }}
          />
          {pathError && (
            <p
              id={field + "-error"}
              role="status"
              className="text-destructive text-sm"
            >
              {pathError}
            </p>
          )}
        </div>
        <label
          htmlFor={field + "-ready"}
          className="flex min-w-0 items-start gap-2"
          {...(draft.composing && keepComposition)}
        >
          <Checkbox
            id={field + "-ready"}
            disabled={!available || rejected || draft.composing}
            checked={ready}
            onCheckedChange={(value) => setReady(value === true)}
          />
          {t("workbench.deviceFiles.deleteReady")}
        </label>
        {!available && (
          <p role="status">{t("workbench.deviceFiles.unavailable")}</p>
        )}
        <DialogFooter>
          <DialogCancel>{t("workbench.cancel")}</DialogCancel>
          <GuardedActionButton
            scope={String(canDelete)}
            variant="destructive"
            disabled={!canDelete}
            {...(draft.composing && keepComposition)}
            onClick={() => onDelete(confirmedPath)}
          >
            {t("workbench.deviceFiles.deleteConfirm")}
          </GuardedActionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
