import { defaults } from "@serial-workbench/contracts";
import type {
  DeviceDescriptor,
  SessionSnapshot,
  TerminalMode,
  TerminalSettings,
  WorkspaceDocument,
  WorkspaceView,
  TextEncoding,
} from "@serial-workbench/contracts";
import type { SessionTab } from "./session-tabs";
import { addSessionView } from "./workspace-model";
export type WindowViewModes = Readonly<
  Record<
    string,
    {
      receiveMode?: TerminalMode;
      sendMode?: TerminalMode;
      receiveEncoding?: TextEncoding | null;
      sendEncoding?: TextEncoding;
    }
  >
>;

/** A template snapshot is built only for the user's explicit save action. */
export function snapshotWindowLayout(
  document: WorkspaceDocument,
  tabs: readonly SessionTab[],
  sessions: readonly SessionSnapshot[],
  devices: readonly DeviceDescriptor[],
  terminal: TerminalSettings,
  modes: WindowViewModes,
  viewColor = defaults.settings.customAccent,
  preservePresets = false,
): WorkspaceDocument {
  let result: WorkspaceDocument = { ...document, views: [] };
  const views: WorkspaceView[] = [];
  for (const tab of tabs) {
    let view = tab.view ?? document.views.find((view) => view.id === tab.id);
    const { source } = tab;
    const current = sessions.find((item) => item.sessionId === tab.sessionId);
    const port =
      current &&
      devices.find(
        (item) =>
          item.deviceId === current.deviceId &&
          (!source || item.hostId === source.device.hostId),
      );
    // 重连会递增代次。仅同一 Host、设备和会话可以取代标签保留的快照。
    const matchesSource =
      current &&
      port &&
      (!source ||
        (current.sessionId === source.session.sessionId &&
          current.deviceId === source.device.deviceId &&
          BigInt(current.sessionEpoch) >= BigInt(source.session.sessionEpoch)));
    const session = matchesSource ? current : source?.session;
    const device = matchesSource ? port : source?.device;
    if (!view && session && device) {
      const added = addSessionView(
        { ...result, views: [] },
        session,
        device,
        terminal,
        viewColor,
      );
      if (added) {
        result = { ...result, bindings: added.document.bindings };
        view = added.document.views[0];
      }
    }
    if (!view) throw new Error("VIEW_BINDING_UNAVAILABLE");
    if (session && device) {
      const previousBindingId = view.bindingId;
      const binding = result.bindings.find(
        (binding) => binding.bindingId === previousBindingId,
      );
      if (!binding) throw new Error("VIEW_BINDING_UNAVAILABLE");
      if (
        binding.hostId !== device.hostId ||
        binding.deviceId !== device.deviceId
      ) {
        // A toolbar connection rebinds this view only when the layout is saved.
        // Keep other views and favorite presets on their original device.
        const replacement = {
          ...binding,
          bindingId: crypto.randomUUID(),
          hostId: device.hostId,
          deviceId: device.deviceId,
          portName: device.systemName,
          fingerprint: device.fingerprint,
          configuration: preservePresets
            ? binding.configuration
            : session.configuration,
        };
        result = { ...result, bindings: [...result.bindings, replacement] };
        view = { ...view, bindingId: replacement.bindingId };
      }
      const bindingId = view.bindingId;
      result = {
        ...result,
        bindings: result.bindings.map((binding) =>
          binding.bindingId === bindingId &&
          binding.deviceId === device.deviceId &&
          binding.hostId === device.hostId &&
          !preservePresets
            ? {
                ...binding,
                portName: device.systemName,
                configuration: session.configuration,
              }
            : binding,
        ),
      };
    }
    const receiveMode = modes[tab.id]?.receiveMode ?? view.receiveMode;
    const sendMode = modes[tab.id]?.sendMode ?? view.sendMode;
    const receiveEncoding =
      modes[tab.id]?.receiveEncoding === undefined
        ? view.receiveEncoding
        : modes[tab.id]?.receiveEncoding;
    const sendEncoding = modes[tab.id]?.sendEncoding ?? view.sendEncoding;
    views.push({
      ...view,
      id: tab.id,
      receiveMode,
      sendMode,
      receiveEncoding,
      sendEncoding,
    });
  }
  return { ...result, views };
}
