import { useContext, useSyncExternalStore } from "react";
import { BellRing, MessageSquareText, RefreshCw } from "lucide-react";
import type { Target } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { RuleTaskObservationsContext } from "./rule-task-observations";
import { toolAttachmentKey, sessionToolKey } from "./use-workbench-tool-access";
import { WorkbenchIconButton } from "./workbench-icon-button";

const noAlerts = () => () => {};

export function RuleShortcuts({
  connection,
  target,
  onOpen,
}: {
  connection: HostContextValue["connection"];
  target: Target;
  onOpen: (trigger: HTMLButtonElement, id: string) => void;
}) {
  const { t } = useI18n();
  const observations = useContext(RuleTaskObservationsContext);
  const scope = sessionToolKey(toolAttachmentKey(connection), target);
  useSyncExternalStore(
    observations?.subscribeBackgroundAlerts ?? noAlerts,
    () => observations?.revision() ?? 0,
  );
  const armed = observations?.armedOperation(scope, target);
  const interrupted = observations?.armedOperation(
    scope,
    target,
    "interrupted",
  );
  const matched = observations?.latestMatch(scope, target);
  return (
    <>
      {interrupted && (
        <WorkbenchIconButton
          label={t("ruleTrigger.interruptedShortcut")}
          aria-haspopup="dialog"
          onClick={(event) => {
            if (
              observations?.armedOperation(scope, target, "interrupted") ===
              interrupted
            )
              onOpen(event.currentTarget, interrupted);
          }}
        >
          <RefreshCw aria-hidden="true" />
        </WorkbenchIconButton>
      )}
      {armed && (
        <WorkbenchIconButton
          label={t("ruleTrigger.armedShortcut")}
          aria-haspopup="dialog"
          className="text-primary"
          onClick={(event) => {
            if (observations?.armedOperation(scope, target) === armed)
              onOpen(event.currentTarget, armed);
          }}
        >
          <BellRing aria-hidden="true" />
        </WorkbenchIconButton>
      )}
      {matched && (
        <WorkbenchIconButton
          label={t("ruleTrigger.latestShortcut")}
          aria-haspopup="dialog"
          onClick={(event) => {
            if (observations?.latestMatch(scope, target) === matched)
              onOpen(event.currentTarget, matched);
          }}
        >
          <MessageSquareText aria-hidden="true" />
        </WorkbenchIconButton>
      )}
    </>
  );
}
