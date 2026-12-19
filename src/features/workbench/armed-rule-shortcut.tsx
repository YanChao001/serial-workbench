import { useContext, useSyncExternalStore } from "react";
import { BellRing } from "lucide-react";
import type { Target } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { RuleTaskObservationsContext } from "./rule-task-observations";
import { toolAttachmentKey, sessionToolKey } from "./use-workbench-tool-access";
import { WorkbenchIconButton } from "./workbench-icon-button";

const noAlerts = () => () => {};

export function ArmedRuleShortcut({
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
  const current = () => observations?.armedOperation(scope, target);
  const id = useSyncExternalStore(
    observations?.subscribeBackgroundAlerts ?? noAlerts,
    current,
  );
  if (!id) return null;
  return (
    <WorkbenchIconButton
      label={t("ruleTrigger.armedShortcut")}
      aria-haspopup="dialog"
      className="text-primary"
      onClick={(event) => {
        if (current() === id) onOpen(event.currentTarget, id);
      }}
    >
      <BellRing aria-hidden="true" />
    </WorkbenchIconButton>
  );
}
