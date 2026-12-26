import { useRef, useState, useLayoutEffect } from "react";
import type { PurgeParams, PurgeReceipt } from "@serial-workbench/contracts";
import { confirmationKeys } from "@/commands/confirmation-keys";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogTrigger,
  DialogCancel,
} from "@/components/ui/dialog";
import type { SessionControlsLabels as Labels } from "./session-controls";

export function purgeScopeLabel(scope: PurgeParams["scope"], labels: Labels) {
  return scope === "both"
    ? labels.application + " + " + labels.driver
    : labels[scope];
}

function purgeTarget({ direction, scope }: PurgeParams, labels: Labels) {
  const lines =
    direction === "both" ? labels.rx + " + " + labels.tx : labels[direction];
  return lines + " · " + purgeScopeLabel(scope, labels);
}

export function QueuePurge({
  port,
  host,
  revision,
  params,
  disabled,
  labels,
  onConfirm,
}: {
  port: string;
  host?: string;
  revision: string;
  params: PurgeParams;
  disabled: boolean;
  labels: Labels;
  onConfirm: (trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<string>();
  const noRx = params.direction === "rx" && params.scope === "application";
  // 会话切换会卸载表单。同一会话内的改参、撤权或重新选择也会作废确认。
  const key = JSON.stringify([
    host,
    port,
    revision,
    params.direction,
    params.scope,
  ]);
  const open = review === key && !disabled && !noRx;
  useLayoutEffect(() => {
    if (!open) setReview(undefined);
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => setReview(next ? key : undefined)}
    >
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          size="sm"
          variant="outline"
          disabled={disabled || noRx}
        >
          {labels.purge}
        </Button>
      </DialogTrigger>
      {noRx && (
        <p role="status" className="text-xs text-muted-foreground">
          {labels.purgeNoRx}
        </p>
      )}
      <DialogContent
        initialFocusRef={cancel}
        returnFocusRef={trigger}
        showCloseButton={false}
        {...confirmationKeys(false, () => setReview(undefined))}
      >
        <DialogHeader>
          <DialogTitle>{labels.purgeTitle}</DialogTitle>
          <DialogDescription asChild>
            <div className="grid gap-2 text-start wrap-anywhere">
              <p className="font-medium text-foreground">
                <bdi>{port}</bdi> · <bdi>{host}</bdi>
              </p>
              <p>{purgeTarget(params, labels)}</p>
              {params.scope !== "driver" && params.direction !== "rx" && (
                <p>{labels.purgeApplication}</p>
              )}
              {params.scope !== "application" && <p>{labels.purgeDriver}</p>}
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel ref={cancel}>{labels.cancel}</DialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={!open}
            onClick={() => {
              setReview(undefined);
              onConfirm(trigger.current);
            }}
          >
            {labels.purge}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function QueuePurgeReceipt({
  receipt,
  labels,
}: {
  receipt: PurgeReceipt;
  labels: Labels;
}) {
  const { outcome, affectedOperationIds, ranges, unknownExtent } = receipt;
  return (
    <div className="space-y-1 text-xs wrap-anywhere">
      <p>
        {purgeTarget(receipt, labels)} ·{" "}
        {outcome === "completed"
          ? labels.confirmed
          : outcome === "partial"
            ? labels.partial
            : labels.unknown}
      </p>
      {unknownExtent && <p>{labels.purgeUnknownExtent}</p>}
      {affectedOperationIds.length > 0 && (
        <details>
          <summary>
            {labels.purgeAffected} ({affectedOperationIds.length})
          </summary>
          <ul>
            {affectedOperationIds.map((id) => (
              <li key={id}>
                <bdi>{id}</bdi>
              </li>
            ))}
          </ul>
        </details>
      )}
      {ranges.length > 0 && (
        <details>
          <summary>
            {labels.purgeRanges} ({ranges.length})
          </summary>
          <ul>
            {ranges.map(({ direction, start, end }, i) => (
              <li key={i}>
                {labels[direction]} [{start}, {end})
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
