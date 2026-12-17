import type {
  DeviceDescriptor,
  DeviceFingerprint,
} from "@serial-workbench/contracts";
import type { DeviceLibraryLabels } from "./device-library";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Info } from "lucide-react";
import { WorkbenchIconButton } from "./workbench-icon-button";
export function usbHex(value: number | undefined) {
  return value?.toString(16).padStart(4, "0");
}

export function hasDuplicatePortSerial(
  selected: DeviceDescriptor,
  devices: readonly DeviceDescriptor[],
) {
  const { transport, serialNumber } = selected.fingerprint;
  if (transport !== "serial" || !serialNumber?.trim()) return false;
  return devices.some(
    (other) =>
      other.hostId === selected.hostId &&
      other.deviceId !== selected.deviceId &&
      other.fingerprint.transport === "serial" &&
      other.fingerprint.serialNumber === serialNumber,
  );
}

export function DeviceFacts({
  rows,
}: {
  rows: readonly (readonly [string, string | undefined])[];
}) {
  const values = rows.filter(([, value]) => value?.trim());
  if (!values.length) return null;
  return (
    <dl className="workbench-device-facts">
      {values.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground wrap-anywhere">{label}</dt>
          <dd className="min-w-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function deviceSourceRows(
  device: DeviceDescriptor,
  labels: DeviceLibraryLabels,
) {
  return [
    [
      labels.deviceSource,
      `${labels.transportName(device.fingerprint.transport)} · ${device.hostId}`,
    ],
    [labels.manufacturer, device.manufacturer],
    [labels.driver, device.driver],
  ] as const;
}

export function DeviceIdentity(
  props: { labels: DeviceLibraryLabels } & (
    | { fingerprint: DeviceFingerprint }
    | { device: DeviceDescriptor; catalog: readonly DeviceDescriptor[] }
  ),
) {
  const { labels } = props;
  const fingerprint =
    "device" in props ? props.device.fingerprint : props.fingerprint;
  if (fingerprint.transport === "virtual") return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <WorkbenchIconButton label={labels.deviceIdentity}>
          <Info aria-hidden="true" />
        </WorkbenchIconButton>
      </PopoverTrigger>
      <PopoverContent
        className="workbench-detail-popover max-w-xs"
        aria-label={labels.deviceIdentity}
        align="end"
      >
        <PopoverTitle>{labels.deviceIdentity}</PopoverTitle>
        {"device" in props &&
          hasDuplicatePortSerial(props.device, props.catalog) && (
            <p role="status" className="text-sm wrap-anywhere">
              {labels.duplicatePortSerial}
            </p>
          )}
        <DeviceFacts
          rows={
            "device" in props
              ? [
                  ...deviceSourceRows(props.device, labels),
                  ...identityRows(fingerprint, labels),
                ]
              : identityRows(fingerprint, labels)
          }
        />
      </PopoverContent>
    </Popover>
  );
}

export function identityRows(
  fingerprint: DeviceFingerprint,
  labels: DeviceLibraryLabels,
) {
  const serial = fingerprint.transport === "serial";
  const evidence =
    fingerprint.transport === "virtual"
      ? labels.virtualDevice
      : {
          serialNumber: serial
            ? labels.portSerialNumber
            : labels.serialIdentity,
          topology: labels.topologyIdentity,
          unreliable: labels.unknownIdentity,
        }[fingerprint.evidence];
  return [
    [labels.identityEvidence, evidence],
    [
      serial ? labels.portSerialNumber : labels.serialNumber,
      fingerprint.serialNumber,
    ],
    [labels.usbVid, usbHex(fingerprint.vid)],
    [labels.usbPid, usbHex(fingerprint.pid)],
    [labels.topologyPath, fingerprint.topologyPath],
  ] as const;
}
