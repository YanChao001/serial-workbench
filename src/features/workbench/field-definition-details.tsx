import { useState, type ReactNode } from "react";
import type { WorkspaceChartFormat } from "@serial-workbench/contracts";
import { CodeBlock } from "@/components/code-block";
import { useI18n } from "@/providers/i18n";

export function FieldDefinitionDetails({
  definition,
  format,
  summary,
  children,
}: {
  definition: string;
  format: WorkspaceChartFormat;
  summary?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <CodeDetails
      label={summary ?? t("workbench.fields.definition")}
      format={format}
      code={() => definition}
    >
      {children}
    </CodeDetails>
  );
}

export function CodeDetails({
  label,
  format,
  code,
  children,
}: {
  label: string;
  format: WorkspaceChartFormat;
  code: () => string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 text-xs wrap-anywhere"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer rounded-sm py-1 focus-visible:outline-2 focus-visible:outline-ring">
        {label} · {format.toUpperCase()}
      </summary>
      {open && (
        <>
          {children}
          <CodeBlock
            aria-label={label}
            language={format === "json" ? "json" : "text"}
            code={code()}
            dir="ltr"
            className="max-h-36 rounded-md bg-muted p-2 select-text whitespace-pre-wrap wrap-anywhere focus-visible:ring-inset [&_.code-token--property]:inline-block [&_.code-token--property]:max-w-full"
          />
        </>
      )}
    </details>
  );
}
