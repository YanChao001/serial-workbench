import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DialogCancel } from "@/components/ui/dialog";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { useI18n } from "@/providers/i18n";
import { useFormKeys } from "./use-form-keys";

type Props = {
  children: ReactNode;
  className: string;
  busy: boolean;
  onSubmit: (form: HTMLFormElement) => void;
};

// 提交按钮用 aria-disabled 保留焦点。等待时拦住所有提交，失败后松开回车才能重试。
export function ConnectionForm({ children, className, busy, onSubmit }: Props) {
  const keys = useFormKeys();
  return (
    <form
      className={className}
      aria-busy={busy}
      {...keys}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit(event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}

export function ConnectionActions({
  endpoint,
  opening,
  button,
  reviewHint,
  error,
  secondary,
  disabled = false,
}: {
  endpoint?: string;
  opening: boolean;
  button: string;
  reviewHint?: string;
  error?: string;
  secondary?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  const { t } = useI18n();
  return (
    <div className="grid min-w-0 gap-2">
      {!opening && error ? (
        <p role="alert" className="text-sm text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
      <div className="workbench-tool-footer">
        {endpoint && (
          <code
            ref={trackOverflowTabStop}
            id={id + "-target"}
            className="min-w-0 flex-1 max-h-[calc(3lh+0.2em)] overflow-auto text-xs wrap-anywhere"
            dir="ltr"
          >
            <span className="block">{endpoint}</span>
          </code>
        )}
        {secondary ?? (
          <DialogCancel disabled={opening}>{t("common.cancel")}</DialogCancel>
        )}
        <Button
          type="submit"
          disabled={disabled}
          aria-disabled={opening || disabled}
          aria-describedby={
            [endpoint && id + "-target", reviewHint]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          {button}
        </Button>
      </div>
    </div>
  );
}
