import type { ReactNode } from "react";
import { TriangleAlertIcon } from "lucide-react";
import {
  guardControlActivation,
  guardSummaryEnter,
} from "@/commands/guard-action-enter";
import type { Translate } from "@/i18n/translate";
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
import { errorMessage } from "@/lib/native-error";
import { redactClientError } from "@/lib/report-error";
import { Button } from "./ui/button";

function focusFailure(heading: HTMLHeadingElement | null) {
  if (heading && document.activeElement === document.body)
    heading.focus({ preventScroll: true });
}

// 应用根节点也可能在 Provider 挂载前失败。恢复入口不依赖路由、主题或弹窗服务。
export function RenderRecovery({
  error,
  t,
  children,
}: {
  error: Error;
  t: Translate;
  children?: ReactNode;
}) {
  return (
    <section
      role="alert"
      data-surface="solid"
      className="w-full min-w-0 max-w-xl rounded-xl border p-3 text-foreground"
      onKeyDownCapture={guardControlActivation}
    >
      <h2
        ref={focusFailure}
        tabIndex={-1}
        className="flex items-center gap-2 text-base font-semibold outline-none"
      >
        <TriangleAlertIcon
          className="size-4 shrink-0 text-destructive"
          aria-hidden="true"
        />
        {t("common.renderError")}
      </h2>
      <p className="mt-1 text-sm">
        {t(children ? "common.pageRecoveryHint" : "common.windowRecoveryHint")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {children}
        <Button
          type="button"
          variant={children ? "outline" : "default"}
          onClick={() => window.location.reload()}
        >
          {t("common.reload")}
        </Button>
      </div>
      <details className="mt-3 text-sm">
        <summary className="px-2 py-1.5" onKeyDown={guardSummaryEnter}>
          {t("common.details")}
        </summary>
        <pre
          ref={trackOverflowTabStop}
          className="max-h-[min(28dvh,12rem)] overflow-auto overscroll-contain p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere select-text"
        >
          {redactClientError(errorMessage(error))}
        </pre>
      </details>
    </section>
  );
}
