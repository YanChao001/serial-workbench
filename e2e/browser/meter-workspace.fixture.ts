import type { WorkspaceConfiguration } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { defaults } from "./json-fixtures";

export const meterDefinition = JSON.stringify({
  version: "1",
  byteLength: 2,
  fields: ["voltage", "current"].map((id, byteOffset) => ({
    id,
    kind: "integer",
    byteOffset,
    width: 1,
    order: "big",
  })),
});

export const meterWorkspace: WorkspaceConfiguration["workspace"] = {
  ...defaults.workspace,
  name: "Imported bench",
  layout: {
    sidebarWidth: 184,
    panelHeight: 192,
    fieldColumns: { nameWidth: 168, hideDetails: true },
  },
  bindings: [
    {
      bindingId: "meter",
      hostId: "workbench-gui-host",
      deviceId: "device",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      configuration: session().configuration,
      reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
    },
  ],
  views: [
    {
      id: "meter-view",
      bindingId: "meter",
      name: "Meter",
      color: "#2266AA",
      icon: "terminal",
      pinned: false,
      receiveMode: "hex",
      sendMode: "hex",
      chart: {
        format: "json",
        definition: meterDefinition,
        fields: ["current", "voltage"],
      },
    },
  ],
};
