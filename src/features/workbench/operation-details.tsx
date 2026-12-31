import type { ReactNode, Ref } from "react";
import type { Operation, OperationSummary } from "@serial-workbench/contracts";
import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { operationProgress, type OperationText } from "./operation-text";
import {
  formatByteSize,
  formatCalendarDate,
  formatSampleTime,
} from "./metric-format";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function OperationDetails({
  operation,
  observedOperation,
  triggerRef,
  describedBy,
  label,
  text,
  children,
}: {
  operation: Operation | OperationSummary;
  observedOperation?: Operation;
  triggerRef?: Ref<HTMLButtonElement>;
  describedBy?: string;
  label: string;
  text: OperationText;
  children?: ReactNode;
}) {
  const fields = text.detailFields;
  // 活动摘要不携带线程采样，只复用同一 Host、同一版本的完整任务。
  const workers =
    "workerObservation" in operation
      ? operation.workerObservation
      : observedOperation &&
          observedOperation.executionHostId === operation.executionHostId &&
          observedOperation.operationId === operation.operationId &&
          observedOperation.revision === operation.revision
        ? observedOperation.workerObservation
        : undefined;
  const sample = workers?.lastMemory;
  const times = [
    [fields.sampledAt, sample?.sampledAt],
    [fields.accepted, operation.acceptedAt],
    [fields.started, operation.startedAt],
    [fields.finished, operation.settledAt],
  ] as const;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <WorkbenchIconButton
          label={label}
          ref={triggerRef}
          aria-describedby={describedBy}
        >
          <Info aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="workbench-operation-details"
      >
        <dl className="workbench-capture-values">
          <div>
            <dt>{fields.status}</dt>
            <dd>{text.states[operation.state]}</dd>
          </div>
          {operation.progress && (
            <div>
              <dt>{fields.progress}</dt>
              <dd>{operationProgress(operation.progress, text)}</dd>
            </div>
          )}
          {workers && (
            <>
              <div>
                <dt>{fields.liveWorkers}</dt>
                <dd>{workers.liveWorkers}</dd>
              </div>
              <div>
                <dt>{fields.peakWorkers}</dt>
                <dd>{workers.peakWorkers}</dd>
              </div>
              <div>
                <dt>{fields.heapSample}</dt>
                <dd>
                  {sample
                    ? formatByteSize(sample.v8HeapUsedBytes)
                    : fields.unsampled}
                </dd>
              </div>
              {sample && (
                <div>
                  <dt>{fields.measuredWorkers}</dt>
                  <dd>{sample.measuredWorkers}</dd>
                </div>
              )}
            </>
          )}
          {times.map(
            ([title, time]) =>
              time && (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>
                    <time dateTime={time}>
                      <span className="inline-block">
                        {formatCalendarDate(new Date(time))}
                      </span>{" "}
                      <span className="inline-block">
                        {formatSampleTime(time)}
                      </span>
                    </time>
                  </dd>
                </div>
              ),
          )}
        </dl>
        {children}
      </PopoverContent>
    </Popover>
  );
}
