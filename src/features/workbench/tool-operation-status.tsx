import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useId, useMemo, type ReactNode } from "react";
import type { OperationSummary } from "@serial-workbench/contracts";
import { nativeErrorText } from "@/lib/native-error";
import {
  operationControlKey,
  requestOperationCancel,
} from "@/lib/operation-cancel";
import { isOperationActive } from "@/lib/operation-state";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { operationDeviceLabel } from "./device-names";
import { GuardedActionButton } from "./guarded-action-button";
import { useOperationCancellation } from "./operation-actions";
import { operationText } from "./operation-text";

type TaskProps = { host: HostContextValue; operation: OperationSummary };

export function ToolOperationHistory({
  operationId,
  returnToActivity,
  children,
}: {
  operationId: string;
  returnToActivity?: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className="workbench-operation-history grid min-w-0 gap-3 py-2 text-sm wrap-anywhere"
      onKeyDownCapture={guardControlActivation}
    >
      {returnToActivity && (
        <Button
          className="justify-self-start"
          size="sm"
          variant="outline"
          onClick={returnToActivity}
        >
          {t("workbench.operation.backToActivity")}
        </Button>
      )}
      {children ?? (
        <p role="status">
          {t("workbench.operation.task")}{" "}
          <bdi className="font-mono">{operationId}</bdi> ·{" "}
          {t("workbench.operation.unavailable")}
        </p>
      )}
    </div>
  );
}

// 回执跟随实际任务，不能沿用上方草稿选择的设备、会话或代次。
export function ToolOperationStatus({
  host,
  operation,
  stopLabel,
  children,
}: TaskProps & { stopLabel?: string; children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  const { devices, sessions } = host.state;
  const label = useMemo(
    () => operationDeviceLabel(devices, sessions),
    [devices, sessions],
  );
  const text = operationText(t, () => "");
  const device = label(operation.target);
  const target =
    operation.target.kind === "device" && device
      ? device
      : text.taskTarget(operation.target, device);
  const own = operation.actorId === host.connection?.attachment.actorId;
  return (
    <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 text-sm wrap-anywhere">
      <div className="min-w-0 flex-1 basis-52">
        <p id={id} tabIndex={-1} role="status" className="font-medium">
          {children}
        </p>
        <div id={id + "-task"} className="text-muted-foreground">
          <span>
            {t("workbench.operation.task")}{" "}
            <bdi className="font-mono">{operation.operationId}</bdi>
          </span>
          {" · "}
          <span className={own ? undefined : "font-medium text-foreground"}>
            {own ? text.thisClient : text.otherClient}
          </span>
          <p>{target}</p>
        </div>
      </div>
      {stopLabel && isOperationActive(operation.state) && (
        <ToolStop
          key={operationControlKey(operation)}
          host={host}
          operation={operation}
          label={stopLabel}
          statusId={id}
        />
      )}
    </div>
  );
}

function ToolStop({
  host,
  operation,
  label,
  statusId,
}: TaskProps & { label: string; statusId: string }) {
  const { t } = useI18n();
  const { action, canCancel, request, requested, cancellable } =
    useOperationCancellation(
      {
        operation,
        watchActions: host.watchActions,
        onCancel: (_, signal) =>
          requestOperationCancel(host, operation, signal),
      },
      (reason) => nativeErrorText(reason, t),
    );
  return (
    <>
      {cancellable && (requested || action.busy) && (
        <span aria-live="polite" className="text-muted-foreground">
          {t(
            requested
              ? "workbench.operation.cancelRequested"
              : "workbench.operation.requestingStop",
          )}
        </span>
      )}
      <GuardedActionButton
        scope={String(canCancel)}
        focusTargetId={statusId}
        size="sm"
        variant="outline"
        aria-describedby={statusId + "-task " + statusId}
        disabled={!canCancel}
        onClick={request}
      >
        {label}
      </GuardedActionButton>
      {cancellable && action.error && (
        <p role="alert" className="basis-full text-destructive">
          {action.error}
        </p>
      )}
    </>
  );
}
