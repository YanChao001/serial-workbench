import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import type { useWorkbenchToolAccess } from "./use-workbench-tool-access";
import { matchesSessionOperation } from "@/lib/host-target";
import { guardControlActivation } from "@/commands/guard-action-enter";
import {
  BoundaryField,
  TransmitWaitResult,
  transmitWaitMessage,
  validBoundaryId,
} from "./session-transmit-wait";
import { QueuePurge, purgeScopeLabel } from "./queue-purge";
import { BaudTrialPanel } from "./baud-trial-panel";
import type { BaudTrialAccess } from "./baud-trial";
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  BreakParams,
  ConfigureParams,
  ControlParams,
  ControlReceipt,
  DrainParams,
  Operation,
  PurgeParams,
  SessionSnapshot,
  Target,
  WaitBoundaryParams,
} from "@serial-workbench/contracts";
import { isOperationActive } from "@/lib/operation-state";
import type {
  HostActionAvailability,
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { Button } from "@/components/ui/button";
import { SingleTokenInput } from "./single-token-input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { OptionsSelect } from "@/components/options-select";
import { nativeErrorCode } from "@/lib/native-error";
import {
  notifyWorkbenchFailure,
  operationFailureEventKey,
  operationFailureKey,
  WorkbenchNotice,
} from "./workbench-notice";
import {
  configurationValue,
  describeControlReceipt,
  SessionControlReceipts,
} from "./session-control-receipts";
import { OperationActions } from "./operation-actions";
import type { OperationText } from "./operation-text";
import { SessionInputSamples } from "./session-inputs";
import { SessionQueueWait, type ReadQueue } from "./session-queue-wait";
import { SerialConfigurationFields } from "./serial-configuration-fields";
import {
  CONFIG_FIELDS,
  sameSerialConfiguration,
  validDuration,
  validSerialConfiguration,
} from "./serial-configuration";

export type SessionControlsLabels = Record<
  | "sessionControls"
  | "configuration"
  | "baudRate"
  | "baudPresets"
  | "dataBits"
  | "parity"
  | "stopBits"
  | "flowControl"
  | "readWaitMs"
  | "writeWaitMs"
  | "reconnectBackoffMs"
  | "applyConfiguration"
  | "applyingConfiguration"
  | "checkingConfiguration"
  | "stopWaiting"
  | "cancelConfiguration"
  | "pendingConfigurationHint"
  | "configurationBaseline"
  | "otherConfigurationDrafts"
  | "invalidBaud"
  | "baudTooLarge"
  | "resetConfiguration"
  | "invalidConfiguration"
  | "controlLines"
  | "lastLineReceipts"
  | "dtrOn"
  | "dtrOff"
  | "rtsOn"
  | "rtsOff"
  | "controlMismatch"
  | "drainTimeout"
  | "invalidDuration"
  | "breakDuration"
  | "finiteBreak"
  | "stopBreak"
  | "stoppingBreak"
  | "cancel"
  | "purgeTitle"
  | "purgeApplication"
  | "purgeDriver"
  | "purgeNoRx"
  | "purgeAffected"
  | "purgeUnknownExtent"
  | "purgeRanges"
  | "purgeDirection"
  | "purgeScope"
  | "purge"
  | "drain"
  | "throughOperation"
  | "queueWaitMs"
  | "recentQueue"
  | "chooseBoundary"
  | "invalidBoundaryId"
  | "drainHint"
  | "drainUnavailable"
  | "boundaryHint"
  | "cancelDrain"
  | "cancelBoundary"
  | "cancelWaitPending"
  | "boundaryComplete"
  | "boundaryCancelled"
  | "boundaryTimeout"
  | "drainComplete"
  | "drainCancelled"
  | "drainUnknown"
  | "drainFailed"
  | "waitBoundary"
  | "osQueue"
  | "osQueueWait"
  | "osQueueStop"
  | "osQueueWatching"
  | "osQueueEmpty"
  | "osQueueTimeout"
  | "osQueueStopped"
  | "osQueueHint"
  | "osQueueUnavailable"
  | "noQueueSample"
  | "inputSignals"
  | "inputLine"
  | "inputStatus"
  | "inputSnapshot"
  | "inputChanges"
  | "inputChangeHint"
  | "sampledAt"
  | "on"
  | "off"
  | "inputSignalsUnavailable"
  | "emptyReceipts"
  | "showEarlierReceipts"
  | "hideEarlierReceipts"
  | "requested"
  | "actual"
  | "unknown"
  | "applied"
  | "rejected"
  | "partial"
  | "confirmed"
  | "details"
  | "field"
  | "status"
  | "readback"
  | "configurationReceipt"
  | "controlReceipt"
  | "breakReceipt"
  | "receipt"
  | "unavailable"
  | "readOnly"
  | "gate"
  | "rx"
  | "tx"
  | "both"
  | "application"
  | "driver"
  | "none"
  | "even"
  | "odd"
  | "mark"
  | "space"
  | "one"
  | "onePointFive"
  | "two"
  | "rtsCts"
  | "xonXoff"
  | "dsrDtr",
  string
> & {
  configurationUnavailable?: string;
  readWaitHint?: string;
  writeWaitHint?: string;
  reconnectHint?: string;
  lineOwner(line: string, owner: string): string;
  waitingLine(action: string): string;
  operationText: OperationText;
  gates: Record<SessionSnapshot["txGate"], string>;
  failure(code: string | undefined): string;
};
export type SessionControlsProps = {
  baudTrial?: BaudTrialAccess;
  mode?: "parameters" | "controls";
  writeWaitLabels?: import("./serial-configuration-fields").SerialConfigurationFieldsProps["writeWaitLabels"];
  writeWaitMode?: import("@/lib/generated/bindings").WriteWaitMode;
  onWriteWaitModeChange?: (
    value: import("@/lib/generated/bindings").WriteWaitMode,
  ) => void;
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<void>;
  onConfigurationApplied?: (
    configuration: SessionSnapshot["configuration"],
  ) => void;
  contextKey?: string;
  portName?: string;
  readInputs?: HostContextValue["sessionInputs"];
  readQueue?: ReadQueue;
  session: SessionSnapshot | null;
  target?: Target;
  operations: readonly Operation[];
  disabled?: boolean;
  labels: SessionControlsLabels;
  invoke: ReturnType<typeof useWorkbenchToolAccess>["invoke"];
  waitForOperation: HostContextValue["waitForOperation"];
  watchActions: HostContextValue["watchActions"];
};
type ControlAction =
  | { actionId: "session.configure"; params: ConfigureParams }
  | { actionId: "session.control"; params: ControlParams }
  | { actionId: "session.break"; params: BreakParams }
  | { actionId: "session.purge"; params: PurgeParams }
  | { actionId: "tx.drain"; params: DrainParams }
  | { actionId: "tx.waitBoundary"; params: WaitBoundaryParams };

type ActiveControls = SessionControlsProps & { session: SessionSnapshot };
type Configuration = SessionSnapshot["configuration"];
type ConfigurationEdit = {
  draft: Configuration;
  submitted: Configuration;
  snapshot: Configuration;
};

export function SessionControls(props: SessionControlsProps) {
  const { session } = props;
  return session ? (
    <SessionForm
      key={JSON.stringify([
        props.mode ?? "parameters",
        props.contextKey,
        props.target?.hostId,
        session.sessionId,
        session.sessionEpoch,
      ])}
      {...props}
      session={session}
    />
  ) : null;
}

function initialEdit(snapshot: Configuration): ConfigurationEdit {
  return { draft: snapshot, submitted: snapshot, snapshot };
}

// 同一会话换设备时，仅保留各自的参数编辑。确认、观察和在途回调都随设备卸载。
function SessionForm(props: ActiveControls) {
  const { session, labels } = props;
  const { deviceId, configuration } = session;
  const initialState = () => ({
    deviceId,
    edit: initialEdit(configuration),
    other: new Map<string, ConfigurationEdit>(),
  });
  const [state, setState] = useState(initialState);
  const { edit, other } = state;
  const [trialBusy, setTrialBusy] = useState(false);
  const leased =
    session.lease?.state === "active" || session.lease?.state === "revoking";
  const trialHeld =
    trialBusy || (leased && session.lease?.kind === "configuration_trial");
  function update(change: (current: ConfigurationEdit) => ConfigurationEdit) {
    setState((current) =>
      current.deviceId === deviceId
        ? { ...current, edit: change(current.edit) }
        : current,
    );
  }
  const dirty = !sameSerialConfiguration(edit.draft, edit.submitted);
  if (state.deviceId !== deviceId) {
    const remaining = new Map(other);
    if (dirty) remaining.set(state.deviceId, edit);
    remaining.delete(deviceId);
    setState({
      deviceId,
      edit: other.get(deviceId) ?? initialEdit(configuration),
      other: remaining,
    });
  } else if (
    !trialHeld &&
    !sameSerialConfiguration(configuration, edit.snapshot)
  ) {
    // 其他视图也能改参数。只让未编辑的字段跟随最新确认值。
    update(({ draft, submitted }) => {
      const next = { ...configuration };
      for (const field of CONFIG_FIELDS)
        if (draft[field] !== submitted[field])
          Object.assign(next, { [field]: draft[field] });
      return { ...initialEdit(configuration), draft: next };
    });
  }
  const otherDevices = [...other.keys()];
  const dirtyDevices = dirty ? [...otherDevices, deviceId] : otherDevices;
  useUnsavedWork({
    id: `session-configuration-${session.sessionId}-${session.sessionEpoch}`,
    label: otherDevices.length
      ? [labels.configuration, ...dirtyDevices].join(" · ")
      : labels.configuration,
    dirty: props.mode !== "controls" && dirtyDevices.length > 0,
    discard: () => setState(initialState()),
  });
  return (
    <>
      {otherDevices.length > 0 && (
        <p
          className="mb-2 max-h-[12dvh] shrink-0 overflow-y-auto text-xs wrap-anywhere"
          role="status"
        >
          {labels.otherConfigurationDrafts}{" "}
          <bdi>{otherDevices.join(" · ")}</bdi>
        </p>
      )}
      <ControlsForm
        {...props}
        key={deviceId}
        draft={edit.draft}
        submitted={edit.submitted}
        setDraft={(draft) => update((current) => ({ ...current, draft }))}
        setSubmitted={(confirm) =>
          update((current) => ({
            ...current,
            submitted: confirm(current.submitted),
          }))
        }
        leased={leased}
        trialHeld={trialHeld}
        setTrialBusy={setTrialBusy}
      />
    </>
  );
}

function DurationField({
  disabled = false,
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  error: string;
}) {
  const id = useId();
  const invalid = !validDuration(value);
  return (
    <>
      <label>
        {label}
        <SingleTokenInput
          disabled={disabled}
          inputMode="numeric"
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? id : undefined}
          onValueChange={onChange}
        />
      </label>
      {invalid && (
        <p
          id={id}
          role="alert"
          className="text-xs text-destructive wrap-anywhere"
        >
          {error}
        </p>
      )}
    </>
  );
}

function ControlsForm({
  draft,
  submitted,
  setDraft,
  setSubmitted,
  leased,
  trialHeld,
  setTrialBusy,
  baudTrial,
  mode = "parameters",
  portName,
  readInputs,
  readQueue,
  session,
  target,
  operations,
  disabled = false,
  labels,
  invoke,
  waitForOperation,
  watchActions,
  onCancelOperation,
  onConfigurationApplied,
  writeWaitMode,
  onWriteWaitModeChange,
  writeWaitLabels,
}: ActiveControls & {
  draft: Configuration;
  submitted: Configuration;
  setDraft: (draft: Configuration) => void;
  setSubmitted: (confirm: (previous: Configuration) => Configuration) => void;
  leased: boolean;
  trialHeld: boolean;
  setTrialBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const lastField = useRef<HTMLElement | null>(null);
  const [lastReceipt, setLastReceipt] = useState<Operation>();
  const configurationRevision = useRef(session.configurationRevision);
  useLayoutEffect(() => {
    configurationRevision.current = session.configurationRevision;
  }, [session.configurationRevision]);
  const [breakDuration, setBreakDuration] = useState("100");
  const [customWriteWait, setWriteWait] = useState<string>();
  const writeWait = customWriteWait ?? session.configuration.writeWaitMs;
  const [queueWait, setQueueWait] = useState("1000");
  const [throughDraft, setThroughOperation] = useState("");
  const throughOperation = throughDraft.trim();
  const [direction, setDirection] = useState<PurgeParams["direction"]>("both");
  const [scope, setScope] = useState<PurgeParams["scope"]>("both");
  const [locallyBusy, setBusy] = useState(false);
  const [showingReceipts, setShowingReceipts] = useState(false);
  const [submittedControl, setSubmittedControl] = useState<
    Pick<Operation, "operationId" | "actionId"> & {
      wait?: Operation;
      throughOperationId?: string;
    }
  >();
  const [lineReceipts, setLineReceipts] = useState<
    Partial<Record<ControlParams["line"], ControlReceipt>>
  >({});
  const [pendingLine, setPendingLine] = useState<ControlParams>();
  const [error, setError] = useState<{
    code: string;
    eventKey?: string;
    occurrence: number;
  }>();
  const failureIndex = useRef(0);
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);
  const pendingConfiguration = session.txGate === "configuration_pending";
  const configurable = session.capabilities.configuration;
  // 应用队列等待不写设备，Host 允许只读会话按独立授权等待。
  const boundaryBlocked = trialHeld || disabled || session.state !== "open";
  const blocked =
    boundaryBlocked ||
    session.readOnly ||
    (session.txGate !== "ready" &&
      !(mode === "parameters" && pendingConfiguration)) ||
    session.controlState === "unknown";
  const checking = useRef<AbortController | null>(null);
  const [configurationRequest, setConfigurationRequest] = useState<
    "checking" | Configuration
  >();
  const checkingConfiguration = configurationRequest === "checking";
  const stopCheck = useCallback(() => {
    const controller = checking.current;
    if (!controller) return;
    checking.current = null;
    controller.abort();
    setConfigurationRequest(undefined);
    if (pending.current === controller) {
      pending.current = null;
      setBusy(false);
    }
  }, []);
  useBeforeWorkbenchLeave(stopCheck);
  useLayoutEffect(
    () => () => stopCheck(),
    [stopCheck, draft, blocked, configurable, session.revision],
  );
  const invalid = !validSerialConfiguration(draft);
  const dirty = !sameSerialConfiguration(draft, submitted);
  function differences(values: Configuration) {
    return CONFIG_FIELDS.filter((field) => draft[field] !== values[field])
      .map(
        (field) =>
          labels[field] +
          " " +
          configurationValue(field, values[field], labels),
      )
      .join(" · ");
  }
  // 等回执时仍可编辑，只列出本次提交与当前输入不同的值。
  const configurationStatus = checkingConfiguration
    ? labels.checkingConfiguration
    : configurationRequest
      ? [labels.applyingConfiguration, differences(configurationRequest)]
          .filter(Boolean)
          .join(" · ")
      : undefined;
  const baselineId =
    dirty || configurationStatus ? id + "-baseline" : undefined;
  const hostId =
    target?.kind === "session" &&
    target.id === session.sessionId &&
    target.sessionId === session.sessionId &&
    target.sessionEpoch === session.sessionEpoch
      ? target.hostId
      : undefined;
  const actionTarget = useMemo<Target | undefined>(
    () =>
      hostId === undefined
        ? undefined
        : {
            hostId,
            kind: "session",
            id: session.sessionId,
            sessionId: session.sessionId,
            sessionEpoch: session.sessionEpoch,
          },
    [hostId, session.sessionId, session.sessionEpoch],
  );
  // Host 按最后更新时间追加。回执和截止候选统一按受理时间倒序，同毫秒保留最近更新的项在前。
  const targetOperations = useMemo(
    () =>
      operations
        .filter((operation) => matchesSessionOperation(operation, actionTarget))
        .reverse()
        .sort((a, b) => Date.parse(b.acceptedAt) - Date.parse(a.acceptedAt)),
    [operations, actionTarget],
  );
  const sessionOperations = targetOperations.filter((operation) =>
    [
      "session.configure",
      "session.control",
      "session.break",
      "session.purge",
      "tx.drain",
      "tx.waitBoundary",
    ].includes(operation.actionId),
  );
  const busy =
    locallyBusy ||
    sessionOperations.some((operation) => isOperationActive(operation.state));
  const configurations =
    mode === "parameters"
      ? sessionOperations.filter(
          (entry) => entry.actionId === "session.configure",
        )
      : [];
  // 取消只针对本面板接纳的操作，恢复依据当前配置修订，也适用于其他客户端的更改。
  const submittedOperation = sessionOperations.find(
    (entry) =>
      entry.operationId === submittedControl?.operationId &&
      entry.actionId === submittedControl.actionId,
  );
  const showRecovery = mode === "parameters" && pendingConfiguration && !busy;
  const pendingReceipt = showRecovery
    ? configurations.find(
        (entry) =>
          entry.result?.kind === "configuration" &&
          entry.result.value.txGate === "configuration_pending" &&
          entry.result.value.revision === session.configurationRevision,
      )
    : undefined;
  const receiptToShow =
    pendingReceipt ??
    (!busy &&
    lastReceipt?.result?.kind === "configuration" &&
    BigInt(lastReceipt.result.value.revision) >=
      BigInt(session.configurationRevision)
      ? lastReceipt
      : undefined);
  const inputs = useMemo<readonly HostActionCheckInput[]>(() => {
    if (!actionTarget || boundaryBlocked) return [];
    const actions: ControlAction[] = [];
    if (mode === "parameters")
      return blocked || invalid || !configurable
        ? []
        : [
            {
              actionId: "session.configure",
              params: { requested: draft },
              target: actionTarget,
            },
          ];
    if (!blocked) {
      for (const line of ["dtr", "rts"] as const)
        for (const value of [true, false])
          actions.push({
            actionId: "session.control",
            params: { line, value },
          });
      if (validDuration(breakDuration))
        actions.push({
          actionId: "session.break",
          params: { durationMs: breakDuration },
        });
      actions.push({ actionId: "session.purge", params: { direction, scope } });
      if (validDuration(writeWait))
        actions.push({
          actionId: "tx.drain",
          params: { writeWaitMs: writeWait },
        });
    }
    if (validBoundaryId(throughOperation) && validDuration(queueWait))
      actions.push({
        actionId: "tx.waitBoundary",
        params: {
          throughOperationId: throughOperation,
          queueWaitMs: queueWait,
        },
      });
    return actions.map((action) => ({ ...action, target: actionTarget }));
  }, [
    actionTarget,
    configurable,
    invalid,
    draft,
    breakDuration,
    direction,
    scope,
    writeWait,
    throughOperation,
    queueWait,
    mode,
    blocked,
    boundaryBlocked,
  ]);
  const [availability, setAvailability] = useState<{
    inputs: readonly HostActionCheckInput[];
    watchActions: HostContextValue["watchActions"];
    values: readonly HostActionAvailability[];
  }>();
  useEffect(() => {
    if (inputs.length === 0) return;
    let active = true;
    const stop = watchActions(inputs, (values) => {
      if (active) setAvailability({ inputs, watchActions, values });
    });
    return () => {
      active = false;
      stop();
    };
  }, [inputs, watchActions]);
  const { flowControl } = session.configuration;
  const lineOwners = {
    dtr: flowControl === "dsrDtr" ? "dsrDtr" : undefined,
    rts: session.capabilities.driverRs485
      ? "driver"
      : flowControl === "rtsCts"
        ? "rtsCts"
        : undefined,
  } as const;
  function canAct(action: ControlAction) {
    if (
      (action.actionId === "tx.waitBoundary" ? boundaryBlocked : blocked) ||
      busy ||
      !actionTarget ||
      availability?.inputs !== inputs ||
      availability.watchActions !== watchActions
    )
      return false;
    switch (action.actionId) {
      case "session.configure":
        if (invalid || !configurable) return false;
        break;
      case "session.control":
        if (
          !session.capabilities[action.params.line] ||
          lineOwners[action.params.line] !== undefined
        )
          return false;
        break;
      case "session.break":
        if (
          !session.capabilities.finiteBreak ||
          !validDuration(action.params.durationMs)
        )
          return false;
        break;
      case "session.purge":
        if (
          (action.params.direction !== "tx" && !session.capabilities.purgeRx) ||
          (action.params.direction !== "rx" && !session.capabilities.purgeTx)
        )
          return false;
        break;
      case "tx.drain":
        if (
          !session.capabilities.drain ||
          !validDuration(action.params.writeWaitMs)
        )
          return false;
        break;
      case "tx.waitBoundary":
        if (
          !validBoundaryId(action.params.throughOperationId) ||
          !validDuration(action.params.queueWaitMs)
        )
          return false;
        break;
    }
    const key = JSON.stringify({ ...action, target: actionTarget });
    return availability.values.some(
      (value) =>
        JSON.stringify(value.input) === key &&
        // 观察过期不能吞掉用户点击；工具入口对本次输入重新检查，Host 接纳仍验权。
        value.result?.allowed !== false &&
        !value.error,
    );
  }
  const returnAction = useRef<HTMLButtonElement | null>(null);
  // 原按钮禁用期间，嵌套确认框可能先把焦点交回控制页。用户已移到其他控件时保留新位置。
  const focusAction = useCallback((button: HTMLButtonElement | null) => {
    const origin = returnAction.current;
    if (!origin?.isConnected || !button || button.matches(":disabled")) return;
    const doc = origin.ownerDocument;
    const active = doc.activeElement;
    if (
      active === doc.body ||
      active === origin ||
      active === origin.closest('[role="tabpanel"]') ||
      active === origin.closest('[role="dialog"]')
    )
      button.focus();
  }, []);
  useLayoutEffect(() => {
    if (busy) return;
    focusAction(returnAction.current);
    returnAction.current = null;
  }, [busy, focusAction]);
  function runControl(action: ControlAction, origin: HTMLButtonElement | null) {
    returnAction.current = origin;
    run(() => act(action));
  }
  function controlButton(action: ControlAction) {
    return {
      disabled: !canAct(action),
      onClick: (event: MouseEvent<HTMLButtonElement>) =>
        runControl(action, event.currentTarget),
    };
  }
  function lineLabel({ line, value }: ControlParams) {
    return labels[`${line}${value ? "On" : "Off"}`];
  }

  async function act(action: ControlAction, signal?: AbortSignal) {
    if (!mounted.current || pending.current || !canAct(action) || !actionTarget)
      throw { code: "ACTION_UNAVAILABLE" };
    const controller = new AbortController();
    pending.current = controller;
    const combined = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    setBusy(true);
    if (action.actionId === "session.control") {
      setPendingLine(action.params);
      setLineReceipts((previous) => ({
        ...previous,
        [action.params.line]: undefined,
      }));
    }
    const trackTerminal =
      action.actionId === "session.configure" ||
      action.actionId === "session.break" ||
      action.actionId === "tx.waitBoundary" ||
      action.actionId === "tx.drain";
    setSubmittedControl(undefined);
    setLastReceipt(undefined);
    setError(undefined);
    // 只有授权检查可以直接撤回。提交后跟随操作回执，请求取消另走 Host。
    function finishCheck() {
      if (
        checking.current !== controller ||
        action.actionId !== "session.configure"
      )
        return;
      checking.current = null;
      setConfigurationRequest(action.params.requested);
    }
    try {
      const input = {
        ...action,
        target: actionTarget,
        expectedRevision: session.revision,
        executionMode: "interactive" as const,
      };
      const configuring = action.actionId === "session.configure";
      if (configuring) {
        checking.current = controller;
        setConfigurationRequest("checking");
      }
      const operation = configuring
        ? await invoke(input, combined, finishCheck)
        : await invoke(input, combined);
      finishCheck();
      combined.throwIfAborted();
      if (trackTerminal)
        setSubmittedControl({
          operationId: operation.operationId,
          actionId: action.actionId,
        });
      else if (operation.error)
        throw {
          code: operation.error.code,
          operationId: operation.operationId,
          executionHostId: operation.executionHostId,
        };
      // 取消接纳后仍要等控制操作的真实终态。
      const terminal = await waitForOperation(
        operation,
        combined,
        trackTerminal ? "terminal" : "succeeded",
      );
      combined.throwIfAborted();
      if (
        !mounted.current ||
        terminal.operationId !== operation.operationId ||
        terminal.actionId !== action.actionId ||
        !matchesSessionOperation(terminal, actionTarget)
      )
        throw { code: "INVALID_OPERATION_RESULT" };
      if (
        action.actionId === "tx.waitBoundary" ||
        action.actionId === "tx.drain"
      ) {
        if (
          action.actionId === "tx.waitBoundary" &&
          terminal.result?.kind === "boundary" &&
          terminal.result.value.throughOperationId !==
            action.params.throughOperationId
        )
          throw { code: "INVALID_OPERATION_RESULT" };
        // 超时回执可缺少 result。保留提交时的截止位置，不从可编辑草稿或历史记录猜测。
        setSubmittedControl({
          operationId: terminal.operationId,
          actionId: terminal.actionId,
          wait: terminal,
          throughOperationId:
            action.actionId === "tx.waitBoundary"
              ? action.params.throughOperationId
              : undefined,
        });
      }
      if (
        trackTerminal &&
        terminal.state === "cancelled" &&
        (!terminal.error || terminal.error.code === "CANCELLED")
      )
        return terminal;
      if (terminal.error)
        throw {
          code: terminal.error.code,
          operationId: terminal.operationId,
          executionHostId: terminal.executionHostId,
        };
      if (
        terminal.state !== "succeeded" &&
        !(
          action.actionId === "session.configure" &&
          terminal.state === "unknown"
        )
      )
        throw { code: "INVALID_OPERATION_RESULT" };
      if (
        action.actionId === "session.control" &&
        terminal.result?.kind === "control"
      ) {
        const receipt = terminal.result.value;
        if (
          receipt.line !== action.params.line ||
          receipt.requested !== action.params.value
        )
          throw { code: "INVALID_OPERATION_RESULT" };
        setLineReceipts((previous) => ({
          ...previous,
          [receipt.line]: receipt,
        }));
        const { mismatch } = describeControlReceipt(receipt, labels);
        if (mismatch) {
          const message = [
            lineLabel(action.params),
            labels.rejected,
            `${labels.actual}: ${receipt.actual ? labels.on : labels.off}`,
          ].join(" · ");
          notifyWorkbenchFailure(
            operationFailureKey(terminal),
            { module: "serial", level: "warning", message },
            "preferred",
          );
        }
      }
      if (action.actionId === "session.configure") {
        if (
          terminal.result?.kind !== "configuration" ||
          !sameSerialConfiguration(
            terminal.result.value.requested,
            action.params.requested,
          )
        )
          throw {
            code: "INVALID_OPERATION_RESULT",
          };
        const receipt = terminal.result.value;
        // 其他控制操作也会推进会话修订号，只按配置修订号判断回执是否过期。
        if (BigInt(receipt.revision) < BigInt(configurationRevision.current))
          return terminal;
        setLastReceipt(terminal);
        const applied = CONFIG_FIELDS.filter((field) => {
          const matches = receipt.fields.filter(
            (value) => value.field === field,
          );
          const actual = matches[0];
          const readback = receipt.readback[field];
          const requested = action.params.requested[field];
          return (
            matches.length === 1 &&
            actual?.status === "applied" &&
            (actual.actual ?? readback) === requested &&
            (readback === undefined || readback === requested)
          );
        });
        if (
          terminal.state === "succeeded" &&
          receipt.txGate === "ready" &&
          applied.length === CONFIG_FIELDS.length
        ) {
          onConfigurationApplied?.({ ...action.params.requested });
        }
        setSubmitted((previous) => {
          const confirmed = { ...previous };
          for (const field of applied)
            Object.assign(confirmed, {
              [field]: action.params.requested[field],
            });
          return confirmed;
        });
        return terminal;
      }
      return terminal;
    } finally {
      if (checking.current === controller) checking.current = null;
      if (pending.current === controller) {
        if (action.actionId === "session.configure")
          setConfigurationRequest(undefined);
        pending.current = null;
        if (mounted.current && !controller.signal.aborted) setBusy(false);
        setPendingLine(undefined);
      }
    }
  }
  async function apply(signal?: AbortSignal) {
    if (invalid || !configurable) throw { code: "INVALID_ARGUMENT" };
    const snapshot = { ...draft };
    await act(
      { actionId: "session.configure", params: { requested: snapshot } },
      signal,
    );
  }
  function run(action: () => Promise<unknown>) {
    void action().catch((reason: unknown) => {
      if (
        mounted.current &&
        !(reason instanceof Error && reason.name === "AbortError")
      )
        setError({
          code: nativeErrorCode(reason) ?? "INTERNAL",
          occurrence: ++failureIndex.current,
          eventKey: operationFailureEventKey(reason),
        });
    });
  }
  // 历史回执继续可读；只有本次用户请求的失败属于当前故障。
  const fault = error;
  const waiting =
    submittedOperation?.actionId === "tx.waitBoundary" ||
    submittedOperation?.actionId === "tx.drain";
  const wait = submittedControl?.wait;
  const waitMessage = wait && transmitWaitMessage(wait, labels);
  const inlineFailure =
    !!waitMessage &&
    !!wait &&
    fault?.eventKey === operationFailureKey(wait) &&
    (wait.error?.code === "QUEUE_TIMEOUT" ||
      wait.error?.code === "WRITE_TIMEOUT");
  const cancelAction = onCancelOperation &&
    !wait &&
    submittedOperation &&
    isOperationActive(submittedOperation.state) && (
      <OperationActions
        operation={submittedOperation}
        cancelRef={mode === "controls" ? focusAction : undefined}
        watchActions={watchActions}
        disabled={disabled}
        labels={
          waiting
            ? {
                operation:
                  submittedOperation.actionId === "tx.drain"
                    ? labels.drain
                    : labels.waitBoundary,
                cancel:
                  submittedOperation.actionId === "tx.drain"
                    ? labels.cancelDrain
                    : labels.cancelBoundary,
                cancelRequested: labels.cancelWaitPending,
              }
            : {
                operation:
                  mode === "controls"
                    ? labels.finiteBreak
                    : labels.configuration,
                cancel:
                  mode === "controls"
                    ? labels.stopBreak
                    : labels.cancelConfiguration,
                cancelRequested:
                  mode === "controls"
                    ? labels.stoppingBreak
                    : labels.operationText.states.cancel_requested,
              }
        }
        formatError={labels.failure}
        onCancel={(_, signal) => onCancelOperation(submittedOperation, signal)}
      />
    );
  return (
    <section
      aria-label={labels.sessionControls}
      data-panel-id="session-controls"
      className="workbench-tool-form workbench-tool-form-fixed"
      aria-busy={busy}
    >
      <h2 className="sr-only">{labels.sessionControls}</h2>
      <WorkbenchNotice
        noticeKey={`session-controls:${fault?.occurrence ?? "none"}`}
        eventKey={fault?.eventKey}
        inline={inlineFailure}
        log={
          fault
            ? {
                module: "serial",
                level: "error",
                code: fault.code,
                message:
                  inlineFailure && waitMessage
                    ? waitMessage
                    : labels.failure(fault.code),
              }
            : undefined
        }
      >
        {fault ? <span role="alert">{labels.failure(fault.code)}</span> : null}
      </WorkbenchNotice>
      <div
        className={
          mode === "controls"
            ? "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto"
            : "workbench-tool-page grid content-start flex-1 gap-3"
        }
      >
        {/* 已打开且有端口名时，控制页的连接摘要已标明只读。 */}
        {session.readOnly &&
          !(mode === "controls" && portName && session.state === "open") && (
            <p role="status">{labels.readOnly}</p>
          )}
        {session.txGate !== "ready" && (
          <p role="status" id={`${id}-gate`}>
            {labels.gates[session.txGate]}
          </p>
        )}
        {!waiting && submittedOperation?.state === "cancelled" && (
          <p role="status">{labels.operationText.states.cancelled}</p>
        )}
        {(showRecovery || receiptToShow) && (
          <div className="space-y-2 text-sm">
            {showRecovery && <p>{labels.pendingConfigurationHint}</p>}
            {receiptToShow && (
              <details>
                <summary className="cursor-pointer font-medium">
                  {labels.configurationReceipt}
                </summary>
                <SessionControlReceipts
                  operations={[receiptToShow]}
                  labels={labels}
                />
              </details>
            )}
          </div>
        )}
        {mode === "parameters" && (
          <fieldset
            disabled={disabled || session.readOnly || trialHeld}
            onFocusCapture={(event) => {
              if (event.target.matches('input,[role="combobox"]'))
                lastField.current = event.target;
            }}
          >
            {configurable ? (
              <legend>{labels.configuration}</legend>
            ) : (
              <p role="status">
                {labels.configurationUnavailable ?? labels.unavailable}
              </p>
            )}
            <SerialConfigurationFields
              validation={{
                baud: labels.invalidBaud,
                baudTooLarge: labels.baudTooLarge,
                duration: labels.invalidDuration,
              }}
              mode={configurable ? "all" : "waitMode"}
              driverOwnsRts={!!session.capabilities.driverRs485}
              id={id}
              value={draft}
              onChange={setDraft}
              labels={labels}
              disabled={disabled || session.readOnly || trialHeld}
              writeWaitMode={writeWaitMode}
              onWriteWaitModeChange={onWriteWaitModeChange}
              writeWaitLabels={writeWaitLabels}
            />
          </fieldset>
        )}
        {mode === "parameters" && configurable && actionTarget && baudTrial && (
          <BaudTrialPanel
            access={baudTrial}
            session={session}
            target={actionTarget}
            dirty={dirty}
            disabled={blocked || busy || pendingConfiguration || leased}
            onBusy={setTrialBusy}
            onApply={(baudRate) => {
              setDraft({ ...draft, baudRate });
              document.getElementById(id + "-baud")?.focus();
            }}
          />
        )}
        {mode === "controls" && (
          <Tabs
            defaultValue="controls"
            onValueChange={(value) => setShowingReceipts(value === "receipts")}
            className="workbench-session-tools min-h-24 flex-1"
            onKeyDownCapture={guardControlActivation}
          >
            <TabsList>
              <TabsTrigger value="controls">{labels.controlLines}</TabsTrigger>
              <TabsTrigger value="receipts">
                {labels.receipt} ({sessionOperations.length})
              </TabsTrigger>
            </TabsList>
            <TabsContent value="controls">
              <div className="grid min-w-0 gap-3">
                <fieldset
                  className="workbench-connection-fields"
                  disabled={boundaryBlocked || busy}
                >
                  <legend className="sr-only">{labels.controlLines}</legend>
                  <div className="grid min-w-0 items-start gap-2 @sm/workbench-tool:grid-cols-2">
                    {(["dtr", "rts"] as const).map((line) => {
                      const owner = lineOwners[line];
                      const hintId =
                        owner !== undefined ? id + "-owner-" + line : undefined;
                      return (
                        <div
                          key={line}
                          role="group"
                          aria-label={line.toUpperCase()}
                          className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-1"
                        >
                          {([true, false] as const).map((value) => (
                            <Button
                              key={String(value)}
                              size="sm"
                              variant="outline"
                              aria-describedby={hintId}
                              {...controlButton({
                                actionId: "session.control",
                                params: { line, value },
                              })}
                            >
                              {lineLabel({ line, value })}
                            </Button>
                          ))}
                          {owner !== undefined && (
                            <p
                              id={hintId}
                              className="col-span-2 text-xs text-muted-foreground"
                            >
                              {labels.lineOwner(
                                line.toUpperCase(),
                                labels[owner],
                              )}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {(lineReceipts.dtr || lineReceipts.rts) && (
                    <section
                      aria-label={labels.lastLineReceipts}
                      aria-live="polite"
                      className="mt-2 space-y-1 text-xs"
                    >
                      <h4 className="text-muted-foreground">
                        {labels.lastLineReceipts}
                      </h4>
                      {[lineReceipts.dtr, lineReceipts.rts].map(
                        (receipt) =>
                          receipt && (
                            <p key={receipt.line}>
                              {describeControlReceipt(receipt, labels).message}
                            </p>
                          ),
                      )}
                    </section>
                  )}
                  {pendingLine && (
                    <p
                      role="status"
                      className="mt-2 text-sm text-muted-foreground"
                    >
                      {labels.waitingLine(lineLabel(pendingLine))}
                    </p>
                  )}
                  <div className="workbench-session-actions mt-2">
                    <div className="workbench-form-fields">
                      <DurationField
                        disabled={blocked || !session.capabilities.finiteBreak}
                        label={labels.breakDuration}
                        value={breakDuration}
                        onChange={setBreakDuration}
                        error={labels.invalidDuration}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        {...controlButton({
                          actionId: "session.break",
                          params: { durationMs: breakDuration },
                        })}
                      >
                        {labels.finiteBreak}
                      </Button>
                    </div>
                    <div
                      className="workbench-form-fields"
                      role="group"
                      aria-label={labels.drain}
                    >
                      <DurationField
                        disabled={blocked || !session.capabilities.drain}
                        label={labels.drainTimeout}
                        value={writeWait}
                        onChange={setWriteWait}
                        error={labels.invalidDuration}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        aria-describedby={id + "-drain-hint"}
                        {...controlButton({
                          actionId: "tx.drain",
                          params: { writeWaitMs: writeWait },
                        })}
                      >
                        {labels.drain}
                      </Button>
                      <p
                        id={id + "-drain-hint"}
                        className="workbench-wait-hint text-xs text-muted-foreground"
                      >
                        {session.capabilities.drain
                          ? labels.drainHint
                          : labels.drainUnavailable}
                      </p>
                    </div>
                    <div
                      className="workbench-form-fields"
                      role="group"
                      aria-label={labels.waitBoundary}
                    >
                      <BoundaryField
                        operations={targetOperations}
                        value={throughDraft}
                        onChange={setThroughOperation}
                        labels={labels}
                        disabled={boundaryBlocked || busy}
                      />
                      <DurationField
                        label={labels.queueWaitMs}
                        value={queueWait}
                        onChange={setQueueWait}
                        error={labels.invalidDuration}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        aria-describedby={id + "-boundary-hint"}
                        {...controlButton({
                          actionId: "tx.waitBoundary",
                          params: {
                            throughOperationId: throughOperation,
                            queueWaitMs: queueWait,
                          },
                        })}
                      >
                        {labels.waitBoundary}
                      </Button>
                      <p
                        id={id + "-boundary-hint"}
                        className="workbench-wait-hint text-xs text-muted-foreground"
                      >
                        {labels.boundaryHint}
                      </p>
                    </div>
                    <div className="workbench-form-fields">
                      <label>
                        {labels.purgeDirection}
                        <OptionsSelect<PurgeParams["direction"]>
                          label={labels.purgeDirection}
                          value={direction}
                          onValueChange={setDirection}
                          disabled={blocked || busy}
                          options={(["rx", "tx", "both"] as const).map(
                            (value) => ({
                              value,
                              label: labels[value],
                            }),
                          )}
                        />
                      </label>
                      <label>
                        {labels.purgeScope}
                        <OptionsSelect<PurgeParams["scope"]>
                          label={labels.purgeScope}
                          value={scope}
                          onValueChange={setScope}
                          disabled={blocked || busy}
                          options={(
                            ["application", "driver", "both"] as const
                          ).map((value) => ({
                            value,
                            label: purgeScopeLabel(value, labels),
                          }))}
                        />
                      </label>
                      <QueuePurge
                        port={portName || session.deviceId}
                        host={hostId}
                        revision={session.revision}
                        params={{ direction, scope }}
                        labels={labels}
                        disabled={
                          !canAct({
                            actionId: "session.purge",
                            params: { direction, scope },
                          })
                        }
                        onConfirm={(origin) =>
                          runControl(
                            {
                              actionId: "session.purge",
                              params: { direction, scope },
                            },
                            origin,
                          )
                        }
                      />
                    </div>
                  </div>
                </fieldset>
                {readQueue &&
                  actionTarget &&
                  !disabled &&
                  session.state === "open" &&
                  session.capabilities.queueStatus && (
                    <SessionQueueWait
                      target={actionTarget}
                      read={readQueue}
                      watchActions={watchActions}
                      labels={labels}
                    />
                  )}
                <SessionInputSamples
                  target={actionTarget}
                  read={readInputs}
                  connected={!disabled && session.state === "open"}
                  labels={labels}
                />
              </div>
            </TabsContent>
            <TabsContent value="receipts">
              <SessionControlReceipts
                operations={sessionOperations}
                labels={labels}
              />
            </TabsContent>
          </Tabs>
        )}
      </div>
      {mode === "controls" && cancelAction && (
        <div className="workbench-tool-footer">{cancelAction}</div>
      )}
      {mode === "controls" && !showingReceipts && wait && waitMessage && (
        <div className="workbench-tool-footer">
          <div
            className="min-w-0 flex-1 max-h-24 overflow-y-auto"
            role="status"
            aria-label={
              wait.actionId === "tx.drain" ? labels.drain : labels.waitBoundary
            }
          >
            <TransmitWaitResult
              operation={wait}
              labels={labels}
              throughOperationId={submittedControl.throughOperationId}
            />
          </div>
        </div>
      )}
      {mode === "parameters" &&
        (configurable || dirty || submittedOperation) && (
          <div
            className="workbench-tool-footer"
            onKeyDownCapture={guardControlActivation}
          >
            {(configurationStatus || dirty) && (
              <p
                className="me-auto min-w-0 flex-1 basis-full @lg/workbench-tool:basis-44 text-xs wrap-anywhere max-h-[12dvh] overflow-y-auto"
                id={baselineId}
                role="status"
              >
                {configurationStatus ?? (
                  <>
                    <span className="text-muted-foreground">
                      {labels.configurationBaseline}
                    </span>{" "}
                    {differences(submitted)}
                  </>
                )}
              </p>
            )}
            {cancelAction}
            {checkingConfiguration ? (
              <Button
                key="stop-check"
                ref={focusAction}
                variant="outline"
                size="sm"
                aria-describedby={baselineId}
                onClick={stopCheck}
              >
                {labels.stopWaiting}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={!dirty || locallyBusy}
                aria-describedby={baselineId}
                onClick={() => {
                  setDraft(submitted);
                  lastField.current?.focus();
                }}
              >
                {labels.resetConfiguration}
              </Button>
            )}
            {configurable && (
              <Button
                size="sm"
                aria-describedby={
                  [
                    baselineId,
                    session.txGate !== "ready" ? `${id}-gate` : undefined,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                disabled={
                  (!dirty && !pendingConfiguration) ||
                  !canAct({
                    actionId: "session.configure",
                    params: { requested: draft },
                  })
                }
                onClick={(event) => {
                  returnAction.current = event.currentTarget;
                  run(() => apply());
                }}
              >
                {labels.applyConfiguration}
              </Button>
            )}
          </div>
        )}
    </section>
  );
}
