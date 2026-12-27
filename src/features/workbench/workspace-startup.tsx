import { distinctLabels } from "@/lib/distinct-labels";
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
import { OptionsSelect } from "@/components/options-select";
import { guardControlActivation } from "@/commands/guard-action-enter";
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
import { deviceNames } from "./device-names";
import { sameOpenDevice, workspaceViewNames } from "./workspace-model";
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
          onKeyDownCapture={guardControlActivation}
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
        onKeyDownCapture={guardControlActivation}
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
    <li
      tabIndex={-1}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
    >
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

// 连接取已保存的绑定，在线会话取当前快照。两者可能已指向不同设备。
function startupViews({ base, host, connections }: StartupProps) {
  const { views, bindings } = base.document.value;
  const byBinding = new Map(
    bindings.map((binding) => [binding.bindingId, binding]),
  );
  const { byView } = workspaceViewNames(views);
  const { devices, devicesStale } = host.state;
  const names = deviceNames(devices);
  const byDevice = new Map(
    devices
      .filter((device) => device.hostId === base.scope.target.hostId)
      .map((device) => [device.deviceId, device]),
  );
  return views.map((view) => {
    const binding = byBinding.get(view.bindingId);
    const device = resolveViewDevice(binding, devices, devicesStale, view.name);
    const session = connections.sessions.get(view.id);
    const current = session ? byDevice.get(session.deviceId) : device;
    const title = byView.get(view.id) || view.id;
    const name =
      current && title === current.systemName && (!devicesStale || session)
        ? names.label(current)
        : title;
    return {
      view,
      binding,
      device,
      session,
      name,
      port: device && (names.label(device) || device.deviceId),
      livePort:
        session && ((current && names.label(current)) || session.deviceId),
    };
  });
}

// 视图名和端口号都可能不变。只有真正影响打开目标的变化才使旧按压和脚本选择失效。
function useStartupViews(props: StartupProps) {
  const views = startupViews(props);
  const [previous, setPrevious] = useState(
    () =>
      new Map(
        views.map(({ view, device }) => [view.id, { device, revision: 0 }]),
      ),
  );
  let updated: typeof previous | undefined;
  const current = views.map((entry) => {
    const { view, device } = entry;
    const last = previous.get(view.id);
    let revision = last?.revision ?? 0;
    if (!last || !sameOpenDevice(last.device, device)) {
      if (last) revision++;
      (updated ??= new Map(previous)).set(view.id, { device, revision });
    }
    const reviewDevice =
      revision && device
        ? device.fingerprint.serialNumber || device.deviceId
        : undefined;
    return { ...entry, revision, reviewDevice };
  });
  if (updated) setPrevious(updated);
  return current;
}

function keepConnectionRow(button: HTMLButtonElement | null) {
  if (!button) return;
  return () => {
    if (button.ownerDocument.activeElement === button)
      button.closest("li")?.focus({ preventScroll: true });
  };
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
  const views = useStartupViews({ base, host, connections });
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
        {views.length === 0 && (
          <p className="text-muted-foreground">
            {t("workbench.startup.noViews")}
          </p>
        )}
        {views.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border">
            {views.map((entry, index) => {
              const { view, binding, device, session, name, port, livePort } =
                entry;
              const blocked =
                !session && device && !host.state.devicesStale
                  ? connections.blockedReason(device.deviceId, view.id)
                  : undefined;
              const source = session
                ? livePort
                : !device || !binding || host.state.devicesStale
                  ? t("workbench.bindingUnmatched")
                  : port;
              const description = [
                source !== name ? source : undefined,
                !session && entry.reviewDevice && !host.state.devicesStale
                  ? t("workbench.startup.deviceChanged", {
                      device: entry.reviewDevice,
                    })
                  : undefined,
                blocked,
              ]
                .filter(Boolean)
                .join(" · ");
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
                        key={entry.revision}
                        ref={keepConnectionRow}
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
                        onClick={(event) => {
                          if (!device || !binding) return;
                          // 按钮随连接状态禁用或消失。先定位到本行，异步完成时不再抢焦点。
                          event.currentTarget
                            .closest("li")
                            ?.focus({ preventScroll: true });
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
              {...{ base, host, views }}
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
  views,
  script,
}: Pick<StartupProps, "base" | "host"> & {
  views: ReturnType<typeof useStartupViews>;
  script: WorkspaceStartupScript;
}) {
  const { t } = useI18n();
  const id = useId();
  const [targetKey, setTargetKey] = useState<string>();
  const [json, setJson] = useState("{}");
  const scope = base.scope.target;
  const connection = host.connection;
  const targets: { key: string; label: string; target: Target }[] = [];
  if (
    host.state.status === "ready" &&
    connection &&
    connection.attachment.hostId === scope.hostId
  ) {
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
      for (const { device, port, revision, reviewDevice } of views) {
        if (
          !device ||
          !port ||
          device.hostId !== scope.hostId ||
          seen.has(device.deviceId)
        )
          continue;
        seen.add(device.deviceId);
        targets.push({
          key: JSON.stringify([
            "device",
            device.hostId,
            device.deviceId,
            revision,
          ]),
          label: reviewDevice ? port + " · " + reviewDevice : port,
          target: {
            hostId: device.hostId,
            kind: "device",
            id: device.deviceId,
          },
        });
      }
    }
    if (script.targetKinds.includes("session")) {
      for (const { view, session, name, livePort } of views) {
        if (!session) continue;
        targets.push({
          key: JSON.stringify([
            "session",
            scope.hostId,
            view.id,
            session.sessionId,
            session.sessionEpoch,
            session.deviceId,
          ]),
          label: [
            t("workbench.sessionLabel"),
            name,
            livePort !== name ? livePort : undefined,
          ]
            .filter(Boolean)
            .join(" · "),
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
  // 目标暂时消失时也要清空选择，恢复目录不能恢复执行意图。
  if (targetKey && !kind) setTargetKey("");
  const review = targetKey === "" && targets.length > 0;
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
      <OptionsSelect
        id={id + "-target"}
        className="w-full min-w-0"
        multiline
        value={targetKey ?? ""}
        aria-describedby={review ? id + "-review" : undefined}
        onValueChange={setTargetKey}
        disabled={targets.length === 0}
        placeholder={t("workbench.startup.selectTarget")}
        options={distinctLabels(
          targets.map(({ key, label }) => ({ value: key, label })),
        )}
      />
      {review && (
        <p
          role="status"
          className="text-xs text-muted-foreground"
          id={id + "-review"}
        >
          {t("workbench.startup.reviewTarget")}
        </p>
      )}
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
