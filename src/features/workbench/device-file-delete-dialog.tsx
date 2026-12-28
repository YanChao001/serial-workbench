import { useId, useRef, useState } from "react";
import { GuardedActionButton } from "./guarded-action-button";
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
  if (!available && (confirmedPath || ready || rejected)) {
    setRejected(false);
    setConfirmedPath("");
    setReady(false);
  }
  const canDelete = available && confirmedPath === path && ready;
  const pathError = rejected
    ? t("workbench.deviceFiles.rejectedPath")
    : ready && confirmedPath && confirmedPath !== path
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
          <label htmlFor={field}>{t("workbench.deviceFiles.deletePath")}</label>
          <SingleLineDraftInput
            type="text"
            className="font-mono"
            aria-invalid={!!pathError || undefined}
            aria-describedby={pathError ? field + "-error" : undefined}
            id={field}
            ref={input}
            autoComplete="off"
            spellCheck={false}
            disabled={!available}
            value={confirmedPath}
            onValueChange={(value) => {
              setConfirmedPath(value);
              setRejected(false);
            }}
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
        >
          <Checkbox
            id={field + "-ready"}
            disabled={!available || rejected}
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
            onClick={() => onDelete(confirmedPath)}
          >
            {t("workbench.deviceFiles.deleteConfirm")}
          </GuardedActionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
