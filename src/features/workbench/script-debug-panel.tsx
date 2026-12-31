import {
  useEffect,
  useEffectEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ContractValidationError,
  type Operation,
  type ScriptDebugCommand,
  type ScriptDebugSnapshot,
  type ScriptDebugFrame,
} from "@serial-workbench/contracts";
import { GuardedActionButton } from "./guarded-action-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useQueryInput } from "@/hooks/use-query-input";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";
import type { HostContextValue } from "@/providers/host-context";

// Host 的调试快照使用 UTF-16 计量变量名。
const maxWatchNameLength = 96;

// 短名称与值并排，长名称单独占一行，便于核对首尾。
const variableRow =
  "flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 py-1 wrap-anywhere";
const variableName = "max-w-full min-w-[33%] grow";
const variableValue = "min-w-0 grow basis-3/5";

// 与 Node 调试器约定，超长标识符的中间省略号只用于展示和筛选。
function shortenedName(name: string) {
  return name.includes("…");
}

type DebugScope = { id: string };
type DebugWatch = {
  scope: DebugScope;
  controller: AbortController;
  inspectEpoch: number;
};
type Observation = {
  scope: DebugScope;
  snapshot?: ScriptDebugSnapshot;
  sawDebugger: boolean;
  names?: string[];
};
type CommandState = { scope: DebugScope } & (
  | { phase: "sending" }
  | { phase: "accepted"; revision: string }
  | { phase: "failed"; revision: string; failure: unknown }
);

export function useScriptDebug(
  operation: Operation | undefined,
  rpc: HostContextValue["scriptDebug"],
) {
  const id = operation?.operationId;
  const scope = useMemo(() => (id && rpc ? { id } : undefined), [id, rpc]);
  const [observation, setObservation] = useState<Observation>();
  const [commandState, setCommandState] = useState<CommandState>();
  const watch = useRef<DebugWatch | null>(null);
  const requesting = useRef<AbortController | null>(null);
  const observed = observation?.scope === scope ? observation : undefined;
  const snapshot = observed?.snapshot;
  const currentCommand =
    commandState &&
    commandState.scope === scope &&
    (commandState.phase === "sending" ||
      commandState.revision === snapshot?.revision)
      ? commandState
      : undefined;

  // A poll can show the next pause before the command acknowledgement arrives.
  const waiting =
    currentCommand !== undefined && currentCommand.phase !== "failed";

  const inspect = useEffectEvent(async (owner: DebugWatch) => {
    const { scope: observedScope, controller, inspectEpoch } = owner;
    if (
      !rpc ||
      operation?.operationId !== observedScope.id ||
      scope !== observedScope
    )
      return;
    const { signal } = controller;
    let projection: ScriptDebugSnapshot | undefined;
    let absent = false;
    try {
      const reply = await rpc(operation, { kind: "inspect" }, signal);
      if (reply.kind === "snapshot") projection = reply.snapshot;
    } catch (failure) {
      absent = nativeErrorCode(failure) === "SCRIPT_DEBUG_UNAVAILABLE";
    }
    if (signal.aborted || owner.inspectEpoch !== inspectEpoch) return;
    setObservation((known) => {
      if (
        known?.scope === observedScope &&
        known.snapshot?.revision === projection?.revision
      )
        return known;
      return {
        scope: observedScope,
        snapshot: projection,
        names:
          projection && known?.scope === observedScope
            ? known.names
            : undefined,
        sawDebugger:
          projection !== undefined ||
          (known?.scope === observedScope && known.sawDebugger),
      };
    });
    return absent;
  });

  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const owner = { scope, controller, inspectEpoch: 0 };
    watch.current = owner;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 重开普通脚本也会探测调试器。连续缺席时降频，保留迟到的调试会话。
    let misses = 0;
    const poll = async () => {
      const absent = await inspect(owner);
      if (controller.signal.aborted) return;
      misses = absent ? misses + 1 : 0;
      timer = setTimeout(() => void poll(), misses >= 3 ? 2_000 : 200);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      watch.current = null;
    };
  }, [scope]);

  async function send(command: ScriptDebugCommand) {
    const owner = watch.current;
    if (
      !scope ||
      !owner ||
      owner.scope !== scope ||
      !rpc ||
      !operation ||
      snapshot?.phase !== "paused" ||
      command.revision !== snapshot.revision ||
      requesting.current === owner.controller ||
      waiting
    )
      return;
    const { controller } = owner;
    requesting.current = controller;
    const pending = { scope, revision: command.revision };
    setCommandState({ scope, phase: "sending" });
    try {
      const reply = await rpc(
        operation,
        { kind: "command", command },
        controller.signal,
      );
      if (reply.kind !== "accepted") throw new ContractValidationError();
      if (!controller.signal.aborted)
        setCommandState({ ...pending, phase: "accepted" });
    } catch (failure) {
      if (controller.signal.aborted) return;
      const code = nativeErrorCode(failure);
      if (code === "PERMISSION_DENIED" || code === "SCRIPT_DEBUG_UNAVAILABLE") {
        owner.inspectEpoch += 1;
        setObservation({ scope, sawDebugger: true });
        setCommandState(undefined);
        return;
      }
      setCommandState({ ...pending, phase: "failed", failure });
    } finally {
      if (requesting.current === controller) requesting.current = null;
    }
  }

  function toggleName(name: string) {
    setObservation((known) => {
      if (
        !known ||
        known.scope !== scope ||
        known.snapshot !== snapshot ||
        snapshot?.phase !== "paused"
      )
        return known;
      const names = known.names ?? [];
      if (names.includes(name))
        return { ...known, names: names.filter((item) => item !== name) };
      if (
        !name.trim() ||
        name.length > maxWatchNameLength ||
        shortenedName(name)
      )
        return known;
      return { ...known, names: [...names, name] };
    });
  }

  return {
    names: observed?.names ?? [],
    toggleName,
    snapshot,
    observed: observed !== undefined,
    unavailable: observed?.sawDebugger === true && !snapshot,
    send,
    waiting,
    failure:
      currentCommand?.phase === "failed" ? currentCommand.failure : undefined,
  };
}

type Pause = Extract<ScriptDebugSnapshot, { phase: "paused" }>;
type CommandSender = (command: ScriptDebugCommand) => Promise<void>;
const executionCommands = [
  ["continue", "scriptDebug.continue"],
  ["stepOver", "scriptDebug.stepOver"],
  ["stepInto", "scriptDebug.stepInto"],
  ["stepOut", "scriptDebug.stepOut"],
] as const;

function usePauseFocus(restoreFocus: () => void) {
  const region = useRef<HTMLDivElement>(null);
  const restore = useEffectEvent(restoreFocus);
  useLayoutEffect(() => {
    const element = region.current;
    return () => {
      if (element?.contains(element.ownerDocument.activeElement)) restore();
    };
  }, []);
  return region;
}

export function ScriptDebugActions({
  pause,
  disabled,
  send,
  restoreFocus,
}: {
  pause: Pause;
  disabled: boolean;
  send: CommandSender;
  restoreFocus: () => void;
}) {
  const { t } = useI18n();
  const region = usePauseFocus(restoreFocus);
  return (
    <div
      ref={region}
      role="group"
      aria-label={t("scriptDebug.controls")}
      className="flex min-w-0 flex-wrap gap-2"
    >
      {executionCommands.map(([action, label]) => (
        <GuardedActionButton
          key={action}
          scope={`${pause.revision}:${disabled}`}
          size="sm"
          variant="outline"
          aria-disabled={disabled}
          onClick={() => {
            if (!disabled) void send({ action, revision: pause.revision });
          }}
        >
          {t(label)}
        </GuardedActionButton>
      ))}
    </div>
  );
}

type VariableWatch = Pick<
  ReturnType<typeof useScriptDebug>,
  "names" | "toggleName"
>;

export function ScriptDebugDetails({
  variablesWatch,
  pause,
  disabled,
  failure,
  send,
  locate,
  restoreFocus,
}: {
  pause: Pause;
  disabled: boolean;
  variablesWatch: VariableWatch;
  failure?: unknown;
  send: CommandSender;
  locate?: (frame: ScriptDebugFrame) => void;
  restoreFocus: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const region = usePauseFocus(restoreFocus);
  const frame = pause.frames[pause.selectedFrame];
  const filterId = id + "-filter";
  const returnToFilter = useRef(false);
  function removeWatch(name: string, index: number) {
    const neighbor =
      index + 1 < variablesWatch.names.length ? index + 1 : index - 1;
    document
      .getElementById(neighbor < 0 ? filterId : id + "-watch-" + neighbor)
      ?.focus();
    variablesWatch.toggleName(name);
  }
  return (
    <div
      ref={region}
      className="grid min-w-0 gap-3 border-t border-border/70 pt-3"
    >
      {failure !== undefined && (
        <p role="alert" className="wrap-anywhere text-sm text-destructive">
          {nativeErrorCode(failure) === "REVISION_CONFLICT"
            ? t("scriptDebug.pauseChanged")
            : nativeErrorText(failure, t)}
        </p>
      )}
      {frame && locate && (
        <GuardedActionButton
          scope={pause.revision}
          size="sm"
          variant="outline"
          className="justify-self-start"
          onClick={() => locate(frame)}
        >
          {t("scriptDebug.locate", { line: frame.line, column: frame.column })}
        </GuardedActionButton>
      )}
      <div className="workbench-debug-columns grid min-w-0 gap-3 @min-[33rem]/script:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section
          aria-labelledby={id + "-stack"}
          className="grid min-w-0 content-start gap-1"
        >
          <h3 id={id + "-stack"} className="text-sm font-medium">
            {t("scriptDebug.stack")}
          </h3>
          <ol className="max-h-32 min-w-0 space-y-1 overflow-y-auto px-1 pt-1 pb-2">
            {pause.frames.map(({ name, line, column }, index) => (
              <li key={index}>
                <GuardedActionButton
                  scope={`${pause.revision}:${disabled}`}
                  size="sm"
                  variant="ghost"
                  className="h-auto w-full justify-start whitespace-normal text-start wrap-anywhere font-mono aria-pressed:bg-accent"
                  aria-current={index === 0 ? "location" : undefined}
                  aria-pressed={index === pause.selectedFrame}
                  aria-disabled={disabled}
                  onClick={() => {
                    if (!disabled && index !== pause.selectedFrame)
                      void send({
                        action: "inspectFrame",
                        revision: pause.revision,
                        frame: index,
                      });
                  }}
                >
                  {t("scriptDebug.frame", {
                    name: name || t("scriptDebug.anonymous"),
                    line,
                    column,
                  })}
                </GuardedActionButton>
              </li>
            ))}
          </ol>
        </section>
        <section
          aria-labelledby={id + "-variables"}
          className="grid min-w-0 content-start gap-1"
        >
          <h3 id={id + "-variables"} className="text-sm font-medium">
            {t("scriptDebug.variables")}
          </h3>
          <FrameVariables
            filterId={filterId}
            returnToFilter={returnToFilter}
            key={pause.revision}
            variables={pause.variables}
            variablesWatch={variablesWatch}
          />
        </section>
      </div>
      {variablesWatch.names.length > 0 && (
        <section aria-labelledby={id + "-watch"} className="grid min-w-0 gap-1">
          <h3 id={id + "-watch"} className="text-sm font-medium">
            {t("scriptDebug.watched")}
          </h3>
          <ul className="max-h-40 overflow-y-auto text-xs">
            {variablesWatch.names.map((name, watchIndex) => {
              const current = pause.variables.filter(
                (variable) => variable.name === name,
              );
              return (
                <li key={name} className={`${variableRow} font-mono`}>
                  <label className={`${variableName} flex items-start gap-2`}>
                    <Checkbox
                      id={id + "-watch-" + watchIndex}
                      checked
                      title={t("scriptDebug.removeWatch", { name })}
                      aria-label={t("scriptDebug.removeWatch", { name })}
                      onCheckedChange={() => removeWatch(name, watchIndex)}
                    />
                    <span className="min-w-0">{name}</span>
                  </label>
                  <div className={`${variableValue} whitespace-pre-wrap`}>
                    {current.length
                      ? current.map((variable, index) => (
                          <VariablePreview variable={variable} key={index} />
                        ))
                      : t("scriptDebug.notInSnapshot")}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function VariablePreview({
  variable,
}: {
  variable: Pause["variables"][number];
}) {
  const { t } = useI18n();
  const { type, preview } = variable;
  return (
    <p className="select-text wrap-anywhere whitespace-pre-wrap">
      {type !== "unavailable" && (
        <span className="text-muted-foreground">{type} · </span>
      )}
      {type === "string"
        ? JSON.stringify(preview)
        : preview || t("scriptDebug.noValue")}
    </p>
  );
}

function FrameVariables({
  filterId,
  returnToFilter,
  variables,
  variablesWatch,
}: {
  filterId: string;
  returnToFilter: RefObject<boolean>;
  variables: Pause["variables"];
  variablesWatch: VariableWatch;
}) {
  const { t } = useI18n();
  const [filter, setFilter] = useState("");
  const { inputProps } = useQueryInput(filter, setFilter);
  const search = useRef<HTMLInputElement>(null);
  // 切帧会重建变量区并丢弃旧输入。仅在替换时焦点仍在这里才交给新筛选框。
  useLayoutEffect(() => {
    const field = search.current!;
    const region = field.closest("section");
    if (returnToFilter.current) field.focus();
    return () => {
      returnToFilter.current = !!region?.contains(
        field.ownerDocument.activeElement,
      );
    };
  }, [returnToFilter]);
  const exactName = filter.trim();
  const query = exactName.toLowerCase();
  const matches = query
    ? variables.filter(({ name }) => name.toLowerCase().includes(query))
    : variables;
  const label = t("scriptDebug.filterVariables");
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          id={filterId}
          type="search"
          className="h-8 flex-1 text-sm"
          aria-label={label}
          placeholder={label}
          ref={search}
          {...inputProps}
        />
        <span
          aria-live="polite"
          aria-atomic="true"
          className="text-xs text-muted-foreground tabular-nums"
        >
          {matches.length} / {variables.length}
        </span>
      </div>
      {exactName &&
        !matches.some(({ name }) => name === exactName) &&
        (shortenedName(exactName) ? (
          <p className="text-xs text-muted-foreground">
            {t("scriptDebug.shortened")}
          </p>
        ) : exactName.length > maxWatchNameLength ? (
          <p className="text-xs text-muted-foreground">
            {t("scriptDebug.watchTooLong", { limit: maxWatchNameLength })}
          </p>
        ) : (
          <label className="flex min-w-0 items-start gap-1 text-xs">
            <Checkbox
              checked={variablesWatch.names.includes(exactName)}
              onCheckedChange={() => variablesWatch.toggleName(exactName)}
            />
            <span className="min-w-0 wrap-anywhere">
              {t("scriptDebug.watchExact", { name: exactName })}
            </span>
          </label>
        ))}
      {matches.length ? (
        <dl className="max-h-40 min-w-0 space-y-1 overflow-y-auto font-mono text-xs">
          {matches.map((variable, index) => {
            const { name } = variable;
            return (
              <div
                key={index}
                className={`${variableRow} border-b border-border/60`}
              >
                <dt className={variableName}>
                  {shortenedName(name) ? (
                    <span className="select-text">{name}</span>
                  ) : (
                    <label className="flex items-start gap-1">
                      <Checkbox
                        title={t("scriptDebug.watch", { name })}
                        aria-label={t("scriptDebug.watch", { name })}
                        checked={variablesWatch.names.includes(name)}
                        onCheckedChange={() => variablesWatch.toggleName(name)}
                      />
                      <span className="min-w-0">{name}</span>
                    </label>
                  )}
                </dt>
                <dd
                  className={`${variableValue} flex flex-wrap items-baseline gap-x-2`}
                >
                  <VariablePreview variable={variable} />
                  {shortenedName(name) && (
                    <p className="font-sans text-muted-foreground">
                      {t("scriptDebug.shortened")}
                    </p>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(
            variables.length
              ? "scriptDebug.noMatchingVariables"
              : "scriptDebug.noVariables",
          )}
        </p>
      )}
    </>
  );
}
