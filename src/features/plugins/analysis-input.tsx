import type { Ref } from "react";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/providers/i18n";

export const maxGridLength = 524288;

export function AnalysisInput({
  id,
  editor,
  value,
  disabled,
  invalid,
  limit,
  onValueChange,
}: {
  id: string;
  editor: Ref<HTMLTextAreaElement>;
  value: string;
  disabled: boolean;
  invalid: boolean;
  limit: number;
  onValueChange: (text: string) => void;
}) {
  const { t } = useI18n();
  const tooLong = value.length > limit;
  const problem = tooLong || invalid;
  return (
    <>
      <Textarea
        ref={editor}
        id={id + "-input"}
        className="min-h-32 min-w-0 font-mono text-xs"
        spellCheck={false}
        aria-invalid={problem || undefined}
        aria-describedby={id + "-help" + (problem ? " " + id + "-invalid" : "")}
        value={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.currentTarget.value)}
      />
      {problem && (
        <p role="alert" id={id + "-invalid"} className="text-destructive">
          {tooLong
            ? t("plugins.analysis.limit", { limit })
            : t("plugins.xy.invalid")}
        </p>
      )}
    </>
  );
}
