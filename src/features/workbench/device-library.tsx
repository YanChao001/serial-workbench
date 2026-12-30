import { distinctLabels } from "@/lib/distinct-labels";
import { WorkbenchListFilter, plainNavigation } from "./workbench-list-filter";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { useToolAction } from "./transfer-capture-actions";
import { deviceNames } from "./device-names";
import { GuardedActionButton } from "./guarded-action-button";
import { useDeviceChoices } from "./use-device-choices";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import type {
  DeviceDescriptor,
  DeviceFingerprint,
  FavoritesSaveParams,
  RecentList,
  RebindParams,
  WorkspaceDocumentResult,
} from "@serial-workbench/contracts";
import { useRequestLeave, useUnsavedWork } from "@/providers/unsaved-work";
import { UnsavedWorkScopeContext } from "@/providers/unsaved-work-context";
import { stateScopeKey } from "@/lib/host-scope";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
import { nativeErrorCode } from "@/lib/native-error";
import {
  matchesRebind,
  sameJsonValue,
  workspaceViewNames,
} from "./workspace-model";
import { presetDevices, resolveRecentDevice } from "./connection-presets";
import { resolvePresetDevice } from "./view-device";
import {
  DeviceFacts,
  DeviceIdentity,
  identityRows,
  usbHex,
  hasDuplicatePortSerial,
  deviceSourceRows,
} from "./device-identity";
import { SerialTopology } from "./serial-topology";
import { formatSerialLine } from "./serial-configuration";

export type DeviceLibraryLabels = Record<
  | "deviceLibrary"
  | "deviceInformation"
  | "manufacturer"
  | "driver"
  | "usbVid"
  | "usbPid"
  | "serialNumber"
  | "topologyPath"
  | "serialTopology"
  | "identityEvidence"
  | "deviceSource"
  | "portSerialNumber"
  | "duplicatePortSerial"
  | "recentConnections"
  | "favorites"
  | "noRecent"
  | "noBindings"
  | "addFavorite"
  | "removeFavorite"
  | "rebind"
  | "chooseDevice"
  | "binding"
  | "configuration"
  | "refreshRecent"
  | "unavailable"
  | "rebindHelp",
  string
> & {
  editedWhileSaving?: string;
  originalBinding: string;
  replacementDevice: string;
  rebindTargetChanged: string;
  deviceChanged: string;
  onlineDevices: string;
  filterDevices: string;
  noMatchingDevices: string;
  deviceIdentity: string;
  transportName: (transport: DeviceFingerprint["transport"]) => string;
  historicalPort: string;
  savedPort: string;
  portNotRecorded: string;
  serialMatch: string;
  portCandidate: string;
  unmatched: string;
  deviceAvailabilityUnknown: string;
  deviceListStale: string;
  recheckPorts: string;
  checkingPorts: string;
  noDevices: string;
  loading: string;
  retry: string;
  serialIdentity: string;
  topologyIdentity: string;
  unknownIdentity: string;
  virtualDevice: string;
  failure: (code: string) => string;
};
export type DeviceLibraryProps = {
  devices: readonly DeviceDescriptor[];
  workspace?: WorkspaceDocumentResult;
  recent?: RecentList;
  hostId?: string;
  devicesStale?: boolean;
  onRefreshDevices?: () => Promise<void>;
  refreshError?: string;
  reviewBindingId?: string;
  initialBindingId?: string;
  labels: DeviceLibraryLabels;
  disabled?: boolean;
  onSaveFavorites?: (
    base: WorkspaceDocumentResult,
    params: FavoritesSaveParams,
    signal?: AbortSignal,
  ) => Promise<WorkspaceDocumentResult>;
  onRebindDevice?: (
    base: WorkspaceDocumentResult,
    params: RebindParams,
    signal?: AbortSignal,
  ) => Promise<WorkspaceDocumentResult>;
  onAcknowledged?: (result: WorkspaceDocumentResult) => void;
  onRebound?: (selection: RebindParams) => void;
  recentLoading?: boolean;
  recentError?: string;
  onRetryRecent?: () => void;
  portGuide?: (inspect: (deviceId: string) => void) => ReactNode;
  virtualPairs?: { label: string; content: ReactNode };
};
function PortMatch({
  saved,
  current,
  source,
  unknown,
  labels,
}: {
  saved: { portName?: string; fingerprint: DeviceFingerprint };
  current?: DeviceDescriptor;
  source: string;
  unknown: boolean;
  labels: DeviceLibraryLabels;
}) {
  const status = unknown
    ? labels.deviceAvailabilityUnknown
    : !current
      ? labels.unmatched
      : saved.fingerprint.evidence === "serialNumber"
        ? labels.serialMatch
        : labels.portCandidate;
  return (
    <div className="workbench-device-bound-port">
      <span>
        <span className="text-xs text-muted-foreground">{source}</span>{" "}
        <span>{saved.portName ?? labels.portNotRecorded}</span>
      </span>
      <span>
        <span className="text-xs text-muted-foreground">{status}</span>
        {current && current.systemName !== saved.portName && (
          <>
            {" "}
            <span>{current.systemName}</span>
          </>
        )}
      </span>
    </div>
  );
}

export function DeviceLibrary(props: DeviceLibraryProps) {
  return (
    <LibraryContent
      key={JSON.stringify([
        stateScopeKey(props.workspace?.scope),
        props.reviewBindingId,
      ])}
      {...props}
    />
  );
}

type RebindSelection = RebindParams & {
  expectedDevice: NonNullable<RebindParams["expectedDevice"]>;
};
type ExpectedWorkspaceReceipt = {
  revision: string;
  matches: (workspace: WorkspaceDocumentResult) => boolean;
};

function deviceKey({ hostId, deviceId }: DeviceDescriptor) {
  return JSON.stringify([hostId, deviceId]);
}

function filterDevices(devices: readonly DeviceDescriptor[], query: string) {
  const search = query.trim().toLowerCase();
  if (!search) return devices;
  const words = search.split(/\s+/);
  return devices.filter(
    ({
      systemName,
      hostId,
      deviceId,
      manufacturer,
      driver,
      description,
      fingerprint,
    }) => {
      const { vid, pid, serialNumber, topologyPath, transport } = fingerprint;
      const usb = [usbHex(vid), usbHex(pid)].filter(Boolean).join(":");
      const fields = [
        systemName,
        hostId,
        deviceId,
        manufacturer,
        driver,
        description,
        transport,
        serialNumber,
        topologyPath,
        usb,
      ]
        .join(" ")
        .toLowerCase();
      return words.every((word) => fields.includes(word));
    },
  );
}

function DeviceOption({
  device,
  source,
  ...props
}: ComponentProps<typeof Button> & {
  device: DeviceDescriptor;
  source?: string;
}) {
  return (
    <Button
      {...props}
      className={
        source
          ? "workbench-device-option h-auto flex-col items-start gap-0 py-1 text-left"
          : "workbench-device-option"
      }
      size="sm"
      variant="ghost"
    >
      <span className="min-w-0 max-w-full truncate" title={device.systemName}>
        {device.systemName}
      </span>{" "}
      {source && (
        <span className="max-w-full text-muted-foreground text-xs whitespace-normal wrap-anywhere">
          {source}
        </span>
      )}
    </Button>
  );
}

function StaleDirectory({
  labels,
  onRefresh,
  refreshError,
  onFocus,
}: {
  labels: DeviceLibraryLabels;
  onRefresh?: () => Promise<void>;
  refreshError?: string;
  onFocus: (button: HTMLButtonElement) => void;
}) {
  const action = useToolAction((reason) =>
    labels.failure(nativeErrorCode(reason) ?? "OPERATION_FAILED"),
  );
  const failure = action.busy ? undefined : (refreshError ?? action.error);
  return (
    <div className="flex items-center gap-2 text-sm">
      <WorkbenchNotice
        inline
        noticeKey="device-list:stale"
        log={{
          module: "connection",
          level: "warning",
          message: labels.deviceListStale,
        }}
      >
        {labels.deviceListStale}
      </WorkbenchNotice>
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p role="status">{labels.deviceListStale}</p>
        {failure && (
          <p role="alert" className="text-destructive">
            {failure}
          </p>
        )}
      </div>
      {onRefresh && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-busy={action.busy || undefined}
          aria-disabled={action.busy || undefined}
          onKeyDownCapture={guardControlActivation}
          onFocus={(event) => onFocus(event.currentTarget)}
          onClick={() => void action.run(onRefresh)}
        >
          {action.busy ? labels.checkingPorts : labels.recheckPorts}
        </Button>
      )}
    </div>
  );
}

function LibraryContent({
  devices,
  workspace,
  recent,
  hostId,
  devicesStale,
  onRefreshDevices,
  refreshError,
  reviewBindingId,
  initialBindingId,
  labels,
  disabled = false,
  onSaveFavorites,
  onRebindDevice,
  onAcknowledged,
  onRebound,
  recentLoading,
  recentError,
  onRetryRecent,
  portGuide,
  virtualPairs,
}: DeviceLibraryProps) {
  const [activeDevice, setActiveDevice] = useState<string>();
  // 从搜索框进入结果只预览。刷新重排时跟随该设备，改筛选时仍可找回原选择。
  const [previewDevice, setPreviewDevice] = useState<string>();
  function selectDevice(key: string) {
    setPreviewDevice(undefined);
    setActiveDevice(key);
  }
  const { source: sourceFor } = useMemo(() => deviceNames(devices), [devices]);
  const [query, setQuery] = useState("");
  const visibleDevices = useMemo(
    () => filterDevices(devices, query),
    [devices, query],
  );
  const selectedDevice =
    visibleDevices.find(
      (device) => deviceKey(device) === (previewDevice ?? activeDevice),
    ) ?? visibleDevices[0];
  const tabs = useRef<HTMLDivElement>(null);
  const refreshButton = useRef<HTMLButtonElement | null>(null);
  const online = useRef<HTMLDivElement>(null);
  const focusedDevice = useRef<HTMLElement | null>(null);
  const currentButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inspectKey = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (refreshButton.current && !refreshButton.current.isConnected) {
      refreshButton.current = null;
      if (window.document.activeElement === window.document.body)
        tabs.current
          ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          ?.focus();
    }
    // 设备消失时只接回已丢失的焦点，避免让下一台设备接收用户按键。
    if (focusedDevice.current && !focusedDevice.current.isConnected) {
      focusedDevice.current = null;
      if (window.document.activeElement === window.document.body)
        online.current
          ?.querySelector<HTMLInputElement>('input[type="search"]')
          ?.focus();
    }
    if (!inspectKey.current) return;
    if (
      !devicesStale &&
      selectedDevice &&
      deviceKey(selectedDevice) === inspectKey.current
    )
      heading.current?.focus();
    inspectKey.current = undefined;
  });
  function inspectPort(deviceId: string) {
    if (devicesStale || disabled) return;
    const device = devices.find(
      (item) =>
        item.hostId === hostId &&
        item.deviceId === deviceId &&
        item.fingerprint.transport === "serial",
    );
    if (!device) return;
    const key = deviceKey(device);
    if (device === selectedDevice) heading.current?.focus();
    else inspectKey.current = key;
    if (!visibleDevices.includes(device)) setQuery("");
    selectDevice(key);
  }
  const scope = useContext(UnsavedWorkScopeContext);
  const requestLeave = useRequestLeave();
  const bindingPicker = useRef<HTMLButtonElement>(null);
  const [activeBinding, setActiveBinding] = useState(
    reviewBindingId ?? initialBindingId,
  );
  const [choice, setChoice] = useState<
    RebindSelection | { bindingId: string }
  >();
  const selection = choice && "expectedDevice" in choice ? choice : undefined;
  const latestSelection = useRef(selection);
  useLayoutEffect(() => {
    latestSelection.current = selection;
  }, [selection]);
  const [confirmed, setConfirmed] = useState(workspace);
  const incomingRevision = workspace?.document.revision;
  const previousRevision = useRef(incomingRevision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [eventKey, setEventKey] = useState<string>();
  const [failureIndex, setFailureIndex] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const expectedReceipt = useRef<ExpectedWorkspaceReceipt | undefined>(
    undefined,
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (previousRevision.current !== incomingRevision) {
      previousRevision.current = incomingRevision;
      const receipt = expectedReceipt.current;
      // Host 可先发布工作区变更，再把同一次提交的结果交给本地等待者。
      if (
        !workspace ||
        !receipt ||
        receipt.revision !== incomingRevision ||
        !receipt.matches(workspace)
      )
        pending.current?.abort();
      setConfirmed(workspace);
      setError(undefined);
      setEventKey(undefined);
    }
  }, [incomingRevision, workspace]);
  const document = confirmed?.document.value;
  const bindings = document?.bindings ?? [];
  const binding =
    bindings.find((item) => item.bindingId === activeBinding) ?? bindings[0];
  const { byBinding } = workspaceViewNames(document?.views ?? []);
  const names = distinctLabels(
    bindings.map((item, index) => ({
      value: item.bindingId,
      label: byBinding.get(item.bindingId) ?? `${labels.binding} ${index + 1}`,
    })),
  );
  const bindingName = names.find(
    (item) => item.value === binding?.bindingId,
  )?.label;
  const directoryHost = hostId ?? confirmed?.scope.target.hostId;
  const eligible =
    devicesStale || !directoryHost ? [] : presetDevices(devices, directoryHost);
  const currentBindingDevice =
    binding &&
    resolvePresetDevice(
      binding,
      eligible,
      document?.views.find((view) => view.bindingId === binding.bindingId)
        ?.name,
    );
  const rebindDevices = devicesStale
    ? []
    : devices.filter(
        (device) =>
          device.hostId === confirmed?.scope.target.hostId &&
          device.fingerprint.transport !== "plugin",
      );
  const matchingCandidate = selection && availableCandidate(selection);
  // 目录过期、设备消失或证据变化后仅保留提示归属。原信息再次出现也须手动重选。
  if (selection && !matchingCandidate)
    setChoice({ bindingId: selection.bindingId });
  const currentSelection =
    choice?.bindingId === binding?.bindingId ? choice : undefined;
  const confirmedCandidate = currentSelection && matchingCandidate;
  const favorite =
    binding && document?.favoriteBindingIds.includes(binding.bindingId);
  const blocked = disabled || !confirmed;
  const replacement = useRef<HTMLElement>(null);
  const changeHint = useId();
  const originalId = useId();
  const replacementId = useId();
  const actionScope = [
    binding?.bindingId,
    confirmed?.document.revision,
    blocked,
    busy,
  ];
  const candidates = useDeviceChoices(rebindDevices);
  const unavailable = blocked || !onRebindDevice || !rebindDevices.length;
  if (candidates.open && (unavailable || !binding)) candidates.toggle(false);
  function availableCandidate(snapshot: RebindSelection) {
    return rebindDevices.find(
      (device) =>
        device.deviceId === snapshot.deviceId &&
        device.systemName === snapshot.expectedDevice.systemName &&
        sameJsonValue(device.fingerprint, snapshot.expectedDevice.fingerprint),
    );
  }
  function changeSelection(next: RebindSelection | undefined) {
    if (next) setActiveBinding(next.bindingId);
    latestSelection.current = next;
    setChoice(next);
  }
  async function switchBinding(id: string) {
    if (id === binding?.bindingId || pending.current) return;
    if (choice) {
      if (!scope) return;
      const proceed = await requestLeave(scope);
      if (!mounted.current) return;
      bindingPicker.current?.focus({ preventScroll: true });
      if (!proceed) return;
    }
    setActiveBinding(id);
  }
  async function act<T>(
    action: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    if (pending.current) throw new Error(labels.unavailable);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const release = () => {
      if (pending.current === controller) {
        pending.current = null;
        if (mounted.current) setBusy(false);
      }
    };
    controller.signal.addEventListener("abort", release, { once: true });
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    setEventKey(undefined);
    try {
      const result = await action(controller.signal);
      controller.signal.throwIfAborted();
      return result;
    } catch (reason) {
      // 已取消的请求可能晚于同一选择的重试失败，不得让旧错误撤销新选择。
      controller.signal.throwIfAborted();
      if (mounted.current) {
        setError(nativeErrorCode(reason) ?? "OPERATION_FAILED");
        setEventKey(operationFailureEventKey(reason));
        setFailureIndex((value) => value + 1);
      }
      throw reason;
    } finally {
      signal?.removeEventListener("abort", abort);
      controller.signal.removeEventListener("abort", release);
      release();
    }
  }
  async function mutate(
    action: (
      base: WorkspaceDocumentResult,
      signal: AbortSignal,
    ) => Promise<WorkspaceDocumentResult>,
    matches: ExpectedWorkspaceReceipt["matches"],
    signal?: AbortSignal,
  ) {
    if (blocked || !confirmed) throw new Error(labels.unavailable);
    const receipt = {
      revision: String(BigInt(confirmed.document.revision) + 1n),
      matches,
    };
    try {
      const result = await act(async (requestSignal) => {
        expectedReceipt.current = receipt;
        const saved = await action(confirmed, requestSignal);
        if (
          stateScopeKey(saved.scope) !== stateScopeKey(confirmed.scope) ||
          !matches(saved)
        )
          throw new Error(
            labels.editedWhileSaving ?? "New changes need saving",
          );
        return saved;
      }, signal);
      const latest = previousRevision.current;
      if (
        !mounted.current ||
        signal?.aborted ||
        (latest !== undefined &&
          BigInt(latest) > BigInt(result.document.revision))
      )
        throw new DOMException("Workspace changed", "AbortError");
      setConfirmed(result);
      onAcknowledged?.(result);
    } finally {
      if (expectedReceipt.current === receipt)
        expectedReceipt.current = undefined;
    }
  }
  async function saveFavorites(params: FavoritesSaveParams) {
    if (!onSaveFavorites) throw new Error(labels.unavailable);
    await mutate(
      (base, signal) => onSaveFavorites(base, params, signal),
      (saved) =>
        sameJsonValue(
          saved.document.value.favoriteBindingIds,
          params.bindingIds,
        ),
    );
  }
  async function rebind(signal?: AbortSignal) {
    if (
      !mounted.current ||
      !onRebindDevice ||
      !selection ||
      selection !== latestSelection.current ||
      !matchingCandidate ||
      selection.bindingId !== binding?.bindingId
    )
      throw new Error(labels.chooseDevice);
    const snapshot = selection;
    try {
      await mutate(
        (base, requestSignal) => onRebindDevice(base, snapshot, requestSignal),
        (saved) =>
          saved.document.value.bindings.some(
            (binding) =>
              binding.hostId === saved.scope.target.hostId &&
              matchesRebind(binding, snapshot),
          ),
        signal,
      );
      if (latestSelection.current === snapshot) onRebound?.(snapshot);
    } catch (reason) {
      const code = nativeErrorCode(reason);
      if (
        latestSelection.current === snapshot &&
        (code === "DEVICE_NOT_FOUND" ||
          code === "DISCOVERY_STALE" ||
          code === "REBIND_TARGET_CHANGED")
      ) {
        latestSelection.current = undefined;
        setChoice({ bindingId: snapshot.bindingId });
      }
      throw reason;
    }
    if (latestSelection.current === snapshot) changeSelection(undefined);
    else if (signal)
      throw new Error(labels.editedWhileSaving ?? "New changes need saving");
  }
  function run(action: () => Promise<unknown>) {
    void action().catch(() => {});
  }
  useUnsavedWork({
    id: `device-library-rebind-${workspace?.scope.target.hostId}-${workspace?.scope.target.id}`,
    label: [
      labels.rebind,
      names.find(({ value }) => value === choice?.bindingId)?.label ??
        choice?.bindingId,
      selection?.expectedDevice.systemName,
    ]
      .filter(Boolean)
      .join(" · "),
    dirty: Boolean(choice),
    retainAfterUnmount: false,
    save: confirmedCandidate ? rebind : undefined,
    discard: () => changeSelection(undefined),
  });
  return (
    <section
      aria-label={labels.deviceLibrary}
      data-panel-id="device-library"
      className="workbench-device-library text-sm"
      aria-busy={busy}
    >
      <h2 className="sr-only">{labels.deviceLibrary}</h2>
      <WorkbenchNotice
        noticeKey={`device:${failureIndex}`}
        eventKey={eventKey}
        log={{
          module: "workspace",
          level: "error",
          code: error,
          message: error ? labels.failure(error) : "",
        }}
      >
        {error ? <span role="alert">{labels.failure(error)}</span> : null}
      </WorkbenchNotice>
      <Tabs
        defaultValue={reviewBindingId ? "favorites" : "online"}
        className="workbench-tool-pages"
      >
        <TabsList ref={tabs}>
          <TabsTrigger value="online">{labels.onlineDevices}</TabsTrigger>
          <TabsTrigger value="recent">{labels.recentConnections}</TabsTrigger>
          <TabsTrigger value="favorites">{labels.favorites}</TabsTrigger>
          {virtualPairs && (
            <TabsTrigger value="virtual-pairs">
              {virtualPairs.label}
            </TabsTrigger>
          )}
        </TabsList>
        {devicesStale && (
          <StaleDirectory
            labels={labels}
            onRefresh={disabled ? undefined : onRefreshDevices}
            refreshError={refreshError}
            onFocus={(button) => {
              refreshButton.current = button;
            }}
          />
        )}
        {virtualPairs && (
          <TabsContent value="virtual-pairs" className="workbench-tool-page">
            {virtualPairs.content}
          </TabsContent>
        )}
        <TabsContent
          value="online"
          className="workbench-device-browser"
          ref={online}
          onFocusCapture={({ target }) => {
            refreshButton.current = null;
            focusedDevice.current =
              target.closest(
                ".workbench-device-list, .workbench-serial-topology",
              ) || target === heading.current
                ? target
                : null;
          }}
        >
          <WorkbenchListFilter
            className="col-span-full"
            label={labels.filterDevices}
            query={query}
            onQueryChange={(value) => {
              setPreviewDevice(undefined);
              setQuery(value);
            }}
            result={currentButton}
          />
          <div
            role={visibleDevices.length ? "toolbar" : undefined}
            aria-orientation={visibleDevices.length ? "vertical" : undefined}
            className="workbench-device-list app-scroll-region"
            aria-label={labels.onlineDevices}
          >
            {!visibleDevices.length && (
              <p role="status" className="text-muted-foreground">
                {devices.length
                  ? labels.noMatchingDevices
                  : devicesStale
                    ? labels.deviceAvailabilityUnknown
                    : labels.noDevices}
              </p>
            )}
            {visibleDevices.map((device, index) => (
              <DeviceOption
                key={deviceKey(device)}
                device={device}
                source={sourceFor(device)}
                aria-pressed={selectedDevice === device}
                ref={selectedDevice === device ? currentButton : undefined}
                tabIndex={selectedDevice === device ? 0 : -1}
                onFocus={() => {
                  if (selectedDevice === device)
                    setPreviewDevice(deviceKey(device));
                }}
                onKeyDown={(event) => {
                  if (!plainNavigation(event)) return;
                  let next: number;
                  switch (event.key) {
                    case "ArrowDown":
                      next = index + 1;
                      break;
                    case "ArrowUp":
                      next = index - 1;
                      break;
                    case "Home":
                      next = 0;
                      break;
                    case "End":
                      next = visibleDevices.length - 1;
                      break;
                    default:
                      return;
                  }
                  event.preventDefault();
                  const target = visibleDevices[next];
                  const button =
                    event.currentTarget.parentElement?.children.item(next);
                  if (!target || !(button instanceof HTMLButtonElement)) return;
                  selectDevice(deviceKey(target));
                  button.focus();
                }}
                onClick={() => selectDevice(deviceKey(device))}
              />
            ))}
          </div>
          <div
            className="workbench-device-detail app-scroll-region"
            aria-label={labels.deviceInformation}
          >
            {portGuide?.(inspectPort)}
            {selectedDevice && (
              <DeviceSummary
                heading={heading}
                key={deviceKey(selectedDevice)}
                device={selectedDevice}
                duplicateSerial={
                  !devicesStale &&
                  hasDuplicatePortSerial(selectedDevice, devices)
                }
                labels={labels}
              />
            )}
            {selectedDevice && !devicesStale && (
              <SerialTopology
                key={selectedDevice.hostId}
                devices={visibleDevices}
                selected={selectedDevice}
                label={labels.serialTopology}
                renderPort={(device) => (
                  <DeviceOption
                    device={device}
                    source={sourceFor(device)}
                    aria-current={
                      device === selectedDevice ? "true" : undefined
                    }
                    onClick={() => selectDevice(deviceKey(device))}
                  />
                )}
              />
            )}
          </div>
        </TabsContent>
        <TabsContent value="recent" className="workbench-tool-page">
          <fieldset disabled={disabled || busy} aria-busy={recentLoading}>
            <legend className="sr-only">{labels.recentConnections}</legend>
            {recentLoading && (
              <p role="status" className="text-muted-foreground">
                {labels.loading}
              </p>
            )}
            {recentError && (
              <div className="workbench-toolbar">
                <p>{labels.failure(recentError)}</p>
                <Button size="sm" variant="outline" onClick={onRetryRecent}>
                  {labels.retry}
                </Button>
              </div>
            )}
            {!recent ? null : !recent.entries.length ? (
              <p>{labels.noRecent}</p>
            ) : (
              <ul className="space-y-2">
                {recent.entries.map((entry, index) => (
                  <li key={`${entry.deviceId}:${entry.openedAt}:${index}`}>
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <PortMatch
                        source={labels.historicalPort}
                        saved={entry}
                        current={
                          hostId && !devicesStale
                            ? resolveRecentDevice(entry, hostId, eligible)
                            : undefined
                        }
                        unknown={devicesStale || !hostId}
                        labels={labels}
                      />
                      <DeviceIdentity
                        fingerprint={entry.fingerprint}
                        labels={labels}
                      />
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs tabular-nums">
                      <time
                        dateTime={entry.openedAt}
                        className="text-xs text-muted-foreground"
                      >
                        {new Date(entry.openedAt).toLocaleString(undefined, {
                          hourCycle: "h23",
                        })}
                      </time>
                      <span aria-label={labels.configuration}>
                        {formatSerialLine(entry.configuration)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        </TabsContent>
        <TabsContent value="favorites" className="workbench-device-saved">
          {binding && document ? (
            <fieldset
              className="workbench-device-binding"
              disabled={blocked}
              onKeyDownCapture={guardControlActivation}
            >
              <legend className="sr-only">{labels.binding}</legend>
              <div className="workbench-toolbar">
                {bindings.length > 1 ? (
                  <Select
                    value={binding.bindingId}
                    onValueChange={(id) => run(() => switchBinding(id))}
                    disabled={blocked || busy}
                  >
                    <SelectTrigger
                      ref={bindingPicker}
                      className="workbench-binding-picker"
                      aria-label={labels.binding}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent
                      onKeyDown={(event) => {
                        // 选项已处理 Enter。阻止同一按键继续点击刚获得焦点的“取消”。
                        if (event.key === "Enter") event.preventDefault();
                      }}
                    >
                      {names.map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <h3
                    className="min-w-0 truncate font-medium"
                    title={bindingName}
                  >
                    {bindingName}
                  </h3>
                )}
                <span className="workbench-toolbar-spacer" />
                <GuardedActionButton
                  scope={JSON.stringify([
                    ...actionScope,
                    favorite,
                    !!onSaveFavorites,
                  ])}
                  focusTargetId={originalId}
                  size="sm"
                  variant="ghost"
                  aria-label={`${favorite ? labels.removeFavorite : labels.addFavorite} ${bindingName}`}
                  disabled={busy || !onSaveFavorites}
                  onClick={() => {
                    const { favoriteBindingIds } = document;
                    const { bindingId } = binding;
                    run(() =>
                      saveFavorites({
                        bindingIds: favorite
                          ? favoriteBindingIds.filter((id) => id !== bindingId)
                          : [...favoriteBindingIds, bindingId],
                      }),
                    );
                  }}
                >
                  {favorite ? labels.removeFavorite : labels.addFavorite}
                </GuardedActionButton>
              </div>
              <div className="workbench-device-comparison app-scroll-region">
                <section
                  id={originalId}
                  tabIndex={-1}
                  aria-label={labels.originalBinding}
                >
                  <h4>{labels.originalBinding}</h4>
                  <PortMatch
                    saved={binding}
                    current={currentBindingDevice}
                    source={labels.savedPort}
                    unknown={devicesStale || !directoryHost}
                    labels={labels}
                  />
                  <DeviceFacts
                    rows={identityRows(binding.fingerprint, labels)}
                  />
                </section>
                <section
                  id={replacementId}
                  ref={replacement}
                  tabIndex={-1}
                  aria-label={labels.replacementDevice}
                >
                  <h4>{labels.replacementDevice}</h4>
                  <Select
                    disabled={unavailable}
                    open={candidates.open}
                    onOpenChange={candidates.toggle}
                    value={confirmedCandidate?.deviceId ?? ""}
                    onValueChange={(id) => {
                      if (unavailable || candidates.changed?.has(id)) return;
                      const device = rebindDevices.find(
                        (candidate) => candidate.deviceId === id,
                      );
                      if (!device) return;
                      changeSelection({
                        bindingId: binding.bindingId,
                        deviceId: device.deviceId,
                        expectedDevice: {
                          systemName: device.systemName,
                          fingerprint: device.fingerprint,
                        },
                      });
                    }}
                  >
                    <SelectTrigger
                      className="w-full min-w-0"
                      aria-label={`${labels.chooseDevice} ${bindingName}`}
                    >
                      <SelectValue
                        placeholder={
                          rebindDevices.length
                            ? labels.chooseDevice
                            : devicesStale
                              ? labels.deviceAvailabilityUnknown
                              : labels.noDevices
                        }
                      />
                    </SelectTrigger>
                    <SelectContent
                      className="workbench-port-menu"
                      aria-live="polite"
                      aria-describedby={
                        candidates.changed?.size ? changeHint : undefined
                      }
                      onCloseAutoFocus={(event) => {
                        const section = replacement.current;
                        // 目录失效时触发器已禁用，保留键盘位置，避免把按键交给确认按钮。
                        if (
                          !section?.querySelector('[role="combobox"]:disabled')
                        )
                          return;
                        const owner = section.ownerDocument;
                        if (
                          owner.activeElement === owner.body ||
                          owner.activeElement ===
                            section.closest('[role="dialog"]')
                        ) {
                          event.preventDefault();
                          section.focus({ preventScroll: true });
                        }
                      }}
                    >
                      {rebindDevices.map((device) => (
                        <SelectItem
                          className="workbench-port-option"
                          key={device.deviceId}
                          value={device.deviceId}
                          disabled={candidates.changed?.has(device.deviceId)}
                        >
                          {[
                            device.systemName,
                            sourceFor(device),
                            device.fingerprint.serialNumber,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </SelectItem>
                      ))}
                      {candidates.changed?.size ? (
                        <div
                          id={changeHint}
                          className="max-w-64 px-2 py-1 text-xs whitespace-normal"
                        >
                          {labels.deviceChanged}
                        </div>
                      ) : null}
                    </SelectContent>
                  </Select>
                  {confirmedCandidate ? (
                    <DeviceFacts
                      rows={identityRows(
                        confirmedCandidate.fingerprint,
                        labels,
                      )}
                    />
                  ) : currentSelection ? (
                    <p role="status" className="text-xs text-muted-foreground">
                      {labels.rebindTargetChanged}
                    </p>
                  ) : null}
                </section>
              </div>
              <div className="workbench-device-binding-footer">
                <p className="text-xs text-muted-foreground">
                  {labels.rebindHelp}
                </p>
                <GuardedActionButton
                  scope={JSON.stringify([
                    ...actionScope,
                    !!onRebindDevice,
                    confirmedCandidate ? selection : undefined,
                  ])}
                  focusTargetId={replacementId}
                  size="sm"
                  aria-label={`${labels.rebind} ${bindingName}`}
                  disabled={busy || !onRebindDevice || !confirmedCandidate}
                  onClick={() => run(() => rebind())}
                >
                  {labels.rebind}
                </GuardedActionButton>
              </div>
            </fieldset>
          ) : (
            <p className="text-xs text-muted-foreground">{labels.noBindings}</p>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}

function DeviceSummary({
  heading,
  device,
  duplicateSerial,
  labels,
}: {
  heading: React.Ref<HTMLHeadingElement>;
  duplicateSerial: boolean;
  device: DeviceDescriptor;
  labels: DeviceLibraryLabels;
}) {
  const virtual = device.fingerprint.transport === "virtual";
  const description = device.description?.trim();
  const summary =
    description && description !== device.systemName
      ? description
      : virtual
        ? labels.virtualDevice
        : undefined;
  return (
    <section className="workbench-device-information">
      <div className="workbench-toolbar">
        <h3 ref={heading} tabIndex={-1} className="min-w-0 wrap-anywhere">
          {device.systemName}
        </h3>
        <span className="workbench-toolbar-spacer" />
        <DeviceIdentity fingerprint={device.fingerprint} labels={labels} />
      </div>
      {duplicateSerial && (
        <p role="status" className="text-sm font-medium wrap-anywhere">
          {labels.duplicatePortSerial}
        </p>
      )}
      {summary && (
        <p className="text-muted-foreground wrap-anywhere">{summary}</p>
      )}
      <DeviceFacts rows={deviceSourceRows(device, labels)} />
    </section>
  );
}
