import type {
  ActivitySummary,
  Operation,
  OperationSummary,
} from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { WorkbenchLabels } from "./labels";
import { OperationDetails } from "./operation-details";
import {
  isBackgroundOperation,
  operationName,
  operationProgress,
} from "./operation-text";
import {
  OperationInputView,
  type OperationInputReader,
} from "./operation-input";
export function ActivityPanel({
  operations,
  observedOperations,
  activities,
  includeUnlistedOperations = false,
  mcpClient,
  canLocateQuery,
  onMcpChange,
  onLocateQuery,
  labels,
  following,
  takeover,
  onFollowChange,
  onLocate,
  readInput,
  resolveLocation,
  currentActorId,
  describeTarget,
}: {
  operations: readonly OperationSummary[];
  observedOperations?: readonly Operation[];
  activities?: readonly ActivitySummary[];
  includeUnlistedOperations?: boolean;
  mcpClient?: { actorId: string; name: string };
  canLocateQuery?: (activity: ActivitySummary) => boolean;
  onMcpChange: (value?: { actorId: string; name: string }) => void;
  onLocateQuery: (activity: ActivitySummary) => void;
  labels: WorkbenchLabels;
  following: boolean;
  takeover?: {
    label: string;
    pendingLabel: string;
    effect: string;
    start: () => void;
    state?: "pending" | "done";
    detail?: string;
  };
  onFollowChange: (value: boolean) => void;
  onLocate: (operation: OperationSummary) => void;
  readInput?: OperationInputReader;
  resolveLocation?: (
    operation: OperationSummary,
  ) => { canLocate: boolean; reason?: string } | undefined;
  currentActorId?: string;
  describeTarget?: (target: OperationSummary["target"]) => string | undefined;
}) {
  const effectId = useId();
  const feedback = useRef<HTMLDivElement>(null);
  const [showBackground, setShowBackground] = useState(false);
  const text = labels.operationText;
  const workerTasks = new Map<string, Operation>();
  for (const task of observedOperations ?? []) {
    if (task.workerObservation) workerTasks.set(task.operationId, task);
  }
  const clients = new Map<string, string>();
  if (mcpClient) clients.set(mcpClient.actorId, mcpClient.name);
  for (const activity of activities ?? []) {
    if (activity.mcpClientId)
      clients.set(activity.actorId, activity.mcpClientId);
  }
  const summarized = new Set(operations.map((item) => item.operationId));
  const observed = (activities ?? [])
    .filter(
      (activity) =>
        activity.actorId === mcpClient?.actorId &&
        (!activity.operationId ||
          (includeUnlistedOperations && !summarized.has(activity.operationId))),
    )
    .reverse();
  const scopedOperations = mcpClient
    ? operations.filter((operation) => operation.actorId === mcpClient.actorId)
    : operations;
  const visible = scopedOperations.filter(
    (operation) => showBackground || !isBackgroundOperation(operation.actionId),
  );
  function emptyMessage() {
    if (scopedOperations.length) return labels.hiddenBackgroundActivity;
    if (mcpClient) return labels.emptyClientActivity;
    return clients.size ? labels.chooseActivityClient : labels.emptyActivity;
  }
  return (
    <section
      aria-label={labels.activity}
      data-panel-id="activity"
      className="workbench-activity"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="workbench-toolbar">
        <h2 className="sr-only">{labels.activity}</h2>
        {clients.size > 0 && (
          <div className="flex min-w-0 max-w-full items-center gap-(--workbench-gap)">
            <Select
              value={mcpClient?.actorId ?? "none"}
              onValueChange={(actorId) => {
                const name = clients.get(actorId);
                onMcpChange(name ? { actorId, name } : undefined);
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={labels.mcpClient}
                className="min-w-0 max-w-full shrink [&_[data-slot=select-value]]:min-w-0"
                title={mcpClient?.name}
              >
                <SelectValue>
                  <span className="truncate">
                    {mcpClient?.name ?? labels.mcpUnbound}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{labels.mcpUnbound}</SelectItem>
                {[...clients].map(([actorId, name]) => (
                  <SelectItem key={actorId} value={actorId}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {mcpClient && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onFollowChange(!following)}
              >
                {following ? labels.pauseFollow : labels.follow}
              </Button>
            )}
          </div>
        )}
        {scopedOperations.some((operation) =>
          isBackgroundOperation(operation.actionId),
        ) && (
          <label className="workbench-inline-check">
            <input
              type="checkbox"
              checked={showBackground}
              onChange={(event) => setShowBackground(event.target.checked)}
            />
            {text.background}
          </label>
        )}
      </div>
      {takeover && (
        <div className="workbench-takeover" ref={feedback} tabIndex={-1}>
          <Button
            size="sm"
            variant="outline"
            aria-describedby={effectId}
            disabled={takeover.state === "pending"}
            onClick={() => {
              feedback.current?.focus({ preventScroll: true });
              takeover.start();
            }}
          >
            {takeover.label}
          </Button>
          {takeover.state ? (
            <p role="status" className="text-muted-foreground" id={effectId}>
              {takeover.state === "pending" ? (
                takeover.pendingLabel
              ) : (
                <>
                  <span>{labels.takeoverDone}</span>
                  <span className="block text-xs [overflow-wrap:anywhere]">
                    {takeover.detail}
                  </span>
                </>
              )}
            </p>
          ) : (
            <p className="text-muted-foreground text-xs" id={effectId}>
              {takeover.effect}
            </p>
          )}
        </div>
      )}
      {visible.length === 0 && observed.length === 0 && (
        <p className="text-muted-foreground" role="status">
          {emptyMessage()}
        </p>
      )}
      <ol>
        {observed.map((activity) => {
          const target = describeTarget?.(activity.target);
          return (
            <li key={activity.activityId}>
              <div>
                <time dateTime={activity.observedAt}>
                  {new Date(activity.observedAt).toLocaleTimeString(undefined, {
                    hourCycle: "h23",
                  })}
                </time>
                {" · "}
                {target && <>{target} · </>}
                {activity.mcpClientId}
                {" · "}
                <span className="font-medium">
                  {operationName(activity.actionId, text)}
                </span>
                {activity.observations !== "1" && (
                  <span> ×{activity.observations}</span>
                )}
              </div>
              {(canLocateQuery?.(activity) ??
                !!activity.revealTarget.sessionId) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onLocateQuery(activity)}
                >
                  {labels.locate}
                </Button>
              )}
            </li>
          );
        })}
        {visible.map((operation, index) => {
          const target = describeTarget?.(operation.target);
          const location = resolveLocation?.(operation);
          const reasonId = location?.reason
            ? effectId + "-locate-" + index
            : undefined;
          return (
            <li key={operation.operationId}>
              <div>
                <time
                  dateTime={operation.acceptedAt}
                  title={operation.acceptedAt}
                >
                  {new Date(operation.acceptedAt).toLocaleTimeString(
                    undefined,
                    {
                      hourCycle: "h23",
                    },
                  )}
                </time>{" "}
                <span>
                  {operation.actorId === currentActorId
                    ? text.thisClient
                    : (clients.get(operation.actorId) ?? text.otherClient)}
                </span>
                {" · "}
                {target && <span>{target} · </span>}
                <span className="font-medium">
                  {operationName(operation.actionId, text)}
                </span>
              </div>
              <div className="text-muted-foreground">
                {text.states[operation.state]}
                {operation.progress
                  ? ` · ${operationProgress(operation.progress, text)}`
                  : ""}
              </div>
              {operation.errorCode && (
                <p>{text.failure(operation.errorCode)}</p>
              )}
              <div className="workbench-toolbar">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={
                    !(resolveLocation
                      ? location?.canLocate
                      : operation.revealTarget.sessionId)
                  }
                  aria-describedby={reasonId}
                  aria-label={`${labels.locate} ${operation.operationId}`}
                  onClick={() => onLocate(operation)}
                >
                  {labels.locate}
                </Button>
                <OperationDetails
                  operation={operation}
                  observedOperation={workerTasks.get(operation.operationId)}
                  label={text.details}
                  text={text}
                >
                  {readInput && (
                    <OperationInputView
                      operationId={operation.operationId}
                      actionId={operation.actionId}
                      read={readInput}
                      labels={labels}
                    />
                  )}
                </OperationDetails>
              </div>
              {location?.reason && (
                <p
                  id={reasonId}
                  className="col-span-full text-xs text-muted-foreground wrap-anywhere"
                >
                  {location.reason}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
