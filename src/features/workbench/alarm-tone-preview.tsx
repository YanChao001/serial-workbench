import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { createAlarmTone } from "./alarm-tone";

export function AlarmTonePreview() {
  const { t } = useI18n();
  const [status, setStatus] = useState<"playing" | "ended" | "failed">();
  const cancel = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => cancel.current?.(), []);

  function preview() {
    if (cancel.current || document.hidden) return;
    setStatus("playing");
    let tone: ReturnType<typeof createAlarmTone> | undefined;
    const timeout = window.setTimeout(() => finish("failed"), 3000);
    function stop() {
      window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", hide);
      tone?.close();
      cancel.current = undefined;
    }
    function finish(next?: "ended" | "failed") {
      if (cancel.current !== stop) return;
      stop();
      setStatus(next);
    }
    function hide() {
      if (document.hidden) finish();
    }
    cancel.current = stop;
    document.addEventListener("visibilitychange", hide);
    try {
      tone = createAlarmTone(() => finish("failed"));
      tone.preview(() => finish("ended"));
    } catch {
      finish("failed");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-busy={status === "playing"}
        aria-disabled={status === "playing"}
        onClick={preview}
      >
        {t("workbench.alarm.preview")}
      </Button>
      <span aria-live="polite" className="text-xs text-muted-foreground">
        {status === "ended"
          ? t("workbench.alarm.previewEnded")
          : status === "failed"
            ? t("workbench.alarm.soundUnavailable")
            : null}
      </span>
    </div>
  );
}
