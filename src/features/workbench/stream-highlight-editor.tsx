import { lazy, Suspense, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { HighlightRuleProps } from "./highlight-rule-controls";
import { hasVisibleHighlightStyle } from "./stream-highlight";
import { renderStreamHighlights } from "./stream-highlight-text";
import { useStreamHighlights } from "./use-stream-highlights";

const HighlightRuleControls = lazy(() =>
  import("./highlight-rule-controls").catch(() => ({
    default: ({ labels }: HighlightRuleProps) => (
      <p role="alert">{labels.highlightLoadFailed}</p>
    ),
  })),
);

type Props = HighlightRuleProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus: () => void;
  failed?: "timeout" | "worker";
  limited?: boolean;
};

export function StreamHighlightEditor({
  open,
  onOpenChange,
  restoreFocus,
  ...editor
}: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogTitle>{editor.labels.highlightRules}</DialogTitle>
        <DialogDescription>{editor.labels.highlightHelp}</DialogDescription>
        <HighlightForm {...editor} />
      </DialogContent>
    </Dialog>
  );
}

function HighlightForm({
  rules,
  onRulesChange,
  invalid: streamInvalid,
  failed,
  limited,
  labels,
}: Omit<Props, "open" | "onOpenChange" | "restoreFocus">) {
  const [sample, setSample] = useState("RX ERROR code=42");
  const texts = useMemo(() => [sample], [sample]);
  const preview = useStreamHighlights(
    rules,
    texts,
    rules.some(hasVisibleHighlightStyle),
  );
  const invalid = preview?.invalid ?? streamInvalid;
  const failure = failed ?? preview?.failed;
  const notice =
    failure === "timeout"
      ? labels.highlightTimeout
      : failure
        ? labels.highlightFailed
        : limited
          ? labels.highlightLimit
          : undefined;

  return (
    <>
      <div className="grid min-w-0 gap-1.5">
        <label className="flex items-center gap-2">
          <span className="shrink-0">{labels.highlightSample}</span>
          <Input
            className="min-w-0 flex-1 font-mono"
            maxLength={256}
            value={sample}
            onChange={(event) => setSample(event.target.value)}
            spellCheck={false}
          />
        </label>
        <output
          aria-label={labels.highlightPreview}
          className="min-h-7 rounded-sm bg-muted px-2 py-1 font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
        >
          {renderStreamHighlights(
            sample,
            preview?.rows.get(sample)?.ranges,
            rules,
          )}
        </output>
      </div>
      {notice && <p role="status">{notice}</p>}
      <Suspense fallback={<p role="status">{labels.loading}</p>}>
        <HighlightRuleControls
          rules={rules}
          onRulesChange={onRulesChange}
          invalid={invalid}
          labels={labels}
        />
      </Suspense>
    </>
  );
}
