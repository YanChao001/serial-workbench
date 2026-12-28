import { useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { useI18n } from "@/providers/i18n";

export function CopyTextAction({
  text,
  label,
}: {
  text: string;
  label: string;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"idle" | "copying" | "copied" | "failed">(
    "idle",
  );
  const copying = phase === "copying";
  async function copy() {
    if (copying) return;
    setPhase("copying");
    try {
      await copyText(text);
      setPhase("copied");
    } catch {
      setPhase("failed");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={copying}
        aria-busy={copying}
        onKeyDownCapture={guardControlActivation}
        onClick={() => void copy()}
      >
        {label}
      </Button>
      <span role="status">
        {phase === "copied"
          ? t("common.copied")
          : phase === "failed"
            ? t("workbench.copyFailed")
            : null}
      </span>
    </div>
  );
}
