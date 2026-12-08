import type { ReactNode } from "react";
import type { Operation, OperationSummary } from "@serial-workbench/contracts";
import { Info } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { operationProgress, type OperationText } from "./operation-text";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function OperationDetails({
  operation,
  label,
  text,
  children,
}: {
  operation: Operation | OperationSummary;
  label: string;
  text: OperationText;
  children?: ReactNode;
}) {
  const fields = text.detailFields;
  const times = [
    [fields.accepted, operation.acceptedAt],
    [fields.started, operation.startedAt],
    [fields.finished, operation.settledAt],
  ] as const;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <WorkbenchIconButton label={label}>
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
          {times.map(
            ([title, time]) =>
              time && (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>
                    <time dateTime={time}>
                      {new Date(time).toLocaleString()}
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
