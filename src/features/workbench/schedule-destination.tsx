import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import type { Operation } from "@serial-workbench/contracts";
import { operationControlKey } from "@/lib/operation-cancel";
import { GuardedActionButton } from "./guarded-action-button";
import { keepComposition } from "./use-draft-input";
import { useI18n, type DictKey } from "@/providers/i18n";
import type { ScheduleAccess } from "./use-schedule-admission";

// 与 useScheduleGuard 核对相同的会话变化。它负责取消准备请求，这里处理点击前还未松开的按压。
export function ScheduleStartButton({
  access,
  actionId,
  inputs,
  restriction,
  destinationId,
  onInterrupt,
  onClick,
  disabled,
  composing = false,
  size = "sm",
  ref,
  children,
}: {
  access?: ScheduleAccess;
  actionId?: string;
  inputs: readonly unknown[];
  restriction?: DictKey;
  destinationId: string;
  onInterrupt: () => void;
  onClick: () => void;
  disabled: boolean;
  composing?: boolean;
  size?: "sm" | "default";
  ref?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  // 只跟踪用户修改的值和不可变绑定。接收游标自然推进不影响按压，按钮键不包含正文或凭据引用。
  const [draft, setDraft] = useState({ inputs, revision: 0 });
  if (
    inputs.length !== draft.inputs.length ||
    inputs.some((value, index) => !Object.is(value, draft.inputs[index]))
  ) {
    setDraft({ inputs, revision: draft.revision + 1 });
  }
  return (
    <GuardedActionButton
      size={size}
      ref={ref}
      focusTargetId={destinationId}
      onInterrupt={onInterrupt}
      scope={JSON.stringify([
        draft.revision,
        composing,
        actionId,
        restriction,
        access?.session.revision,
        access?.session.configurationRevision,
      ])}
      aria-describedby={destinationId}
      onClick={onClick}
      {...(composing && keepComposition)}
      disabled={composing || !access || !actionId || !!restriction || disabled}
    >
      {children}
    </GuardedActionButton>
  );
}

type TaskActions = {
  operation: Operation | undefined;
  statusId: string;
  destinationId: string;
  busy: boolean;
  recheck?: { label: string; onClick: () => void };
  stop?: { label: string; onClick: () => void; disabled: boolean };
};

export function ScheduleActions({
  operation,
  statusId,
  busy,
  recheck,
  stop,
  ...start
}: ComponentProps<typeof ScheduleStartButton> & TaskActions) {
  return (
    <ScheduleActionRow
      destinationId={start.destinationId}
      operation={operation}
      statusId={statusId}
      busy={busy}
      recheck={recheck}
      stop={stop}
    >
      <ScheduleStartButton {...start} disabled={busy || start.disabled} />
    </ScheduleActionRow>
  );
}

// 任务状态未明时，重查替代无法使用的启动按钮。终态已知时，可独立重读报告。
export function ScheduleActionRow({
  operation,
  statusId,
  busy,
  recheck,
  stop,
  destinationId,
  children,
}: TaskActions & { children: ReactNode }) {
  // 进度更新沿用原按钮。任务接替时撤销旧按压，将焦点交还给任务状态。
  const control = {
    scope: operation ? operationControlKey(operation) : "preparing",
    focusTargetId: statusId,
    "aria-describedby": destinationId + " " + statusId,
  };
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-end gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal">
      {(!busy || !recheck) && children}
      {recheck && (
        <GuardedActionButton
          {...control}
          size="sm"
          variant="outline"
          onClick={recheck.onClick}
        >
          {recheck.label}
        </GuardedActionButton>
      )}
      {stop && (
        <GuardedActionButton
          {...control}
          size="sm"
          variant="outline"
          disabled={stop.disabled}
          onClick={stop.onClick}
        >
          {stop.label}
        </GuardedActionButton>
      )}
    </div>
  );
}

export function ScheduleDestination({
  id,
  access,
  restriction,
  changed,
  changedMessage = "repeatSend.changed",
}: {
  id?: string;
  access?: Pick<ScheduleAccess, "target" | "port">;
  restriction?: DictKey;
  changed: boolean;
  changedMessage?: DictKey;
}) {
  const { t } = useI18n();
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = header.current;
    if (!element || !changed) return;
    const { activeElement, body } = element.ownerDocument;
    // 启动按钮禁用后可能丢失焦点；用户已移到别的控件时保留原位。
    if (
      activeElement === body ||
      activeElement?.getAttribute("role") === "dialog"
    )
      element.focus();
  }, [changed]);
  return (
    <div
      id={id}
      ref={header}
      tabIndex={-1}
      className="grid gap-1 wrap-anywhere"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">
          {access
            ? t("repeatSend.destination", {
                port: access.port,
                epoch: access.target.sessionEpoch ?? "",
              })
            : t("repeatSend.selectSession")}
        </span>
        {restriction && restriction !== "workbench.accessLost" && (
          <span className="text-sm text-muted-foreground">
            {t(restriction)}
          </span>
        )}
      </div>
      {changed && (
        <p className="text-sm" role="status">
          {t(changedMessage)}
        </p>
      )}
    </div>
  );
}
