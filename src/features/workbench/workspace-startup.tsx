import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  JsonValue,
  Operation,
  Target,
  WorkspaceDocumentResult,
  WorkspaceScriptReference,
  WorkspaceStartupPlan,
  WorkspaceStartupScript,
} from "@serial-workbench/contracts";
import { Check, ChevronDown } from "lucide-react";
import { HostRequestError } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import { rpcJsonObject } from "@/lib/rpc-json";
import { isRecord } from "@/lib/settings-model";
import type {
  HostActionCheckInput,
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { operationText } from "./operation-text";
import { useToolAction } from "./transfer-capture-actions";
import { resolveViewDevice } from "./view-device";
import type { WorkbenchToolContext } from "./workspace-layout";

type StartupHost = Pick<
  HostContextValue,
  "readWorkspaceStartupPlan" | "checkAction" | "invoke"
> & {
  state: Pick<
    HostContextValue["state"],
    "status" | "devices" | "devicesStale" | "operations"
  >;
  connection?: { hostTarget: Target; attachment: { hostId: string } };
};

type StartupProps = {
  host: StartupHost;
  base: WorkspaceDocumentResult;
  connections: NonNullable<WorkbenchToolContext["startupConnections"]>;
};

type StartupPlanState = { plan: WorkspaceStartupPlan } | { error: string };

export function WorkspaceStartup({ base, host, connections }: StartupProps) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<StartupPlanState>();
  const [refresh, setRefresh] = useState(0);
  const readPlan = host.readWorkspaceStartupPlan;
  const usable = host.state.status === "ready";
  useEffect(() => {
    if (!readPlan || !usable) return;
    const controller = new AbortController();
    void readPlan(base, controller.signal).then(
      (plan) => {
        if (!controller.signal.aborted) setRead({ plan });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setRead({ error: nativeErrorText(error, t) });
      },
    );
    return () => controller.abort();
  }, [base, readPlan, refresh, t, usable]);
  const hasCandidate =
    usable &&
    !host.state.devicesStale &&
    base.document.value.views.some((view) => {
      const binding = base.document.value.bindings.find(
        (entry) => entry.bindingId === view.bindingId,
      );
      return (
        !connections.sessions.has(view.id) &&
        resolveViewDevice(binding, host.state.devices, false, view.name)
      );
    });
  const hasScriptEntries =
    read && ("error" in read || read.plan.scripts.length > 0);
  function refreshPlan() {
    setRead(undefined);
    setRefresh((value) => value + 1);
  }
  if (!open && !hasCandidate && !hasScriptEntries) return null;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // 工作区修订不变时，脚本的安装和授权状态仍可能变化。
        if (next && hasScriptEntries) refreshPlan();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          className="workbench-workspace-startup-trigger"
          size="sm"
          variant="outline"
        >
          {t("workbench.startup.title")}
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-label={t("workbench.startup.title")}
        className="workbench-workspace-startup workbench-detail-popover"
      >
        {open && (
          <StartupContents
            id={id}
            base={base}
            host={host}
            connections={connections}
            read={read}
            retry={refreshPlan}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function scriptKey(reference: WorkspaceScriptReference) {
  return `${reference.packageId}:${reference.actionId}`;
}

function StartupEntry({
  title,
  description,
  descriptionId,
  action,
}: {
  title: string;
  description?: string;
  descriptionId?: string;
  action?: ReactNode;
}) {
  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-2">
      <div className="min-w-0 wrap-anywhere">
        <p className="leading-tight font-medium">{title}</p>
        {description && (
          <p
            id={descriptionId}
            className="mt-0.5 text-xs leading-snug text-muted-foreground"
          >
            {description}
          </p>
        )}
      </div>
      {action}
    </li>
  );
}

function StartupContents({
  id,
  host,
  base,
  connections,
  read,
  retry,
}: StartupProps & { id: string; read?: StartupPlanState; retry: () => void }) {
  const { t } = useI18n();
  const [selectedScript, setSelectedScript] = useState<string>();
  const bindings = new Map(
    base.document.value.bindings.map((binding) => [binding.bindingId, binding]),
  );
  const scripts = read && "plan" in read ? read.plan.scripts : [];
  const showScripts =
    host.readWorkspaceStartupPlan &&
    (!read || "error" in read || scripts.length > 0);
  const matched = scripts.find(
    ({ reference, status }) =>
      status === "matched" && scriptKey(reference) === selectedScript,
  );
  const usable = host.state.status === "ready";
  return (
    <div id={id} className="grid min-w-0 gap-3 text-sm">
      <section
        className="grid min-w-0 gap-1.5"
        aria-labelledby={id + "-connections"}
      >
        <h3
          id={id + "-connections"}
          className="text-xs font-medium text-muted-foreground"
        >
          {t("workbench.startup.connections")}
        </h3>
        {base.document.value.views.length === 0 && (
          <p className="text-muted-foreground">
            {t("workbench.startup.noViews")}
          </p>
        )}
        {base.document.value.views.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border">
            {base.document.value.views.map((view, index) => {
              const binding = bindings.get(view.bindingId);
              const device = resolveViewDevice(
                binding,
                host.state.devices,
                host.state.devicesStale,
                view.name,
              );
              const session = connections.sessions.get(view.id);
              const name = view.name || view.id;
              const blocked =
                !session && device && !host.state.devicesStale
                  ? connections.blockedReason(device.deviceId, view.id)
                  : undefined;
              let description: string | undefined;
              if (!session) {
                if (!device || !binding || host.state.devicesStale) {
                  description = t("workbench.bindingUnmatched");
                } else {
                  const port =
                    device.systemName !== name ? device.systemName : undefined;
                  description =
                    port && blocked
                      ? port + " · " + blocked
                      : (blocked ?? port);
                }
              }
              const descriptionId = description
                ? id + "-view-" + index
                : undefined;
              return (
                <StartupEntry
                  key={view.id}
                  descriptionId={descriptionId}
                  title={name}
                  description={description}
                  action={
                    session ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-xs font-medium">
                        <Check aria-hidden="true" className="size-3 shrink-0" />
                        {t("workbench.startup.connected")}
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t("workbench.startup.connectView", {
                          view: name,
                        })}
                        aria-describedby={descriptionId}
                        disabled={
                          connections.busy ||
                          !!blocked ||
                          !usable ||
                          host.state.devicesStale ||
                          !device ||
                          !binding
                        }
                        onClick={() => {
                          if (device && binding)
                            connections.connect(
                              view.id,
                              device.deviceId,
                              binding.configuration,
                            );
                        }}
                      >
                        {t("workbench.startup.connect")}
                      </Button>
                    )
                  }
                />
              );
            })}
          </ul>
        )}
      </section>
      {showScripts && (
        <section
          className="grid min-w-0 gap-1.5"
          aria-labelledby={id + "-scripts"}
        >
          <h3
            id={id + "-scripts"}
            className="text-xs font-medium text-muted-foreground"
          >
            {t("workbench.configuration.scripts")}
          </h3>
          {!read && <p role="status">{t("workbench.startup.loading")}</p>}
          {read && "error" in read && (
            <div className="grid min-w-0 gap-2">
              <p role="alert">{read.error}</p>
              <Button
                size="sm"
                variant="outline"
                className="justify-self-start"
                onClick={retry}
              >
                {t("workbench.startup.retry")}
              </Button>
            </div>
          )}
          {scripts.length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {scripts.map(({ reference, status }) => {
                const key = scriptKey(reference);
                const selected = selectedScript === key;
                return (
                  <StartupEntry
                    key={key}
                    title={reference.actionId + " · " + reference.version}
                    description={t(`workbench.configuration.script.${status}`)}
                    action={
                      status === "matched" && (
                        <Button
                          size="sm"
                          variant={selected ? "secondary" : "outline"}
                          aria-pressed={selected}
                          aria-label={t("workbench.startup.selectScript", {
                            action: reference.actionId,
                          })}
                          onClick={() =>
                            setSelectedScript(selected ? undefined : key)
                          }
                        >
                          {t("workbench.startup.select")}
                        </Button>
                      )
                    }
                  />
                );
              })}
            </ul>
          )}
          {matched && (
            <StartupScriptForm
              key={scriptKey(matched.reference)}
              {...{ base, host, connections }}
              script={matched}
            />
          )}
        </section>
      )}
    </div>
  );
}

function scriptParameters(json: string): Record<string, JsonValue> | undefined {
  try {
    const value: unknown = JSON.parse(json);
    if (isRecord(value)) return rpcJsonObject(value);
  } catch {
    return undefined;
  }
}

function StartupScriptForm({
  host,
  base,
  connections,
  script,
}: StartupProps & {
  script: WorkspaceStartupScript;
}) {
  const { t } = useI18n();
  const id = useId();
  const [targetKey, setTargetKey] = useState("");
  const [json, setJson] = useState("{}");
  const scope = base.scope.target;
  const connection = host.connection;
  const targets: { key: string; label: string; target: Target }[] = [];
  if (connection && connection.attachment.hostId === scope.hostId) {
    if (script.targetKinds.includes("host"))
      targets.push({
        key: "host",
        label: t("workbench.startup.host"),
        target: connection.hostTarget,
      });
    if (script.targetKinds.includes("workspace"))
      targets.push({
        key: "workspace",
        label: t("workbench.startup.savedWorkspace"),
        target: scope,
      });
    if (script.targetKinds.includes("device") && !host.state.devicesStale) {
      const seen = new Set<string>();
      for (const view of base.document.value.views) {
        const binding = base.document.value.bindings.find(
          ({ bindingId }) => bindingId === view.bindingId,
        );
        const device = resolveViewDevice(
          binding,
          host.state.devices,
          false,
          view.name,
        );
        if (
          !device ||
          device.hostId !== scope.hostId ||
          seen.has(device.deviceId)
        )
          continue;
        seen.add(device.deviceId);
        targets.push({
          key: `device:${device.deviceId}`,
          label: device.systemName,
          target: {
            hostId: device.hostId,
            kind: "device",
            id: device.deviceId,
          },
        });
      }
    }
    if (script.targetKinds.includes("session")) {
      const views = new Map(
        base.document.value.views.map((view) => [view.id, view.name]),
      );
      for (const [viewId, session] of connections.sessions) {
        const label = views.get(viewId);
        if (label === undefined) continue;
        targets.push({
          key: `session:${viewId}:${session.sessionId}:${session.sessionEpoch}`,
          label: label || viewId,
          target: {
            hostId: scope.hostId,
            id: session.sessionId,
            kind: "session",
            sessionId: session.sessionId,
            sessionEpoch: session.sessionEpoch,
          },
        });
      }
    }
  }
  const {
    hostId,
    kind,
    id: targetId,
    sessionId,
    sessionEpoch,
  } = targets.find((choice) => choice.key === targetKey)?.target ?? {};
  const params = useMemo(() => scriptParameters(json), [json]);
  const actionId = script.reference.actionId;
  const input = useMemo(
    () =>
      hostId && kind && targetId && params
        ? {
            actionId,
            target: {
              hostId,
              kind,
              id: targetId,
              ...(sessionId && sessionEpoch ? { sessionId, sessionEpoch } : {}),
            },
            params,
          }
        : undefined,
    [actionId, params, hostId, kind, targetId, sessionId, sessionEpoch],
  );
  const currentInput = useRef(input);
  currentInput.current = input;
  return (
    <section
      className="grid min-w-0 gap-2 rounded-md bg-muted/40 p-2"
      aria-label={script.reference.actionId}
    >
      <label htmlFor={id + "-target"}>{t("workbench.startup.target")}</label>
      <Select
        value={kind ? targetKey : ""}
        onValueChange={setTargetKey}
        disabled={targets.length === 0}
      >
        <SelectTrigger id={id + "-target"} className="w-full min-w-0">
          <SelectValue placeholder={t("workbench.startup.selectTarget")} />
        </SelectTrigger>
        <SelectContent>
          {targets.map(({ key, label }) => (
            <SelectItem key={key} value={key}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {targets.length === 0 && (
        <p className="text-muted-foreground">
          {t("workbench.startup.noTarget")}
        </p>
      )}
      <label htmlFor={id + "-parameters"}>
        {t("workbench.startup.parameters")}
      </label>
      <Textarea
        id={id + "-parameters"}
        className="min-h-18 font-mono text-sm"
        spellCheck={false}
        value={json}
        onChange={(event) => setJson(event.target.value)}
        aria-invalid={!params}
      />
      {!params && (
        <p className="text-destructive">
          {t("workbench.startup.invalidParameters")}
        </p>
      )}
      <StartupScriptRun
        key={JSON.stringify([input?.target, params])}
        host={host}
        input={input}
        isCurrent={() => currentInput.current === input}
        selection={{
          workspaceId: scope.id,
          workspaceRevision: base.document.revision,
          reference: script.reference,
        }}
      />
    </section>
  );
}

function StartupScriptRun({
  host,
  input,
  isCurrent,
  selection,
}: {
  host: StartupHost;
  input?: HostActionCheckInput;
  isCurrent: () => boolean;
  selection: NonNullable<HostInvocation["workspaceStartup"]>;
}) {
  const { t } = useI18n();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const [operation, setOperation] = useState<Operation>();
  const newest =
    operation &&
    (host.state.operations.find(
      ({ operationId }) => operationId === operation.operationId,
    ) ??
      operation);
  return (
    <>
      <Button
        type="button"
        size="sm"
        className="justify-self-start"
        aria-busy={action.busy}
        disabled={!input || action.busy || host.state.status !== "ready"}
        onClick={() => {
          if (!input || action.busy || host.state.status !== "ready") return;
          void action.run(async (signal) => {
            setOperation(undefined);
            const check = await host
              .checkAction(input, signal)
              .catch((error: unknown) => {
                // A pinned, dormant contribution can only activate on explicit invocation.
                if (nativeErrorCode(error) !== "UNSUPPORTED_CAPABILITY")
                  throw error;
              });
            signal.throwIfAborted();
            if (!isCurrent()) return;
            if (check && !check.allowed)
              throw new HostRequestError({
                code: "PERMISSION_DENIED",
                message: "Script launch is not authorized",
                retryable: false,
              });
            const accepted = await host.invoke(
              {
                ...input,
                executionMode: "independent",
                workspaceStartup: selection,
              },
              signal,
            );
            if (!signal.aborted && isCurrent()) setOperation(accepted);
          });
        }}
      >
        {t("workbench.startup.run")}
      </Button>
      {action.error && <p role="alert">{action.error}</p>}
      {newest && (
        <p role="status" className="wrap-anywhere">
          {operationText(t, () => "").states[newest.state]} ·{" "}
          {newest.operationId}
          {newest.error && <> · {nativeErrorText(newest.error, t)}</>}
        </p>
      )}
    </>
  );
}
