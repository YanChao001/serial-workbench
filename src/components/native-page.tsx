import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { isTauri } from "@/lib/tauri";
import { nativeErrorText } from "@/lib/native-error";

export function NativePage({
  title,
  description,
  compact = false,
  pairedBrowser = false,
  children,
}: {
  title: string;
  description?: string;
  compact?: boolean;
  pairedBrowser?: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const NoticeHeading = compact || !title ? "h2" : "h3";
  return (
    <div className="studio-page">
      {compact ? (
        <h1 className="sr-only">{title}</h1>
      ) : title || description ? (
        <div className="studio-intro">
          {title ? <h2>{title}</h2> : null}
          {description ? <p>{description}</p> : null}
        </div>
      ) : null}
      {isTauri() || pairedBrowser ? (
        children
      ) : (
        <section className="studio-panel p-3">
          <NoticeHeading className="text-sm font-medium">
            {t("native.required")}
          </NoticeHeading>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("native.description")}
          </p>
        </section>
      )}
    </div>
  );
}
/** 内容尚未就绪时，保留页内工具的位置，并在原内容区说明状态。 */
export function SurfaceState({
  children,
  action,
  failed = false,
}: {
  children: ReactNode;
  action?: ReactNode;
  failed?: boolean;
}) {
  return (
    <div className="desktop-surface-state" data-surface="reading">
      <p role={failed ? "alert" : "status"}>{children}</p>
      {action}
    </div>
  );
}

export function ResourceError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <SurfaceState
      failed
      action={
        <Button
          className="shrink-0"
          size="sm"
          variant="outline"
          onClick={retry}
        >
          {t("common.retry")}
        </Button>
      }
    >
      {nativeErrorText(error, t)}
    </SurfaceState>
  );
}
