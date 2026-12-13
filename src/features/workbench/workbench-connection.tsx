import type {
  DeviceDescriptor,
  ReconnectStatus,
  SessionSnapshot,
  SerialConfiguration,
} from "@serial-workbench/contracts";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { LanWorkbenchContext } from "@/features/lan/lan-workbench-context";
import {
  Plug,
  Unplug,
  Settings2,
  MoreHorizontal,
  Network,
  Play,
  Save,
  Usb,
  FileUp,
  Clapperboard,
  Brackets,
  Stethoscope,
  Activity,
  ListTodo,
  ListOrdered,
  History,
  Timer,
  Gauge,
  Zap,
  RotateCw,
  ScrollText,
  PanelsTopLeft,
  Columns2,
  LoaderCircle,
  CircleStop,
  X,
  Cable,
  CaseSensitive,
  FlaskConical,
} from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { isTauri } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import {
  builtinRfc2217PackageId,
  builtinRfc2217ProviderId,
} from "../../../packages/plugin-sdk/examples/reference-rfc2217/builtin-endpoint";
import {
  builtinUdpPackageId,
  builtinUdpProviderId,
} from "../../../packages/plugin-sdk/examples/reference-udp/endpoint";
import {
  builtinWebsocketPackageId,
  builtinWebsocketProviderId,
} from "../../../packages/plugin-sdk/examples/reference-websocket/endpoint";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WorkbenchLabels } from "./labels";
import {
  formatSerialLine,
  sameSerialConfiguration,
} from "./serial-configuration";
import type { ConnectionPreset, connectionPresets } from "./connection-presets";
import { reconnectPending, reconnectStatusLabels } from "./reconnect-status";
import type { WorkbenchTool, WorkspaceLayoutProps } from "./workspace-layout";
export function WorkbenchConnection({
  recovery,
  draftRecovery,
  labels,
  toolLabels,
  workspaceName,
  devices,
  deviceId,
  deviceListOpen,
  onDeviceListOpenChange,
  presets,
  activePreset,
  presetUnavailable,
  unmatchedDeviceName,
  device,
  session,
  viewSessionId,
  viewTabs,
  configuration,
  opening,
  closing,
  reconnect,
  stoppingReconnect,
  canStopReconnect,
  recordedPeer = false,
  readOnly = false,
  disabled,
  devicesStale,
  canClose,
  canControl,
  openFailed,
  canRestoreAccess,
  canSave,
  canReplay,
  canReplayTransmit,
  canConnectionSequence,
  canSerialBridge,
  toolsAvailable,
  onDeviceChange,
  onTool,
  onOpen,
  onClose,
  onStopReconnect,
  onReviewReconnectBinding,
  onSave,
  onRefresh,
  onUnavailableFocus,
  onReplay,
  onReplayPeer,
  onSharedRecordings,
  onCloseOtherViews,
  onCloseAllViews,
}: {
  recovery?: WorkspaceLayoutProps["connectionRecovery"];
  draftRecovery?: WorkspaceLayoutProps["draftRecovery"];
  labels: WorkbenchLabels;
  toolLabels: WorkspaceLayoutProps["toolLabels"];
  workspaceName: string;
  devices: readonly DeviceDescriptor[];
  deviceId: string;
  deviceListOpen: boolean;
  onDeviceListOpenChange: (open: boolean) => void;
  presets: ReturnType<typeof connectionPresets>;
  activePreset?: string;
  presetUnavailable: (preset: ConnectionPreset) => boolean;
  unmatchedDeviceName?: string;
  device?: DeviceDescriptor;
  session?: SessionSnapshot;
  viewSessionId?: string;
  viewTabs?: ReactNode;
  configuration: SerialConfiguration;
  opening: string | null;
  closing: boolean;
  reconnect?: ReconnectStatus;
  stoppingReconnect: boolean;
  canStopReconnect: boolean;
  recordedPeer?: boolean;
  readOnly?: boolean;
  disabled: boolean;
  devicesStale: boolean;
  canClose: boolean;
  canControl: boolean;
  openFailed: boolean;
  canRestoreAccess: boolean;
  canSave: boolean;
  canReplay: boolean;
  canReplayTransmit?: boolean;
  canConnectionSequence?: boolean;
  canSerialBridge?: boolean;
  toolsAvailable: boolean;
  onDeviceChange: (id: string, preset?: ConnectionPreset) => void;
  onTool: (
    tool: WorkbenchTool | "tasks" | "metrics" | "logs" | "sendHistory",
    returnPoint?: HTMLElement | null,
  ) => void;
  onOpen: () => void;
  onClose: () => void;
  onStopReconnect: () => void;
  onReviewReconnectBinding: (trigger: HTMLElement) => void;
  onSave: () => void;
  onUnavailableFocus?: () => void;
  onRefresh: () => void;
  onReplay: (returnFocus: HTMLButtonElement | null) => void;
  onReplayPeer?: () => void;
  onSharedRecordings?: (returnFocus: HTMLButtonElement | null) => void;
  onCloseOtherViews?: () => void;
  onCloseAllViews?: () => void;
}) {
  const lan = useContext(LanWorkbenchContext);
  const { t } = useI18n();
  const reconnectText = reconnect && reconnectStatusLabels(t)[reconnect.state];
  const resetHint =
    !session && opening === null && device?.fingerprint.transport === "serial"
      ? t("workbench.openResetHint")
      : undefined;
  const openDescription =
    resetHint && reconnectText
      ? `${reconnectText} · ${resetHint}`
      : (resetHint ?? reconnectText);
  const stopLabel = t(
    stoppingReconnect
      ? "workbench.reconnect.stopping"
      : "workbench.reconnect.stop",
  );
  function deviceName(device: DeviceDescriptor | undefined) {
    if (
      device?.systemName === builtinWebsocketProviderId &&
      device.driver === builtinWebsocketPackageId
    )
      return t("websocketConnection.title");
    if (
      device?.systemName === builtinUdpProviderId &&
      device.driver === builtinUdpPackageId
    )
      return t("udpConnection.title");
    return device?.systemName === builtinRfc2217ProviderId &&
      device.driver === builtinRfc2217PackageId
      ? t("rfc2217Connection.title")
      : device?.systemName;
  }
  const groups = [
    { label: t("workbench.tools.favorites"), entries: presets.favorites },
    { label: t("workbench.tools.recentConnections"), entries: presets.history },
  ];
  const header = useRef<HTMLElement | null>(null);
  const primaryTools = useRef<HTMLDivElement | null>(null);
  const [commonOverflow, setCommonOverflow] = useState(true);
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const measure = () =>
      setCommonOverflow(
        element.getBoundingClientRect().width === 0 ||
          !primaryTools.current ||
          getComputedStyle(primaryTools.current).display === "none",
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (disabled) onDeviceListOpenChange(false);
  }, [disabled, onDeviceListOpenChange]);
  const menuTrigger = useRef<HTMLButtonElement | null>(null);
  const menuOpensDialog = useRef(false);
  function selectToolFromMenu(tool: Parameters<typeof onTool>[0]) {
    menuOpensDialog.current = true;
    onTool(tool, menuTrigger.current);
  }
  const parameterSummary = formatSerialLine(configuration);
  const parameterPurpose = toolLabels?.parameters ?? labels.status;
  const unmatchedSelection = "unmatched/device";
  function findPreset(key: string) {
    return (
      presets.favorites.find((item) => item.key === key) ??
      presets.history.find((item) => item.key === key)
    );
  }
  function selectedValue() {
    if (!activePreset)
      return deviceId || (unmatchedDeviceName ? unmatchedSelection : "");
    const preset = findPreset(activePreset);
    if (preset?.device.deviceId !== deviceId) return unmatchedSelection;
    // 保留预设下的参数草稿，允许重选同一项恢复原值。
    return sameSerialConfiguration(preset.configuration, configuration)
      ? activePreset
      : unmatchedSelection;
  }
  return (
    <header
      ref={header}
      className="workbench-connection"
      data-surface="transparent"
    >
      {reconnectText && (
        <span role="status" className="sr-only">
          {reconnectText}
        </span>
      )}
      <WorkbenchIconButton
        label={toolLabels?.workspace ?? labels.title}
        tooltip={
          workspaceName
            ? `${toolLabels?.workspace ?? labels.title}: ${workspaceName}`
            : (toolLabels?.workspace ?? labels.title)
        }
        className="workbench-workspace-name"
        disabled={!toolsAvailable}
        onClick={(event) => onTool("workspace", event.currentTarget)}
      >
        <PanelsTopLeft aria-hidden="true" />
      </WorkbenchIconButton>
      {recordedPeer ? (
        <WorkbenchIconButton
          label={closing ? labels.closing : labels.closeSession}
          className="workbench-device-action"
          aria-busy={closing || undefined}
          disabled={!canClose || closing}
          onClick={onClose}
        >
          {closing ? (
            <LoaderCircle
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : (
            <X aria-hidden="true" />
          )}
        </WorkbenchIconButton>
      ) : (
        <>
          <Select
            open={deviceListOpen && !disabled}
            value={selectedValue()}
            onValueChange={(value) => {
              const preset = findPreset(value);
              if (!preset) onDeviceChange(value);
              else if (!presetUnavailable(preset))
                onDeviceChange(preset.device.deviceId, preset);
            }}
            onOpenChange={(open) => {
              onDeviceListOpenChange(open);
              if (open) onRefresh();
            }}
            disabled={disabled}
          >
            <SelectTrigger
              size="sm"
              className="workbench-device-select"
              data-lan={lan?.route ? "" : undefined}
              aria-label={toolLabels?.chooseDevice ?? labels.devices}
              aria-description={lan?.description}
            >
              <SelectValue
                placeholder={
                  devices.length
                    ? (toolLabels?.chooseDevice ?? labels.devices)
                    : labels.noDevices
                }
              >
                {unmatchedDeviceName
                  ? `${unmatchedDeviceName} · ${labels.bindingUnmatched}`
                  : deviceName(
                      devices.find((value) => value.deviceId === deviceId),
                    )}
              </SelectValue>
              {lan?.route && (
                <span className="text-xs text-muted-foreground">
                  {lan.source}
                </span>
              )}
            </SelectTrigger>
            <SelectContent
              position="popper"
              className="workbench-port-menu"
              onCloseAutoFocus={(event) => {
                if (disabled && onUnavailableFocus) {
                  event.preventDefault();
                  // 退场回调可能晚于用户的下一次焦点切换，只接管仍归菜单的焦点。
                  const active = document.activeElement;
                  if (
                    !active ||
                    active === document.body ||
                    (event.currentTarget instanceof Node &&
                      event.currentTarget.contains(active))
                  )
                    onUnavailableFocus();
                }
              }}
            >
              {groups.map(
                ({ label, entries }) =>
                  entries.length > 0 && (
                    <SelectGroup key={label}>
                      <SelectLabel>{label}</SelectLabel>
                      {entries.map((preset) => {
                        const port = deviceName(preset.device);
                        const name =
                          preset.name && preset.name !== port
                            ? `${preset.name} · ${port}`
                            : port;
                        return (
                          <SelectItem
                            className="workbench-port-option"
                            key={preset.key}
                            value={preset.key}
                            disabled={presetUnavailable(preset)}
                          >
                            <span
                              className="workbench-preset-option"
                              title={name}
                            >
                              <span>{name}</span>
                              <span>
                                {formatSerialLine(preset.configuration)}
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                      <SelectSeparator />
                    </SelectGroup>
                  ),
              )}
              {unmatchedDeviceName && (
                <SelectItem value={unmatchedSelection} disabled>
                  {unmatchedDeviceName} · {labels.bindingUnmatched}
                </SelectItem>
              )}
              {devices.length === 0 && (
                <p className="px-3 py-2 text-sm text-muted-foreground">
                  {labels.noDevices}
                </p>
              )}
              {devices.map((value) => (
                <SelectItem
                  className="workbench-port-option"
                  key={value.deviceId}
                  value={value.deviceId}
                >
                  <span
                    className="workbench-port-label"
                    title={value.systemName}
                  >
                    <span>{deviceName(value)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <WorkbenchIconButton
            disabled={!toolsAvailable || readOnly}
            label={parameterPurpose}
            aria-description={parameterSummary}
            tooltip={`${parameterPurpose}: ${parameterSummary}`}
            onClick={(event) => onTool("parameters", event.currentTarget)}
          >
            <Settings2 aria-hidden="true" />
          </WorkbenchIconButton>
          {recovery ? (
            <WorkbenchIconButton
              variant="outline"
              label={recovery.label}
              disabled={recovery.busy}
              aria-busy={recovery.busy}
              onClick={recovery.onRetry}
            >
              <RotateCw aria-hidden="true" />
            </WorkbenchIconButton>
          ) : reconnectPending(reconnect) || stoppingReconnect ? (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              label={stopLabel}
              tooltip={
                reconnectText ? `${reconnectText} · ${stopLabel}` : stopLabel
              }
              aria-description={reconnectText}
              aria-busy={stoppingReconnect || undefined}
              disabled={!canStopReconnect || stoppingReconnect}
              onClick={onStopReconnect}
            >
              {stoppingReconnect ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <CircleStop aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          ) : reconnect?.state === "requires_rebind" ? (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              label={t("workbench.reconnect.reviewDevice")}
              tooltip={reconnectText}
              aria-description={reconnectText}
              disabled={!toolsAvailable || disabled}
              onClick={(event) => onReviewReconnectBinding(event.currentTarget)}
            >
              <Usb aria-hidden="true" />
            </WorkbenchIconButton>
          ) : closing ||
            (session?.state === "open" &&
              session.deviceId === deviceId &&
              session.sessionId === viewSessionId) ? (
            <WorkbenchIconButton
              label={closing ? labels.closing : labels.closeSession}
              tooltip={closing ? labels.closing : labels.disconnect}
              className="workbench-device-action"
              variant="default"
              aria-pressed="true"
              aria-busy={closing || undefined}
              disabled={!canClose || closing || opening !== null}
              onClick={onClose}
            >
              {closing ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Unplug aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          ) : (
            <WorkbenchIconButton
              variant="outline"
              className="workbench-device-action"
              aria-busy={opening === deviceId || undefined}
              aria-description={openDescription}
              disabled={opening !== null || disabled || !device || devicesStale}
              label={labels.open + " " + (deviceName(device) ?? "")}
              tooltip={
                opening
                  ? labels.opening
                  : !device
                    ? unmatchedDeviceName
                      ? labels.bindingUnavailable
                      : (toolLabels?.chooseDevice ?? labels.devices)
                    : (openDescription ?? labels.open)
              }
              onClick={onOpen}
            >
              {opening === deviceId ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Plug aria-hidden="true" />
              )}
            </WorkbenchIconButton>
          )}
          <WorkbenchIconButton
            label={
              openFailed
                ? t("workbench.diagnostics.openFailure")
                : (toolLabels?.controls ?? labels.receipt)
            }
            disabled={!toolsAvailable || (!openFailed && !canControl)}
            onClick={(event) =>
              onTool(
                openFailed ? "diagnostics" : "controls",
                event.currentTarget,
              )
            }
          >
            {openFailed ? (
              <Stethoscope aria-hidden="true" className="text-destructive" />
            ) : (
              <Cable aria-hidden="true" />
            )}
          </WorkbenchIconButton>
        </>
      )}
      <WorkbenchIconButton
        disabled={!draftRecovery && !canSave}
        label={
          draftRecovery?.label ??
          toolLabels?.saveCurrentLayout ??
          labels.saveDrafts
        }
        tooltip={
          draftRecovery?.label ??
          toolLabels?.saveCurrentLayoutHint ??
          toolLabels?.saveCurrentLayout ??
          labels.saveDrafts
        }
        onClick={draftRecovery?.onRetry ?? onSave}
      >
        {draftRecovery ? (
          <RotateCw aria-hidden="true" />
        ) : (
          <Save aria-hidden="true" />
        )}
      </WorkbenchIconButton>
      <div ref={primaryTools} className="workbench-primary-tools">
        {(
          [
            ["devices", Usb],
            ["captureTools", Clapperboard],
          ] as const
        ).map(([tool, Icon]) => (
          <WorkbenchIconButton
            key={tool}
            label={toolLabels?.[tool] ?? labels.title}
            disabled={!toolsAvailable}
            onClick={(event) => onTool(tool, event.currentTarget)}
          >
            <Icon aria-hidden="true" />
          </WorkbenchIconButton>
        ))}
      </div>
      <div className="workbench-view-tabs">{viewTabs}</div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <WorkbenchIconButton
            ref={menuTrigger}
            label={toolLabels?.more ?? labels.expand}
          >
            <MoreHorizontal aria-hidden="true" />
          </WorkbenchIconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            // 工具窗负责进入与退出焦点，菜单的退出动画可能更晚结束。
            if (menuOpensDialog.current) event.preventDefault();
            menuOpensDialog.current = false;
          }}
        >
          {lan && (
            <DropdownMenuItem
              onSelect={() => {
                menuOpensDialog.current = true;
                lan.open(menuTrigger.current);
              }}
            >
              <Network aria-hidden="true" />
              {lan.title}
            </DropdownMenuItem>
          )}
          {onSharedRecordings ? (
            <DropdownMenuItem
              onSelect={() => {
                menuOpensDialog.current = true;
                onSharedRecordings(menuTrigger.current);
              }}
            >
              <ScrollText aria-hidden="true" />
              {t("lanRecording.title")}
            </DropdownMenuItem>
          ) : null}
          {canRestoreAccess && (
            <DropdownMenuItem
              disabled={disabled || opening !== null || devicesStale}
              onSelect={onOpen}
            >
              <Plug aria-hidden="true" />
              {opening === deviceId
                ? labels.restoringAccess
                : labels.restoreAccess}
            </DropdownMenuItem>
          )}
          {commonOverflow &&
            toolsAvailable &&
            (
              [
                ["devices", Usb],
                ["captureTools", Clapperboard],
              ] as const
            ).map(([tool, Icon]) => (
              <DropdownMenuItem
                key={tool}
                onSelect={() => selectToolFromMenu(tool)}
              >
                <Icon aria-hidden="true" />
                {toolLabels?.[tool] ?? tool}
              </DropdownMenuItem>
            ))}
          {
            <>
              {toolLabels?.sessionTemplates && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("sessionTemplates")}
                >
                  <ListOrdered aria-hidden="true" />
                  {toolLabels.sessionTemplates}
                </DropdownMenuItem>
              )}
              {canConnectionSequence && toolLabels?.connectionSequence && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("connectionSequence")}
                >
                  <ListOrdered aria-hidden="true" />
                  {toolLabels.connectionSequence}
                </DropdownMenuItem>
              )}
              {canSerialBridge && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("serialBridge")}
                >
                  <Cable aria-hidden="true" />
                  {t("serialBridge.title")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => selectToolFromMenu("diagnostics")}
              >
                <Stethoscope aria-hidden="true" />
                {toolLabels?.diagnostics ?? labels.title}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => selectToolFromMenu("transfer")}>
                <FileUp aria-hidden="true" />
                {toolLabels?.transfer ?? labels.sendFile}
              </DropdownMenuItem>
              {toolLabels?.framing ? (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("framing")}
                >
                  <Brackets aria-hidden="true" />
                  {toolLabels.framing}
                </DropdownMenuItem>
              ) : null}
              {toolLabels?.uartWaveform && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("uartWaveform")}
                >
                  <Activity aria-hidden="true" />
                  {toolLabels.uartWaveform}
                </DropdownMenuItem>
              )}
              {toolLabels?.liveComparison && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("liveComparison")}
                >
                  <Columns2 aria-hidden="true" />
                  {toolLabels.liveComparison}
                </DropdownMenuItem>
              )}
              {toolLabels?.repeatSend && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("repeatSend")}
                >
                  <Timer aria-hidden="true" />
                  {toolLabels.repeatSend}
                </DropdownMenuItem>
              )}
              {toolLabels?.broadcastSend && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("broadcastSend")}
                >
                  <Network aria-hidden="true" />
                  {toolLabels.broadcastSend}
                </DropdownMenuItem>
              )}
              {toolLabels?.calendarSchedule && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("calendarSchedule")}
                >
                  <Timer aria-hidden="true" />
                  {toolLabels.calendarSchedule}
                </DropdownMenuItem>
              )}
              {toolLabels?.commandSequence && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("commandSequence")}
                >
                  <ListOrdered aria-hidden="true" />
                  {toolLabels.commandSequence}
                </DropdownMenuItem>
              )}
              {toolLabels?.testSuite && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("testSuite")}
                >
                  {toolLabels.testSuite}
                </DropdownMenuItem>
              )}
              {toolLabels?.characterRemap && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("characterRemap")}
                >
                  <CaseSensitive aria-hidden="true" />
                  {toolLabels.characterRemap}
                </DropdownMenuItem>
              )}
              {toolLabels?.trustedScript && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("trustedScript")}
                >
                  {toolLabels.trustedScript}
                </DropdownMenuItem>
              )}
              {toolLabels?.loopback && (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("loopback")}
                >
                  {toolLabels.loopback}
                </DropdownMenuItem>
              )}
              {toolLabels?.ruleTrigger ? (
                <DropdownMenuItem
                  onSelect={() => selectToolFromMenu("ruleTrigger")}
                >
                  <Zap aria-hidden="true" />
                  {toolLabels.ruleTrigger}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={() => selectToolFromMenu("sendHistory")}
              >
                <History aria-hidden="true" />
                {labels.sendHistory}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => selectToolFromMenu("tasks")}>
                <ListTodo aria-hidden="true" />
                {labels.tasks}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => selectToolFromMenu("metrics")}>
                <Gauge aria-hidden="true" />
                {labels.metrics}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => selectToolFromMenu("logs")}>
                <ScrollText aria-hidden="true" />
                {labels.logs}
              </DropdownMenuItem>
            </>
          }
          <DropdownMenuItem
            disabled={!canReplay}
            onSelect={() => {
              if (onSharedRecordings) menuOpensDialog.current = true;
              onReplay(menuTrigger.current);
            }}
          >
            <Play aria-hidden="true" />
            {labels.openReplay}
          </DropdownMenuItem>
          {onReplayPeer && (
            <DropdownMenuItem onSelect={onReplayPeer}>
              <Clapperboard aria-hidden="true" />
              {t("workbench.replayPeer.open")}
            </DropdownMenuItem>
          )}
          {canReplayTransmit && (
            <DropdownMenuItem
              disabled={!toolsAvailable}
              onSelect={() => selectToolFromMenu("replayTransmit")}
            >
              <Play aria-hidden="true" />
              {t("workbench.replayTransmit.title")}
            </DropdownMenuItem>
          )}
          {isTauri() && toolLabels?.offlineFixture ? (
            <DropdownMenuItem
              disabled={!toolsAvailable}
              onSelect={() => selectToolFromMenu("offlineFixture")}
            >
              <FlaskConical aria-hidden="true" />
              {toolLabels.offlineFixture}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={!onCloseOtherViews}
            onSelect={onCloseOtherViews}
          >
            <PanelsTopLeft aria-hidden="true" />
            {labels.closeOtherViews}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!onCloseAllViews}
            onSelect={onCloseAllViews}
          >
            <X aria-hidden="true" />
            {labels.closeAllViews}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
