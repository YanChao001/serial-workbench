import { BellRing, MessageSquareText, RefreshCw } from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef } from "react";
import type { Target } from "@serial-workbench/contracts";
import { registerScopedCommands } from "@/commands/register-scoped";
import { CommandsContext } from "@/providers/commands-context";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useRuleTaskObservations } from "./rule-task-observations";
import { toolAttachmentKey, sessionToolKey } from "./use-workbench-tool-access";
import { WorkbenchIconButton } from "./workbench-icon-button";

const shortcuts = [
  {
    kind: "interrupted",
    label: "ruleTrigger.interruptedShortcut",
    status: "ruleTrigger.tabInterrupted",
    icon: RefreshCw,
  },
  {
    kind: "armed",
    label: "ruleTrigger.armedShortcut",
    status: "ruleTrigger.tabArmed",
    icon: BellRing,
  },
  {
    kind: "matched",
    label: "ruleTrigger.latestShortcut",
    status: "ruleTrigger.tabMatched",
    icon: MessageSquareText,
  },
] as const;

// 标签、快速操作和接收工具栏共用任务选择顺序。执行前再确认缓存中的原任务。
export function getRuleShortcuts(
  observations: NonNullable<ReturnType<typeof useRuleTaskObservations>>,
  scope: string,
  target: Target,
) {
  return shortcuts.flatMap((item) => {
    const read = () =>
      item.kind === "matched"
        ? observations.latestMatch(scope, target)?.id
        : observations.armedOperation(
            scope,
            target,
            item.kind === "armed" ? "waiting" : "interrupted",
          );
    const id = read();
    return id ? [{ ...item, scope, id, current: () => read() === id }] : [];
  });
}

export type RuleShortcut = ReturnType<typeof getRuleShortcuts>[number];

export function RuleTabCommand({
  name,
  shortcut,
  onOpen,
}: {
  name: string;
  shortcut: RuleShortcut;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const register = useContext(CommandsContext)?.register;
  const id = useId();
  const open = useRef(onOpen);
  useLayoutEffect(() => {
    open.current = onOpen;
  });
  const { label, icon, status } = shortcut;
  useLayoutEffect(() => {
    if (!register) return;
    return registerScopedCommands(register, [
      {
        id: "workbench:rule:" + id,
        group: "tools",
        labelKey: label,
        label: name + " · " + t(label),
        keywordKeys: [status],
        icon,
        run: () => open.current(),
      },
    ]);
  }, [register, id, name, label, icon, status, t]);
  return null;
}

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
  const observations = useRuleTaskObservations();
  if (!observations) return null;
  const scope = sessionToolKey(toolAttachmentKey(connection), target);
  return getRuleShortcuts(observations, scope, target).map(
    ({ kind, id, label, icon: Icon, current }) => (
      <WorkbenchIconButton
        key={kind}
        label={t(label)}
        aria-haspopup="dialog"
        className={kind === "armed" ? "text-primary" : undefined}
        onClick={(event) => {
          if (current()) onOpen(event.currentTarget, id);
        }}
      >
        <Icon aria-hidden="true" />
      </WorkbenchIconButton>
    ),
  );
}
