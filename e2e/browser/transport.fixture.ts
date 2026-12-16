import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";

export const device = {
  deviceId: "device",
  hostId: "workbench-gui-host",
  systemName: "reference.transport.tcp",
  driver: "reference.transport",
  fingerprint: { transport: "plugin", evidence: "unreliable" },
  capabilities: session().capabilities,
} satisfies DeviceDescriptor;

export const networkCapabilities = {
  semantics: "stream",
  configuration: false,
  dtr: false,
  rts: false,
  finiteBreak: false,
  queueStatus: false,
  drain: false,
  purgeRx: false,
  purgeTx: false,
} satisfies DeviceDescriptor["capabilities"];

export const builtinTcp = {
  ...device,
  systemName: "swb.builtin.tcp.transport",
  driver: "swb.builtin.tcp",
  capabilities: networkCapabilities,
} satisfies DeviceDescriptor;
