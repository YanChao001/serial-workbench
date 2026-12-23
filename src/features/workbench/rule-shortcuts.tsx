import { Activity, BellRing, MessageSquareText, RefreshCw } from "lucide-react";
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
  {
    kind: "monitor",
    label: "monitor.latestShortcut",
    status: "monitor.tabAlarm",
    icon: Activity,
  },
] as const;

export type RuleLocation = { id: string; monitorPosition?: string };

// 标签、快速操作和接收工具栏共用任务选择顺序。执行前再确认缓存中的原任务。
export function getRuleShortcuts(
  observations: NonNullable<ReturnType<typeof useRuleTaskObservations>>,
  scope: string,
  target: Target,
) {
  const monitor = observations.monitors.get(scope);
  return shortcuts.flatMap((item) => {
    const read = (): RuleLocation | undefined => {
      if (item.kind === "monitor")
        return monitor && observations.monitors.get(scope) === monitor
          ? monitor.latestAlarm(target)
          : undefined;
      const id =
        item.kind === "matched"
          ? observations.latestMatch(scope, target)?.id
          : observations.armedOperation(
              scope,
              target,
              item.kind === "armed" ? "waiting" : "interrupted",
            );
      return id ? { id } : undefined;
    };
    const id = read()?.id;
    if (!id) return [];
    const resolve = () => {
      const next = read();
      return next?.id === id ? next : undefined;
    };
    return [{ ...item, scope, id, resolve }];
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
  onOpen: (trigger: HTMLButtonElement, location: RuleLocation) => void;
}) {
  const { t } = useI18n();
  const observations = useRuleTaskObservations();
  if (!observations) return null;
  const scope = sessionToolKey(toolAttachmentKey(connection), target);
  return getRuleShortcuts(observations, scope, target).map(
    ({ kind, label, icon: Icon, resolve }) => (
      <WorkbenchIconButton
        key={kind}
        label={t(label)}
        aria-haspopup="dialog"
        className={kind === "armed" ? "text-primary" : undefined}
        onClick={(event) => {
          const location = resolve();
          if (location) onOpen(event.currentTarget, location);
        }}
      >
        <Icon aria-hidden="true" />
      </WorkbenchIconButton>
    ),
  );
}
