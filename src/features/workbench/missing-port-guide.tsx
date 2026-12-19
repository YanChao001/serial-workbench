import { useState } from "react";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { sameJsonValue } from "./workspace-model";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import type { NodeRuntimePlatform } from "@/lib/generated/bindings";
import { nativeErrorText } from "@/lib/native-error";
import { hostPlatforms } from "@/lib/platform";
import { useI18n } from "@/providers/i18n";
import { useToolAction } from "./transfer-capture-actions";

const steps = {
  windows: ["windowsDeviceManager", "windowsDriver"],
  macos: ["macosHardware", "macosAccessory", "macosDriver"],
  linux: ["linuxMissing", "linuxPermissions", "linuxGroup"],
} as const;
type System = keyof typeof steps;

type Port = Pick<
  DeviceDescriptor,
  "systemName" | "deviceId" | "fingerprint" | "driver"
>;

function indexPorts(ports: readonly Port[]) {
  const byName = new Map<string, Map<string, Port>>();
  for (const port of ports) {
    const devices = byName.get(port.systemName) ?? new Map<string, Port>();
    devices.set(port.deviceId, port);
    byName.set(port.systemName, devices);
  }
  return byName;
}

type Directory = ReturnType<typeof indexPorts>;

// 重复序列号（包括仍在原位的其他接口）不能用于推测端口改名。
function uniqueSerials(directory: Directory) {
  const serials = new Map<string, Port | null>();
  for (const devices of directory.values()) {
    for (const port of devices.values()) {
      const serial = port.fingerprint.serialNumber?.trim();
      if (!serial) continue;
      serials.set(
        serial,
        serials.has(serial) || devices.size !== 1 ? null : port,
      );
    }
  }
  return serials;
}

function portMoves(before: Directory, current: Directory) {
  const previous = uniqueSerials(before);
  const destinations = new Map<string, string>();
  for (const [serial, port] of uniqueSerials(current)) {
    const old = previous.get(serial);
    if (!old || !port || old.systemName === port.systemName) continue;
    const { vid, pid, evidence } = old.fingerprint;
    const next = port.fingerprint;
    if (
      evidence === "serialNumber" &&
      next.evidence === evidence &&
      vid !== undefined &&
      pid !== undefined &&
      vid === next.vid &&
      pid === next.pid
    )
      destinations.set(old.systemName, port.systemName);
  }
  // 端口名被复用时，仅提示两块板都能反向核实的互换。
  const moves: string[] = [];
  for (const [from, to] of destinations) {
    if (
      (!current.has(from) && !before.has(to)) ||
      destinations.get(to) === from
    )
      moves.push(`${from} → ${to}`);
  }
  return moves;
}

function comparePorts(before: Directory, current: Directory) {
  const added: string[] = [];
  const identities: string[] = [];
  const drivers: string[] = [];
  for (const [name, devices] of current) {
    const previous = before.get(name);
    if (!previous) {
      added.push(name);
      continue;
    }
    // 同名设备按 ID 配对。身份有变化时，不把两台设备的驱动差异当成升级。
    let identityChanged = previous.size !== devices.size;
    let driverChanged = false;
    for (const [id, port] of devices) {
      const old = previous.get(id);
      if (!old || !sameJsonValue(old.fingerprint, port.fingerprint)) {
        identityChanged = true;
        break;
      }
      if (old.driver !== port.driver) driverChanged = true;
    }
    if (identityChanged) identities.push(name);
    else if (driverChanged) drivers.push(name);
  }
  const removed = [...before.keys()].filter((name) => !current.has(name));
  const moves =
    (added.length && removed.length) || identities.length > 1
      ? portMoves(before, current)
      : [];
  return { added, removed, identities, drivers, moves };
}

export function MissingPortGuide({
  platform,
  ports,
  stale,
  disabled,
  onRefresh,
  onInspect,
}: {
  platform?: NodeRuntimePlatform;
  ports: readonly Port[];
  stale: boolean;
  disabled: boolean;
  onRefresh: () => Promise<void>;
  onInspect?: (deviceId: string) => void;
}) {
  const { t } = useI18n();
  const [choice, choose] = useState<System | "">("");
  const system = choice || (platform ? hostPlatforms[platform] : "");
  const [check, setCheck] = useState<{ before?: Directory }>();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const label = t("workbench.tools.portSystem");
  function status() {
    if (action.busy) return t("workbench.tools.checkingPorts");
    if (!check || disabled) return null;
    if (stale) return t("workbench.tools.deviceListStale");
    const current = indexPorts(ports);
    const before = check.before;
    const diff = before && comparePorts(before, current);
    function changes(
      label: string,
      names: string[],
      action?: "inspect" | "driver",
    ) {
      if (!names.length) return null;
      return (
        <span className="flex flex-wrap gap-x-2">
          <span className="font-medium">{label}</span>
          {names.map((name) => {
            const entries = action && current.get(name);
            const port =
              entries && entries.size === 1
                ? entries.values().next().value
                : undefined;
            const control =
              port && onInspect ? (
                <Button
                  key={name}
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto min-w-0 max-w-full px-0 py-0 text-left font-mono whitespace-normal wrap-anywhere"
                  aria-label={t("workbench.tools.inspectPort", { name })}
                  onClick={() => onInspect(port.deviceId)}
                >
                  <bdi>{name}</bdi>
                </Button>
              ) : (
                <bdi className="min-w-0 font-mono" key={name}>
                  {name}
                </bdi>
              );
            const old =
              action === "driver" && port
                ? before?.get(name)?.get(port.deviceId)
                : undefined;
            if (!old || !port) return control;
            const unknown = t("workbench.tools.unknown");
            return (
              <span
                key={name}
                className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-2"
              >
                {control}
                <span className="min-w-0 font-mono wrap-anywhere" dir="ltr">
                  <bdi>{old.driver || unknown}</bdi> →{" "}
                  <bdi>{port.driver || unknown}</bdi>
                </span>
              </span>
            );
          })}
        </span>
      );
    }
    return (
      <>
        <span>
          {ports.length
            ? t("workbench.tools.serialFound", { count: ports.length })
            : t("workbench.tools.noSerialFound")}
        </span>
        {diff && (
          <>
            {changes(t("workbench.tools.portsAdded"), diff.added, "inspect")}
            {changes(t("workbench.tools.portsRemoved"), diff.removed)}
            {changes(t("workbench.tools.portMoves"), diff.moves)}
            {changes(
              t("workbench.tools.portIdentityChanged"),
              diff.identities,
              "inspect",
            )}
            {changes(
              t("workbench.tools.portDriverChanged"),
              diff.drivers,
              "driver",
            )}
          </>
        )}
      </>
    );
  }
  function refresh() {
    void action.run(async (signal) => {
      setCheck(undefined);
      const before = stale ? undefined : indexPorts(ports);
      await onRefresh();
      signal.throwIfAborted();
      setCheck({ before });
    });
  }
  return (
    <details className="mb-3 min-w-0 text-sm wrap-anywhere">
      <summary className="cursor-pointer font-medium text-primary">
        {t("workbench.tools.missingPort")}
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <p className="text-muted-foreground">
          {t("workbench.tools.platformHelp")}
        </p>
        <OptionsSelect<System | "">
          label={label}
          placeholder={label}
          value={system}
          className="w-full min-w-0"
          onValueChange={choose}
          options={Object.values(hostPlatforms).map((value) => ({
            value,
            label: t(`workbench.tools.${value}`),
          }))}
        />
        {system && (
          <ol className="list-decimal space-y-1 ps-5">
            {steps[system].map((step) => (
              <li key={step}>{t(`workbench.tools.${step}`)}</li>
            ))}
          </ol>
        )}
        <p className="text-muted-foreground">
          {t("workbench.tools.platformRefresh")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto max-w-full justify-self-start whitespace-normal"
          disabled={disabled}
          aria-disabled={action.busy || undefined}
          aria-busy={action.busy || undefined}
          onClick={action.busy ? undefined : refresh}
        >
          {t("workbench.tools.recheckPorts")}
        </Button>
        {action.error ? (
          <p role="alert" className="text-destructive">
            {action.error}
          </p>
        ) : (
          <div role="status" aria-atomic="true">
            {status()}
          </div>
        )}
      </div>
    </details>
  );
}
