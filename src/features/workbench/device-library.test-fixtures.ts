import type {
  DeviceDescriptor,
  WorkspaceDocumentResult,
} from "@serial-workbench/contracts";
import { session } from "./test-fixtures";

export const deviceLabels = {
  filterDevices: "Filter by port, VID:PID, serial number or driver",
  noMatchingDevices: "No matching devices",
  onlineDevices: "Online devices",
  deviceIdentity: "Device identity",
  deviceSource: "Source · Host",
  duplicatePortSerial:
    "Multiple ports on this host report the same serial number. Check the port name and path before connecting.",
  portSerialNumber: "Port serial number",
  transportName: (transport: string) => transport,
  historicalPort: "Historical port",
  savedPort: "Saved port",
  portNotRecorded: "Not recorded",
  serialMatch: "Serial number match",
  portCandidate: "Port candidate",
  unmatched: "Unmatched",
  deviceAvailabilityUnknown: "Status unknown",
  deviceListStale: "Out of date. Refresh before connecting.",
  recheckPorts: "Refresh devices",
  checkingPorts: "Checking serial ports…",
  noDevices: "No online devices",
  loading: "Loading",
  retry: "Retry",
  serialIdentity: "Device serial number",
  topologyIdentity: "USB port location",
  unknownIdentity: "Cannot uniquely identify",
  virtualDevice: "Virtual loopback device",
  failure: (code: string) => `Failed: ${code}`,
  deviceLibrary: "Device library",
  deviceInformation: "Device information",
  manufacturer: "Manufacturer",
  driver: "Driver",
  usbVid: "USB VID",
  usbPid: "USB PID",
  serialNumber: "Serial number",
  topologyPath: "Topology path",
  serialTopology: "Serial port topology",
  identityEvidence: "Identity evidence",
  recentConnections: "Recent connections",
  favorites: "Favorites",
  originalBinding: "Saved device",
  replacementDevice: "New device",
  rebindTargetChanged: "Device selection expired. Select the device again.",
  deviceChanged: "Device identity changed. Reopen to review.",
  noRecent: "No recent connections",
  noBindings: "No workspace bindings",
  addFavorite: "Add favorite",
  removeFavorite: "Remove favorite",
  rebind: "Rebind",
  chooseDevice: "Choose a device explicitly",
  binding: "Binding",
  configuration: "Requested configuration",
  refreshRecent: "Refresh recent",
  unavailable: "Unavailable",
  rebindHelp:
    "Choose the intended device using its identity evidence. Rebinding does not open a port.",
};
export function device(id = "device-a"): DeviceDescriptor {
  return {
    deviceId: id,
    hostId: "host",
    systemName: id === "device-a" ? "COM9" : "COM2",
    description: id === "device-a" ? "USB Serial (COM9)" : "USB Serial (COM2)",
    manufacturer: "ACME",
    driver: "driver-v1",
    fingerprint: {
      transport: "serial",
      vid: 4660,
      pid: 22136,
      serialNumber: "serial-42",
      topologyPath: "usb/1/2",
      evidence: "serialNumber",
    },
    capabilities: session().capabilities,
  };
}
export function workspace(): WorkspaceDocumentResult {
  return {
    document: {
      revision: "7",
      value: {
        name: "Bench",
        views: [],
        bindings: [
          {
            bindingId: "probe",
            hostId: "host",
            deviceId: "missing-device",
            fingerprint: { transport: "serial", evidence: "unreliable" },
            configuration: session().configuration,
            reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
          },
        ],
        favoriteBindingIds: ["probe"],
        layout: { sidebarWidth: 224, panelHeight: 192 },
        captures: [],
      },
    },
    scope: {
      scopeId: "workspace:bench",
      target: { hostId: "host", kind: "workspace", id: "bench" },
    },
  };
}

export function favoriteSaved(): WorkspaceDocumentResult {
  const result = workspace();
  result.document.revision = "8";
  result.document.value.favoriteBindingIds = [];
  return result;
}

export function deviceRebound(deviceId = "device-a"): WorkspaceDocumentResult {
  const result = workspace();
  result.document.revision = "8";
  const { systemName: portName, fingerprint } = device(deviceId);
  result.document.value.bindings = result.document.value.bindings.map(
    (binding) => ({ ...binding, deviceId, portName, fingerprint }),
  );
  return result;
}
