import { useId } from "react";
import { AlertCircleIcon, RotateCwIcon } from "lucide-react";
import { useSettings } from "@/providers/settings";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { WorkbenchNotice } from "@/features/workbench/workbench-notice";
import { Button } from "@/components/ui/button";
import { ToolbarActionSlot } from "@/components/toolbar-status";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
export function SettingsPersistence({
  compact = false,
}: {
  compact?: boolean;
}) {
  const {
    persistence,
    persistenceError,
    persistenceScope,
    persistenceEventKey,
    connections,
  } = useSettings();
  const { t } = useI18n();
  const failed = persistence === "error" && persistenceScope !== "connection";
  const instance = useId();
  useUnsavedWork({
    id: `connection-defaults-${instance}`,
    label: t("workbench.tools.parameters"),
    dirty: compact && !!connections?.dirty,
    save: connections?.flush,
    discard: connections?.discard ?? (() => {}),
  });
  const busy = persistence === "loading" || persistence === "saving";
  const future = failed && persistenceError === "FUTURE_FORMAT";
  const eventKey =
    persistenceScope === "shared" ? persistenceEventKey : undefined;
  if (compact)
    return (
      <WorkbenchNotice
        noticeKey={`${persistenceScope ?? "settings"}:${persistenceError ?? ""}`}
        eventKey={eventKey}
        log={{
          module: "settings",
          level: "error",
          message: t(
            future ? "settings.persistenceFuture" : "settings.persistenceError",
          ),
          code: persistenceError ?? undefined,
        }}
      >
        {failed ? (
          <span role="alert">
            {t(
              future
                ? "settings.persistenceFuture"
                : "settings.persistenceError",
            )}
          </span>
        ) : null}
      </WorkbenchNotice>
    );
  if (!failed)
    return busy ? (
      <span role="status" className="sr-only">
        {t(
          persistence === "loading"
            ? "settings.persistenceLoading"
            : "settings.persistenceSaving",
        )}
      </span>
    ) : null;
  return (
    <span role={future ? "alert" : "status"} className="sr-only">
      {t(future ? "settings.persistenceFuture" : "settings.persistenceError")}
    </span>
  );
}

/** 设置页工具栏保留固定的恢复位置。 */
export function SettingsPersistenceRetry() {
  const { persistence, persistenceError, persistenceScope, retrySave } =
    useSettings();
  const { t } = useI18n();
  const failed = persistence === "error" && persistenceScope !== "connection";
  const future = failed && persistenceError === "FUTURE_FORMAT";
  const warning = t("settings.persistenceFuture");
  return (
    <ToolbarActionSlot>
      {future ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={warning}
              title={warning}
            >
              <AlertCircleIcon aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="desktop-toolbar-details"
            aria-label={warning}
          >
            <p>{warning}</p>
          </PopoverContent>
        </Popover>
      ) : failed ? (
        <Button
          size="icon-sm"
          variant="outline"
          aria-label={t("common.retry")}
          title={t("common.retry")}
          onClick={retrySave}
        >
          <RotateCwIcon aria-hidden="true" />
        </Button>
      ) : null}
    </ToolbarActionSlot>
  );
}
