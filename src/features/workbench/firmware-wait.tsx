import { useCallback, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import type { Translate } from "@/i18n/translate";

// 查询或选文件可以自行完成。只接回仍落在停止按钮上的焦点。
export function FirmwareWait({
  t,
  message,
  id,
  trigger,
  onStop,
}: {
  t: Translate;
  message: string;
  id: string;
  trigger: RefObject<HTMLButtonElement | null>;
  onStop: () => void;
}) {
  const bindStop = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      return () => {
        if (button.ownerDocument.activeElement === button)
          trigger.current?.focus();
      };
    },
    [trigger],
  );
  return (
    <div className="col-span-full flex min-w-0 flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1" role="status" id={id}>
        {message}
      </p>
      <Button
        ref={bindStop}
        type="button"
        size="sm"
        variant="outline"
        aria-describedby={id}
        onClick={onStop}
      >
        {t("workbench.firmware.stopWaiting")}
      </Button>
    </div>
  );
}
