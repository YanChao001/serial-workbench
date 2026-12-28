import { StrictMode, type ReactNode } from "react";
import {
  cleanup,
  act,
  fireEvent,
  render as renderElement,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { Toaster } from "sonner";
import type {
  ActivitySummary,
  Operation,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import {
  WorkspaceLayout,
  type WorkbenchHost,
  type WorkbenchTool,
  type WorkbenchToolContext,
} from "./workspace-layout";
import { addSessionView } from "./workspace-model";
import { WorkspaceStartup } from "./workspace-startup";
import { DiagnosticPanel } from "./diagnostic-panel";
import {
  labels,
  operation,
  session,
  actionCatalog,
  txItem,
} from "./test-fixtures";
import * as streamModel from "./stream-model";
import * as tauri from "@/lib/tauri";
import { workbenchToolLabels } from "./tool-labels";
import { workbenchLayoutLabels } from "./layout-labels";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import { defaults } from "@serial-workbench/contracts";
import { connectionKey } from "@/lib/client-connection-defaults";
import { HostRequestError } from "@serial-workbench/host-client";
import { createHostConnection } from "@/lib/host-client";
import type { HostNativePort } from "@/lib/host-client";
import type { AttachResult } from "@serial-workbench/contracts";
import { createHostWorkspace } from "@/providers/host-controller";
import { I18nContext } from "@/providers/i18n-context";
import {
  CommandsContext,
  type CommandsContextValue,
} from "@/providers/commands-context";
import { commandAvailable, type AppCommand } from "@/commands/types";
import { TooltipProvider } from "@/components/ui/tooltip";

const workbenchI18n = { language: "en", t: createTranslator(en) } as const;
function WorkbenchTestProviders({ children }: { children: ReactNode }) {
  return (
    <I18nContext.Provider value={workbenchI18n}>
      {children}
    </I18nContext.Provider>
  );
}
const render = (content: ReactNode) =>
  renderElement(content, { wrapper: WorkbenchTestProviders });

afterEach(cleanup);
beforeEach(() => {
  render(
    <TooltipProvider>
      <Toaster />
    </TooltipProvider>,
  );
});
const namedSessionLabels = { ...labels, sessionLabel: "Session" };
function workspacePreset(
  adapter: WorkbenchHost,
  baudRate: string,
  deviceId = "device",
) {
  const device = adapter.state.devices.find(
    (item) => item.deviceId === deviceId,
  )!;
  return addSessionView(
    defaults.workspace,
    {
      ...session(),
      deviceId,
      configuration: { ...session().configuration, baudRate },
    },
    device,
    defaults.settings.terminal,
    "#2266AA",
  )!.document;
}
function deviceSelectionFixture() {
  const adapter = host();
  const first = { ...adapter.state.devices[0]!, systemName: "COM5" };
  const second = { ...first, deviceId: "second-device", systemName: "COM14" };
  const secondSession = {
    ...session("second-session"),
    deviceId: second.deviceId,
  };
  adapter.state.devices = [first, second];
  adapter.state.sessions = [session(), secondSession];
  adapter.open = vi.fn((deviceId: string) =>
    Promise.resolve(deviceId === second.deviceId ? secondSession : session()),
  );
  const primary = workspacePreset(adapter, "9600", first.deviceId);
  const secondary = workspacePreset(adapter, "115200", second.deviceId);
  const document: WorkspaceDocument = {
    ...primary,
    bindings: [...primary.bindings, ...secondary.bindings],
    views: [
      { ...primary.views[0]!, id: "primary-view", name: "COM5 primary" },
      { ...secondary.views[0]!, id: "secondary-view", name: "COM14 secondary" },
    ],
  };
  return { adapter, first, second, secondSession, document };
}

it("device selection follows saved-view tabs after an explicit replacement choice", async () => {
  const { adapter, document } = deviceSelectionFixture();
  adapter.state.sessions = [];
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />,
  );
  const picker = screen.getByRole("combobox", { name: labels.devices });
  expect(picker).toHaveTextContent("COM5");
  const primary = screen.getByRole("tab", { name: "COM5 primary" });
  const secondary = screen.getByRole("tab", { name: "COM14 secondary" });
  const panel = screen.getByRole("tabpanel", { name: "COM5 primary" });
  expect(primary).toHaveAttribute("aria-controls", panel.id);
  expect(secondary).toHaveAttribute("aria-controls", panel.id);
  const user = userEvent.setup();
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "COM14" }));
  expect(picker).toHaveTextContent("COM14");
  fireEvent.click(secondary);
  expect(screen.getByRole("tabpanel", { name: "COM14 secondary" })).toBe(panel);
  expect(picker).toHaveTextContent("COM14");
  fireEvent.click(primary);
  expect(picker).toHaveTextContent("COM5");
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});

it("retains saved names for pinned duplicate views after closing their sibling", () => {
  const { adapter, document } = deviceSelectionFixture();
  const views = document.views.map((view, index) => ({
    ...view,
    name: "Sensor",
    pinned: index === 1,
  }));
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={{ ...document, views }}
    />,
  );
  const copy = screen.getByRole("tab", {
    name: "Pinned Sensor (2)",
    selected: true,
  });
  const source = screen.getByRole("tab", { name: "Sensor (1)" });
  fireEvent.click(source);
  fireEvent.keyDown(source, { key: "Delete" });
  expect(copy).toHaveAccessibleName("Pinned Sensor (2)");
  expect(copy).toHaveAttribute("aria-selected", "true");
});

it("keeps the active device on pin changes and closes to the visible neighbor", () => {
  const { adapter, document } = deviceSelectionFixture();
  adapter.state.sessions = [];
  const first = document.views[0]!;
  const second = document.views[1]!;
  const third = { ...first, id: "monitor", name: "Monitor" };
  const content = (views: WorkspaceDocument["views"]) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={{ ...document, views }}
    />
  );
  const mounted = render(content([first, second, third]));
  const active = screen.getByRole("tab", { selected: true });
  const picker = screen.getByRole("combobox", { name: labels.devices });
  mounted.rerender(
    content([first, { ...second, pinned: true }, { ...third, pinned: true }]),
  );
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "COM14 secondary",
    "Monitor",
    "COM5 primary",
  ]);
  expect(active).toHaveAttribute("aria-selected", "true");
  expect(picker).toHaveTextContent("COM5");
  expect(screen.getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    active.id,
  );
  fireEvent.keyDown(active, { key: "Home" });
  expect(picker).toHaveTextContent("COM14");
  fireEvent.keyDown(screen.getByRole("tab", { selected: true }), {
    key: "Delete",
  });
  const monitor = screen.getByRole("tab", { name: /Monitor/, selected: true });
  expect(monitor).toHaveFocus();
  expect(picker).toHaveTextContent("COM5");
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});

it("shows reconnect progress only on the tab whose live session disconnected", async () => {
  const { adapter, document, secondSession } = deviceSelectionFixture();
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />
  );
  const view = render(content());
  const first = screen.getByRole("tab", { name: "COM5 primary" });
  const second = screen.getByRole("tab", { name: "COM14 secondary" });
  fireEvent.click(screen.getByRole("button", { name: "Open COM5" }));
  await waitFor(() => expect(first).toHaveAccessibleDescription("Connected"));
  fireEvent.click(second);
  fireEvent.click(screen.getByRole("button", { name: "Open COM14" }));
  await waitFor(() => expect(second).toHaveAccessibleDescription("Connected"));
  adapter.state.sessions = [
    {
      ...session(),
      state: "disconnected",
      reconnect: { state: "waiting", attempts: "1" },
    },
    secondSession,
  ];
  view.rerender(content());
  expect(first).toHaveAccessibleDescription("Waiting to retry");
  expect(second).toHaveAccessibleDescription("Connected");
  expect(second).toHaveAttribute("aria-selected", "true");
  expect(adapter.open).toHaveBeenCalledTimes(2);
  expect(adapter.send).not.toHaveBeenCalled();
});

it("device selection ignores a vanished replacement choice and falls back to its current view", async () => {
  const { adapter, first, document } = deviceSelectionFixture();
  adapter.state.sessions = [];
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />
  );
  const mounted = render(content());
  const picker = screen.getByRole("combobox", { name: labels.devices });
  const user = userEvent.setup();
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "COM14" }));
  adapter.state = { ...adapter.state, devices: [first] };
  mounted.rerender(content());
  expect(picker).toHaveTextContent("COM5");
  expect(screen.getByRole("button", { name: "Open COM5" })).toBeEnabled();
  expect(adapter.open).not.toHaveBeenCalled();
});
it("device selection keeps a confirmed default when discovery inserts another device first", async () => {
  const { adapter, first, second } = deviceSelectionFixture();
  adapter.state.sessions = [];
  adapter.state.devices = [first];
  const content = () => <WorkspaceLayout host={adapter} labels={labels} />;
  const mounted = render(content());
  const user = userEvent.setup();
  const picker = screen.getByRole("combobox", { name: labels.devices });
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "COM5" }));
  adapter.state = { ...adapter.state, devices: [second, first] };
  mounted.rerender(content());
  expect(picker).toHaveTextContent("COM5");
  expect(screen.getByRole("button", { name: "Open COM5" })).toBeEnabled();
  expect(adapter.open).not.toHaveBeenCalled();
});

it("keeps a selected port unmatched when the same ID moves to another board", async () => {
  const { adapter, first, second } = deviceSelectionFixture();
  const port = {
    ...second,
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "A",
    } as const,
  };
  adapter.state.sessions = [];
  adapter.state.devices = [first, port];
  const content = () => <WorkspaceLayout host={adapter} labels={labels} />;
  const mounted = render(content());
  const user = userEvent.setup();
  const picker = screen.getByRole("combobox", { name: labels.devices });
  const selectPort = async () => {
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "COM14" }));
  };
  await selectPort();
  adapter.state.devices = [{ ...port, driver: "updated" }, first];
  mounted.rerender(content());
  const open = { name: "Open COM14" };
  expect(screen.getByRole("button", open)).toBeEnabled();
  const replacement = {
    ...port,
    fingerprint: { ...port.fingerprint, serialNumber: "B" },
  };
  adapter.state.devices = [first, replacement];
  mounted.rerender(content());
  expect(picker).toHaveTextContent(labels.bindingUnmatched);
  expect(screen.queryByRole("button", open)).toBeNull();
  adapter.state.devices = [first];
  mounted.rerender(content());
  expect(picker).toHaveTextContent(labels.bindingUnmatched);
  adapter.state.devices = [first, replacement];
  mounted.rerender(content());
  expect(picker).toHaveTextContent(labels.bindingUnmatched);
  expect(adapter.open).not.toHaveBeenCalled();
  await selectPort();
  await user.click(screen.getByRole("button", open));
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(vi.mocked(adapter.open).mock.calls[0]?.[0]).toBe(port.deviceId);
  expect(adapter.send).not.toHaveBeenCalled();
});

it("device selection drops a closed view's replacement choice when its neighbor becomes active", async () => {
  const { adapter, first, document } = deviceSelectionFixture();
  adapter.state.sessions = [];
  adapter.state.devices = [
    ...adapter.state.devices,
    { ...first, deviceId: "third-device", systemName: "COM7" },
  ];
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "COM14 secondary" }));
  const picker = screen.getByRole("combobox", { name: labels.devices });
  const user = userEvent.setup();
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "COM7" }));
  fireEvent.click(screen.getByRole("button", { name: "Close view" }));
  expect(
    screen.getByRole("tab", { name: "COM5 primary", selected: true }),
  ).toBeInTheDocument();
  expect(picker).toHaveTextContent("COM5");
  expect(adapter.open).not.toHaveBeenCalled();
});
it("device selection recovers a unique serial fingerprint after device identity and port name change without opening", async () => {
  const { adapter, first, second, document } = deviceSelectionFixture();
  const fingerprint = {
    transport: "serial" as const,
    evidence: "serialNumber" as const,
    vid: 0x1a86,
    pid: 0x7523,
    serialNumber: "board-5",
  };
  document.bindings[0]!.fingerprint = fingerprint;
  adapter.state.sessions = [];
  adapter.state.devices = [
    second,
    {
      ...first,
      deviceId: "replacement-device",
      systemName: "COM9",
      fingerprint,
    },
  ];
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />,
  );
  expect(
    screen.getByRole("combobox", { name: labels.devices }),
  ).toHaveTextContent("COM9");
  expect(screen.getByRole("button", { name: "Open COM9" })).toBeEnabled();
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open COM9" }));
  await waitFor(() =>
    expect(adapter.open).toHaveBeenCalledWith(
      "replacement-device",
      expect.any(AbortSignal),
      expect.objectContaining({ baudRate: "9600" }),
    ),
  );
});
it("device selection waits for a missing saved binding to appear without choosing the first port", () => {
  const { adapter, first, second, document } = deviceSelectionFixture();
  adapter.state.sessions = [];
  adapter.state.devices = [second];
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />
  );
  const mounted = render(content());
  const picker = screen.getByRole("combobox", { name: labels.devices });
  expect(picker).not.toHaveTextContent("COM14");
  expect(screen.getByRole("button", { name: /^Open(?: |$)/ })).toBeDisabled();
  adapter.state = { ...adapter.state, devices: [second, first] };
  mounted.rerender(content());
  expect(picker).toHaveTextContent("COM5");
  expect(screen.getByRole("button", { name: "Open COM5" })).toBeEnabled();
  expect(adapter.open).not.toHaveBeenCalled();
});
it("device selection preselects a weak legacy COM5 view and opens only on request with its saved preset", async () => {
  const { adapter, first, second, document } = deviceSelectionFixture();
  const fingerprint = {
    transport: "serial" as const,
    evidence: "unreliable" as const,
  };
  document.views[0]!.name = "COM5";
  document.bindings[0]!.fingerprint = fingerprint;
  Reflect.deleteProperty(document.bindings[0]!, "portName");
  adapter.state.sessions = [];
  adapter.state.devices = [
    second,
    { ...first, deviceId: "current-com5", fingerprint },
  ];
  adapter.open = vi
    .fn()
    .mockResolvedValue({ ...session(), deviceId: "current-com5" });
  const save = vi.fn();
  const original = structuredClone(document);
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      onSaveWindowLayout={save}
    />,
  );
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(document).toEqual(original);
  expect(
    screen.getByRole("combobox", { name: labels.devices }),
  ).toHaveTextContent(/^COM5$/);
  const open = screen.getByRole("button", { name: "Open COM5" });
  expect(open).toBeEnabled();
  fireEvent.click(open);
  await waitFor(() =>
    expect(adapter.open).toHaveBeenCalledWith(
      "current-com5",
      expect.any(AbortSignal),
      expect.objectContaining({ baudRate: "9600" }),
    ),
  );
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("device selection keeps an explicit weak port hint across tab selection and custom view renaming", async () => {
  const { adapter, first, second, document } = deviceSelectionFixture();
  const fingerprint = {
    transport: "serial" as const,
    evidence: "unreliable" as const,
  };
  document.views[0]!.name = "传感器";
  Object.assign(document.bindings[0]!, { portName: "COM5", fingerprint });
  adapter.state.sessions = [];
  adapter.state.devices = [
    second,
    { ...first, deviceId: "current-com5", fingerprint },
  ];
  adapter.open = vi
    .fn()
    .mockResolvedValue({ ...session(), deviceId: "current-com5" });
  const save = vi.fn();
  const content = (value: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={value}
      workspaceKey="port-hint"
      onSaveWindowLayout={save}
    />
  );
  const mounted = render(content(document));
  const picker = screen.getByRole("combobox", { name: labels.devices });
  expect(picker).toHaveTextContent(/^COM5$/);
  fireEvent.click(screen.getByRole("tab", { name: "COM14 secondary" }));
  expect(picker).toHaveTextContent(/^COM14$/);
  fireEvent.click(screen.getByRole("tab", { name: "传感器" }));
  expect(picker).toHaveTextContent(/^COM5$/);
  const renamed: WorkspaceDocument = {
    ...document,
    views: document.views.map((view, index) =>
      index === 0 ? { ...view, name: "温度传感器" } : view,
    ),
  };
  mounted.rerender(content(renamed));
  expect(
    screen.getByRole("tab", { name: "温度传感器", selected: true }),
  ).toBeInTheDocument();
  expect(picker).toHaveTextContent(/^COM5$/);
  mounted.unmount();
  render(content(renamed));
  expect(
    screen.getByRole("combobox", { name: labels.devices }),
  ).toHaveTextContent(/^COM5$/);
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  const open = screen.getByRole("button", { name: "Open COM5" });
  expect(open).toBeEnabled();
  fireEvent.click(open);
  await waitFor(() =>
    expect(adapter.open).toHaveBeenCalledWith(
      "current-com5",
      expect.any(AbortSignal),
      expect.objectContaining({ baudRate: "9600" }),
    ),
  );
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it.each([
  "no port hint",
  "foreign Host",
  "different transport",
  "ambiguous port name",
] as const)(
  "device selection leaves a weak port hint unmatched with %s",
  async (mismatch) => {
    const { adapter, first, second, document } = deviceSelectionFixture();
    const fingerprint = {
      transport: "serial" as const,
      evidence: "unreliable" as const,
    };
    adapter.state.sessions = [];
    Object.assign(document.bindings[0]!, { portName: "COM5", fingerprint });
    adapter.state.devices = [
      { ...first, deviceId: "current-com5", fingerprint },
      second,
    ];
    if (mismatch === "no port hint") {
      Reflect.deleteProperty(document.bindings[0]!, "portName");
      document.views[0]!.name = "Sensor primary";
    } else if (mismatch === "foreign Host") {
      document.bindings[0]!.hostId = "foreign-host";
    } else if (mismatch === "different transport") {
      adapter.state.devices[0]!.fingerprint = {
        transport: "virtual",
        evidence: "unreliable",
      };
    } else if (mismatch === "ambiguous port name") {
      adapter.state.devices = [
        ...adapter.state.devices,
        { ...first, deviceId: "second-com5", fingerprint },
      ];
    }
    render(
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={document}
      />,
    );
    const picker = screen.getByRole("combobox", { name: labels.devices });
    expect(picker).toHaveTextContent(labels.bindingUnmatched);
    expect(picker).not.toHaveTextContent("COM14");
    expect(screen.getByRole("button", { name: /^Open(?: |$)/ })).toBeDisabled();
    const user = userEvent.setup();
    await user.click(picker);
    const unavailable = screen.getByRole("option", {
      name: (name) => name.endsWith(labels.bindingUnmatched),
    });
    expect(unavailable).toHaveAttribute("aria-disabled", "true");
    expect(unavailable).toHaveAttribute("data-state", "checked");
    const candidates =
      mismatch === "ambiguous port name"
        ? ["COM5 · current-com5", "COM5 · second-com5"]
        : ["COM5"];
    for (const name of candidates)
      expect(screen.getByRole("option", { name })).toHaveAttribute(
        "data-state",
        "unchecked",
      );
    expect(adapter.open).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);
it("device selection follows its confirmed running source before an unsaved template binding", async () => {
  const { adapter, document, secondSession } = deviceSelectionFixture();
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />,
  );
  const picker = screen.getByRole("combobox", { name: labels.devices });
  const user = userEvent.setup();
  await user.click(picker);
  await user.click(screen.getByRole("option", { name: "COM14" }));
  fireEvent.click(screen.getByRole("button", { name: "Open COM14" }));
  await waitFor(() =>
    expect(adapter.watchSession).toHaveBeenCalledWith(
      secondSession.sessionId,
      expect.any(Function),
    ),
  );
  fireEvent.click(screen.getByRole("tab", { name: "COM5 primary" }));
  expect(picker).toHaveTextContent("COM14");
  expect(document.bindings[0]!.deviceId).toBe("device");
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
});

it("uses the selected workspace connection preset ahead of remembered device preferences", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={workspacePreset(adapter, "9600")}
      connectionDefaults={{
        [connectionKey("host", "device")]: {
          ...session().configuration,
          baudRate: "115200",
        },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() =>
    expect(adapter.open).toHaveBeenCalledWith(
      "device",
      expect.any(AbortSignal),
      expect.objectContaining({ baudRate: "9600" }),
    ),
  );
});
it("keeps an explicitly opened connection usable in cloned views and another workspace without reopening the device", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const content = (document: WorkspaceDocument, key = "original") => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      workspaceKey={key}
    />
  );
  const mounted = render(content(original));
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(adapter.open).toHaveBeenCalledOnce());
  const source = original.views[0]!;
  const clone = {
    ...original,
    views: [
      ...original.views,
      {
        ...source,
        id: "cloned",
        bindingId: "cloned-binding",
        name: "Cloned view",
      },
    ],
    bindings: [
      ...original.bindings,
      { ...original.bindings[0]!, bindingId: "cloned-binding" },
    ],
  };
  mounted.rerender(content(clone));
  fireEvent.click(await screen.findByRole("tab", { name: "Cloned view" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "probe" },
  });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  mounted.rerender(content({ ...clone, views: [clone.views[1]!] }, "another"));
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(adapter.open).toHaveBeenCalledOnce();
  adapter.state.sessions = adapter.state.sessions.map((value) => ({
    ...value,
    sessionEpoch: String(BigInt(value.sessionEpoch) + 1n),
  }));
  mounted.rerender(
    content({ ...clone, views: [clone.views[1]!] }, "retired-epoch"),
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
});

it("selects the restored view's bound device before the first enumerated port", () => {
  const adapter = host();
  adapter.state.sessions = [];
  adapter.state.devices = [
    ...adapter.state.devices,
    {
      ...adapter.state.devices[0]!,
      deviceId: "second",
      systemName: "Second serial",
    },
  ];
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={workspacePreset(adapter, "9600", "second")}
    />,
  );
  expect(
    screen.getByRole("combobox", { name: labels.devices }),
  ).toHaveTextContent("Second serial");
  expect(
    screen.getByRole("button", { name: "Open Second serial" }),
  ).toBeEnabled();
});

it("requires an explicit device choice when the restored binding is unavailable on this Host", () => {
  const adapter = host();
  adapter.state.sessions = [];
  const document = workspacePreset(adapter, "9600");
  document.bindings = document.bindings.map((binding) => ({
    ...binding,
    hostId: "other-host",
  }));
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
    />,
  );
  expect(screen.getByRole("button", { name: /^Open(?: |$)/ })).toBeDisabled();
  expect(adapter.open).not.toHaveBeenCalled();
});

it("connects an explicitly chosen replacement device in the existing workspace view after access succeeds", async () => {
  const adapter = host();
  let document = workspacePreset(adapter, "9600");
  document = {
    ...document,
    bindings: document.bindings.map((binding) => ({
      ...binding,
      hostId: "retired-host",
      deviceId: "retired-device",
    })),
  };
  const original = structuredClone(document);
  const viewId = document.views[0]!.id;
  let completeOpen: (() => void) | undefined;
  adapter.open = vi.fn<WorkbenchHost["open"]>(
    () => new Promise((resolve) => (completeOpen = () => resolve(session()))),
  );
  const save = vi.fn(async (value: WorkspaceDocument) => {
    document = value;
  });
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ [viewId]: "retained draft" }}
      onSaveWindowLayout={save}
      onCloseSession={vi.fn()}
    />
  );
  const mounted = render(content());
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: labels.devices }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  await user.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(adapter.watchSession).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "retained draft",
  );
  await act(async () => completeOpen?.());
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toBeEnabled();
  // jsdom 没有控件布局，发送手势仍需判断松手位置。
  vi.spyOn(send, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 48, 88),
  );
  await user.click(send);
  expect(adapter.send).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: "session", sessionEpoch: "1" }),
    new TextEncoder().encode("retained draft"),
    expect.any(AbortSignal),
    expect.any(String),
  );
  await user.click(screen.getByRole("button", { name: labels.saveDrafts }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(document.views).toHaveLength(1);
  expect(document.views[0]).toMatchObject({
    id: viewId,
    name: "Virtual serial",
  });
  expect(
    document.bindings.find(
      (binding) => binding.bindingId === document.views[0]!.bindingId,
    ),
  ).toMatchObject({ hostId: "host", deviceId: "device" });
  expect(original.bindings[0]?.hostId).toBe("retired-host");
  mounted.rerender(content());
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "retained draft",
  );
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.watchSession).toHaveBeenCalledOnce();
});

it("keeps the selected view's connection preset when its unavailable device is explicitly replaced", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  const document = workspacePreset(adapter, "9600");
  document.bindings[0]!.deviceId = "retired-device";
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      connectionDefaults={{
        [connectionKey("host", "device")]: {
          ...session().configuration,
          baudRate: "230400",
        },
      }}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: labels.devices }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  await user.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  expect(adapter.open).toHaveBeenCalledWith(
    "device",
    expect.any(AbortSignal),
    expect.objectContaining({ baudRate: "9600" }),
  );
});

it("opens all matching saved views without switching away from the view the user connected", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const document = {
    ...original,
    views: [
      ...original.views,
      { ...original.views[0]!, id: "second-view", name: "Second view" },
    ],
  };
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ "second-view": "second draft" }}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Second view" }));
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
  expect(screen.getByRole("tab", { name: "Second view" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "second draft",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Virtual serial" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "first draft" },
  });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  fireEvent.click(screen.getByRole("tab", { name: "Second view" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "second draft",
  );
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.watchSession).toHaveBeenCalledOnce();
});

it("offers connect for an offline view when its chosen device is already connected in another tab", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const document = {
    ...original,
    bindings: [
      ...original.bindings,
      {
        ...original.bindings[0]!,
        bindingId: "old-binding",
        deviceId: "retired-device",
      },
    ],
    views: [
      ...original.views,
      {
        ...original.views[0]!,
        id: "offline-view",
        bindingId: "old-binding",
        name: "Offline view",
      },
    ],
  };
  const close = vi.fn();
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      onCloseSession={close}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("button", { name: "Close session" });
  fireEvent.click(screen.getByRole("tab", { name: "Offline view" }));
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: labels.devices }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  await user.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(adapter.open).toHaveBeenCalledTimes(2));
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  expect(screen.getByRole("tab", { name: "Offline view" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "replacement" },
  });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(close).not.toHaveBeenCalled();
  expect(adapter.watchSession).toHaveBeenCalledOnce();
});

it("keeps the original view and its draft when connecting a replacement is denied", async () => {
  const adapter = host();
  const document = workspacePreset(adapter, "9600");
  document.bindings[0]!.deviceId = "missing-device";
  adapter.trustedConnect = vi
    .fn()
    .mockRejectedValue({ code: "PERMISSION_DENIED" });
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ [document.views[0]!.id]: "do not lose" }}
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: labels.devices }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  await user.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(adapter.trustedConnect).toHaveBeenCalledOnce());
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "do not lose",
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(adapter.watchSession).not.toHaveBeenCalled();
  expect(adapter.open).not.toHaveBeenCalled();
  expect(document.bindings[0]?.deviceId).toBe("missing-device");
});

it.each(["saved", "runtime"])(
  "reconnects %s and duplicated views to the new session together while retaining independent drafts",
  async (kind) => {
    const adapter = host();
    const document =
      kind === "saved" ? workspacePreset(adapter, "9600") : defaults.workspace;
    const props = { host: adapter, labels, initialWorkspace: document };
    const mounted = render(<WorkspaceLayout {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await waitFor(() => expect(adapter.watchSession).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "New view" }));
    const second = screen.getByRole("tab", { selected: true });
    fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
      target: { value: "second draft" },
    });
    const closed = { ...session(), state: "closed" as const };
    const reopened = { ...session("reopened"), sessionEpoch: "2" };
    adapter.state = { ...adapter.state, sessions: [] };
    adapter.open = vi.fn(async () => {
      adapter.state = { ...adapter.state, sessions: [closed, reopened] };
      return reopened;
    });
    mounted.rerender(<WorkspaceLayout {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
    );
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(adapter.send).toHaveBeenCalledOnce());
    expect(adapter.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: "reopened", sessionEpoch: "2" }),
      new TextEncoder().encode("second draft"),
      expect.any(AbortSignal),
      expect.any(String),
    );
    fireEvent.click(screen.getByRole("tab", { selected: false }));
    fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
      target: { value: "first draft" },
    });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    fireEvent.click(second);
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      "second draft",
    );
    expect(adapter.watchSession).toHaveBeenCalledTimes(2);
  },
);

it("restores each workspace's display modes when the view ids are the same", () => {
  const adapter = host();
  const preset = workspacePreset(adapter, "9600");
  const content = (key: string) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={preset}
      workspaceKey={key}
    />
  );
  const mounted = render(content("first"));
  fireEvent.click(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "HEX",
    }),
  );
  fireEvent.click(
    within(screen.getByRole("region", { name: "Send" })).getByRole("radio", {
      name: "HEX",
    }),
  );
  mounted.rerender(content("second"));
  expect(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "Text",
    }),
  ).toBeChecked();
  expect(
    within(screen.getByRole("region", { name: "Send" })).getByRole("radio", {
      name: "Text",
    }),
  ).toBeChecked();
});

it("does not reuse an earlier workspace's connection overrides when opening another preset", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  adapter.open = vi.fn().mockResolvedValue({
    ...session(),
    configuration: { ...session().configuration, baudRate: "9600" },
  });
  const first = workspacePreset(adapter, "9600");
  const second = workspacePreset(adapter, "115200");
  const mounted = render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={first}
      workspaceKey="first"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    ).toBeEnabled(),
  );
  mounted.rerender(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={second}
      workspaceKey="second"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() =>
    expect(adapter.open).toHaveBeenLastCalledWith(
      "device",
      expect.any(AbortSignal),
      expect.objectContaining({ baudRate: "115200" }),
    ),
  );
});
it("updates visible view metadata and adds new views without reopening a closed view", () => {
  const adapter = host();
  const workspace = addSessionView(
    defaults.workspace,
    session(),
    adapter.state.devices[0]!,
    defaults.settings.terminal,
    "#2266AA",
  )!.document;
  const original = workspace.views[0]!;
  const content = (document: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ [original.id]: "LOCAL DRAFT" }}
    />
  );
  const mounted = render(content(workspace));
  const edited = {
    ...workspace,
    views: [
      {
        ...original,
        name: "Edited view",
        color: "#AA2266",
        icon: "cpu",
        pinned: true,
      },
    ],
  };
  mounted.rerender(content(edited));
  const tab = screen.getByRole("tab", { name: /Edited view/ });
  expect(tab).toHaveAccessibleName(`${labels.pinned} Edited view`);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "LOCAL DRAFT",
  );
  fireEvent.click(screen.getByRole("button", { name: "Close view" }));
  mounted.rerender(content({ ...edited, name: "Renamed workspace" }));
  expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  mounted.rerender(
    content({
      ...edited,
      views: [
        ...edited.views,
        { ...original, id: "cloned-view", name: "Cloned view" },
      ],
    }),
  );
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("tab", { name: "Cloned view" })).toBeInTheDocument();
  expect(adapter.open).not.toHaveBeenCalled();
});
it("reports backend exact-send permission denial without claiming successful transmission", async () => {
  const adapter = host();
  adapter.checkAction = vi.fn<WorkbenchHost["checkAction"]>(async (input) => ({
    actionId: input.actionId,
    target: input.target,
    allowed: false,
  }));
  adapter.send = vi
    .fn<WorkbenchHost["send"]>()
    .mockRejectedValue({ code: "PERMISSION_DENIED" });
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      formatError={(error) => error.code ?? "INTERNAL"}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "DO NOT TRANSMIT" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("PERMISSION_DENIED"),
  );
  expect(adapter.send).toHaveBeenCalledOnce();
});
it("submits exact bytes during advisory checking and keeps close usable during send admission", async () => {
  const adapter = host();
  adapter.watchActions = vi.fn<WorkbenchHost["watchActions"]>(
    (inputs, listener) => {
      listener(
        inputs.map((input) => ({
          input,
          result:
            input.actionId === "session.tx"
              ? null
              : {
                  actionId: input.actionId,
                  target: input.target,
                  allowed: true,
                },
          error: null,
        })),
      );
      return () => {};
    },
  );
  let release: (() => void) | undefined;
  const sendNormally = adapter.send;
  adapter.send = vi.fn<WorkbenchHost["send"]>(
    (...args) =>
      new Promise((resolve, reject) => {
        release = () => void sendNormally(...args).then(resolve, reject);
      }),
  );
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      onCloseSession={vi.fn().mockResolvedValue(undefined)}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "x".repeat(10000) },
  });
  const send = screen.getByRole("button", { name: "Send" });
  expect(send).toBeEnabled();
  fireEvent.click(send);
  await waitFor(() => expect(adapter.send).toHaveBeenCalledOnce());
  expect(adapter.send).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    }),
    new TextEncoder().encode("x".repeat(10000)),
    expect.any(AbortSignal),
    "1869",
  );
  expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled();
  await act(async () => release?.());
  await waitFor(() => expect(adapter.send).toHaveBeenCalledOnce());
});
it("does not reproject retained receive data for each draft keystroke", async () => {
  const adapter = host();
  adapter.state.streams = new Map([
    [
      "session",
      {
        items: [txItem("tx")],
        error: null,
        trimmed: false,
      },
    ],
  ]);
  const project = vi.spyOn(streamModel, "projectStreamItems");
  try {
    render(<WorkspaceLayout host={adapter} labels={labels} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    const draft = screen.getByRole("textbox", { name: "Send input" });
    await waitFor(() => expect(screen.getByText("Hello")).toBeVisible());
    project.mockClear();
    for (let length = 1; length <= 20; length++)
      fireEvent.change(draft, { target: { value: "x".repeat(length) } });
    expect(draft).toHaveValue("x".repeat(20));
    expect(project).not.toHaveBeenCalled();
  } finally {
    project.mockRestore();
  }
});
async function namedSessionConnection(
  options: {
    hostId?: string;
    instanceEpoch?: string;
    generation?: string;
  } = {},
) {
  const attachment: AttachResult = {
    hostId: options.hostId ?? "host",
    instanceEpoch: options.instanceEpoch ?? "1",
    protocolVersion: "1.0",
    catalogVersion: "1",
    actorId: "actor",
    clientId: "client",
    requestContext: "fixture-context",
    requestContextAcceptUntil: "2026-11-11T00:00:00Z",
    limits: {
      maxRequestBytes: "100000",
      maxPageItems: "100",
      maxBatchBytes: "100000",
      maxReaderQueueBytes: "100000",
      resultRetentionMs: "1000",
      maxLeaseTtlMs: "1000",
    },
  };
  const port: HostNativePort = {
    attachment: vi
      .fn()
      .mockResolvedValue({ attachment, generation: options.generation ?? "1" }),
    request: vi.fn(),
    rawRequest: vi.fn(),
    subscribe: vi.fn(),
    rawSubscribe: vi.fn(),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    rawUnsubscribe: vi.fn().mockResolvedValue(undefined),
    ack: vi.fn().mockResolvedValue(undefined),
  };
  return createHostConnection(port);
}

it("keeps the active manual recording when a file transfer temporarily owns the port", async () => {
  const adapter = host();
  adapter.connection = await namedSessionConnection();
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  const recording = toolLabels.manualRecording!;
  const layout = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={toolLabels}
      renderTool={() => null}
    />
  );
  const view = render(layout());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  const recorder = () => screen.getByRole("button", { name: recording.title });
  fireEvent.click(recorder());
  const start = await screen.findByRole("button", { name: recording.start });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  const current = session();
  adapter.state = {
    ...adapter.state,
    sessions: [
      {
        ...current,
        lease: {
          kind: "file_protocol",
          state: "active",
          leaseId: "transfer",
          actorId: "sender",
          sessionId: current.sessionId,
          sessionEpoch: current.sessionEpoch,
          ownerOperationId: "operation",
          executionMode: "independent",
          expiresAtMonoNs: "5000",
        },
      },
    ],
  };
  view.rerender(layout());
  fireEvent.click(recorder());
  expect(
    await screen.findByRole("button", { name: recording.stop }),
  ).toBeEnabled();
  view.unmount();
  adapter.connection.dispose();
});

it("keeps the draft and tab identity when another device has the same name", async () => {
  const adapter = host();
  adapter.connection = await namedSessionConnection();
  const view = render(
    <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const tab = await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "CURRENT EDIT" },
  });
  const original = adapter.state.devices[0]!;
  const peer = { ...original, deviceId: "other-device" };
  function refresh(devices: typeof adapter.state.devices) {
    adapter.state = { ...adapter.state, devices };
    view.rerender(
      <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
    );
  }
  refresh([peer, original]);
  expect(tab).toHaveAccessibleName("Virtual serial · device");
  refresh([peer]);
  expect(tab).toHaveAccessibleName("Virtual serial · device");
  refresh([original]);
  expect(tab).toHaveAccessibleName("Virtual serial");
  expect(screen.getByRole("tab", { selected: true })).toBe(tab);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "CURRENT EDIT",
  );
  expect(adapter.send).not.toHaveBeenCalled();
  adapter.connection.dispose();
});

it("retains a source-proven friendly session tab and its draft when the Host attachment retires", async () => {
  const adapter = host();
  adapter.connection = await namedSessionConnection();
  const view = render(
    <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "CURRENT EDIT" },
  });
  adapter.connection.dispose();
  adapter.connection = undefined;
  adapter.state = {
    ...adapter.state,
    status: "error",
    error: new Error("retired attachment"),
    devices: [],
    sessions: [],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={namedSessionLabels} />);
  expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
    "Virtual serial",
  );
  expect(screen.getByRole("tab", { selected: true })).not.toHaveTextContent(
    "session-session",
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "CURRENT EDIT",
  );
});

it("retains a source-proven friendly session tab when only its device descriptor disappears", async () => {
  const adapter = host();
  adapter.connection = await namedSessionConnection();
  const view = render(
    <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  adapter.state = { ...adapter.state, devices: [] };
  view.rerender(<WorkspaceLayout host={adapter} labels={namedSessionLabels} />);
  expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
    "Virtual serial",
  );
  adapter.connection.dispose();
});

it.each(["Host", "instance", "generation", "session epoch"])(
  "does not borrow a prior friendly session tab label after its %s changes",
  async (changed) => {
    const adapter = host();
    adapter.connection = await namedSessionConnection();
    const previous = adapter.connection;
    const view = render(
      <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await screen.findByRole("tab", { name: "Virtual serial" });
    fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
      target: { value: "CURRENT EDIT" },
    });
    adapter.connection = await namedSessionConnection({
      hostId: changed === "Host" ? "replacement-host" : "host",
      instanceEpoch: changed === "instance" ? "2" : "1",
      generation: changed === "generation" ? "2" : "1",
    });
    adapter.state = {
      ...adapter.state,
      devices: [],
      sessions: [
        { ...session(), sessionEpoch: changed === "session epoch" ? "2" : "1" },
      ],
    };
    view.rerender(
      <WorkspaceLayout host={adapter} labels={namedSessionLabels} />,
    );
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe(
      "Session",
    );
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      "CURRENT EDIT",
    );
    previous.dispose();
    adapter.connection.dispose();
  },
);

it("uses a generic session label for an unknown source instead of opaque identities", async () => {
  const adapter = host();
  adapter.state = {
    ...adapter.state,
    devices: [],
    operationSummaries: [operation("unknown-name")],
  };
  render(<WorkspaceLayout host={adapter} labels={namedSessionLabels} />);
  await locateActivity("Locate unknown-name");
  expect(screen.getByRole("tab", { selected: true }).textContent).toBe(
    "Session",
  );
});

it.each(["", " \t ", "  Motor controller  ", "串口 A"])(
  "uses a safe generic tab label only for blank custom session names: %j",
  (name) => {
    const adapter = host();
    render(
      <WorkspaceLayout
        host={adapter}
        labels={namedSessionLabels}
        initialWorkspace={{
          ...defaults.workspace,
          views: [
            {
              id: "opaque-internal-view",
              name,
              color: "#2266aa",
              icon: "terminal",
              pinned: false,
              receiveMode: "text",
              sendMode: "text",
              bindingId: "unknown-binding",
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole("tab").textContent).toBe(
      name.trim() ? name : "Session",
    );
  },
);
it("requests actual enumeration only when the COM picker opens and retains the draft", async () => {
  const adapter = host();
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout host={adapter} labels={labels} toolLabels={toolLabels} />,
  );
  const draft = screen.getByRole("textbox", { name: "Send input" });
  fireEvent.change(draft, { target: { value: "RETAINED DRAFT" } });
  const picker = screen.getByRole("combobox", { name: "Choose device" });
  expect(adapter.refresh).not.toHaveBeenCalled();
  fireEvent.keyDown(picker, { key: "Enter" });
  await screen.findByRole("listbox");
  expect(adapter.refresh).toHaveBeenCalledWith({ enumerateDevices: true });
  expect(adapter.refresh).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument(),
  );
  expect(adapter.refresh).toHaveBeenCalledOnce();
  expect(draft).toHaveValue("RETAINED DRAFT");
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});
it("disables view duplication when a retained local tab has no ready session", async () => {
  const adapter = host();
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "CURRENT EDIT" },
  });
  adapter.state = {
    ...adapter.state,
    status: "error",
    error: new Error("offline"),
    sessions: [],
    devices: [],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(screen.getByRole("button", { name: "New view" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "CURRENT EDIT",
  );
});
it("warns of a possible reset only before opening a physical serial port", async () => {
  const adapter = host();
  const virtual = adapter.state.devices[0]!;
  adapter.state.devices = [
    {
      ...virtual,
      systemName: "COM5",
      fingerprint: { transport: "serial", evidence: "unreliable" },
    },
    { ...virtual, deviceId: "virtual" },
  ];
  adapter.state.sessions = [];
  const content = () => <WorkspaceLayout host={adapter} labels={labels} />;
  const view = render(content());
  const open = screen.getByRole("button", { name: "Open COM5" });
  const hint = en["workbench.openResetHint"];
  expect(open).toHaveAccessibleDescription(hint);
  fireEvent.focus(open);
  expect(await screen.findByRole("tooltip")).toHaveTextContent(hint);
  fireEvent.blur(open);

  // Another client opened COM5. Attaching this view will reuse that session.
  adapter.state.sessions = [session()];
  view.rerender(content());
  expect(
    screen.getByRole("button", { name: "Open COM5" }),
  ).not.toHaveAccessibleDescription(hint);

  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: labels.devices }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  expect(
    screen.getByRole("button", { name: "Open Virtual serial" }),
  ).not.toHaveAccessibleDescription(hint);
  expect(adapter.open).not.toHaveBeenCalled();
});

it("keeps the parameter action compact and exposes the current serial summary on focus", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout host={adapter} labels={labels} toolLabels={toolLabels} />,
  );
  const parameters = screen.getByRole("button", {
    name: "Connection parameters",
  });
  expect(parameters).not.toHaveTextContent("9600");
  fireEvent.focus(parameters);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("9600 / 8N1");
});
it("enables the dedicated controls entry only for an open serial session", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  adapter.open = vi.fn(async () => {
    adapter.state.sessions = [session()];
    return session();
  });
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  const renderTool = vi.fn((tool: string) => <div data-tool={tool} />);
  const view = render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={toolLabels}
      renderTool={renderTool}
    />,
  );
  const controls = screen.getByRole("button", {
    name: "Control lines and receipts",
  });
  expect(controls).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(controls).toBeEnabled());
  fireEvent.click(controls);
  expect(
    screen.getByRole("dialog", { name: "Control lines and receipts" }),
  ).toBeInTheDocument();
  expect(renderTool.mock.calls.at(-1)?.[0]).toBe("controls");
  adapter.state.sessions = adapter.state.sessions.map((value) => ({
    ...value,
    state: "disconnected",
  }));
  view.rerender(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={toolLabels}
      renderTool={renderTool}
    />,
  );
  expect(controls).toBeDisabled();
});
it("offers a single epoch-scoped stop while the selected device is reconnecting", async () => {
  const adapter = host();
  const current = session();
  adapter.state.sessions = [current];
  const close = vi.fn(async () => undefined);
  const content = () => (
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />
  );
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: /Virtual serial/ });
  adapter.state.devicesStale = true;
  adapter.state.sessions = [
    {
      ...current,
      state: "disconnected",
      reconnect: { state: "waiting", attempts: "1" },
    },
  ];
  view.rerender(content());
  const stop = await screen.findByRole("button", { name: "Stop reconnecting" });
  expect(stop).toBeEnabled();
  expect(stop).toHaveAccessibleDescription("Waiting to retry");
  expect(
    screen.queryByRole("button", { name: "Open Virtual serial" }),
  ).toBeNull();

  adapter.state.sessions = [
    {
      ...current,
      state: "disconnected",
      reconnect: { state: "attempting", attempts: "2" },
    },
  ];
  view.rerender(content());
  expect(stop).toHaveAccessibleDescription("Reopening the port");
  expect(fireEvent.keyDown(stop, { key: "Enter", repeat: true })).toBe(false);
  expect(fireEvent.keyDown(stop, { key: "Enter", isComposing: true })).toBe(
    false,
  );
  expect(fireEvent.keyDown(stop, { key: "Enter" })).toBe(true);
  fireEvent.click(stop);
  await waitFor(() =>
    expect(close).toHaveBeenCalledWith(
      current.sessionId,
      current.sessionEpoch,
      expect.any(AbortSignal),
    ),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
});

it.each(["9600", "19200"])(
  "attaches an enabled reconnect policy only if the selected %s baud configuration is already saved",
  async (baudRate) => {
    const adapter = host();
    adapter.state.sessions = [];
    adapter.state.devices = adapter.state.devices.map((device) => ({
      ...device,
      systemName: "COM5",
      fingerprint: { transport: "serial", evidence: "unreliable" },
    }));
    const saved = workspacePreset(adapter, "9600");
    const savedBinding = saved.bindings[0]!;
    saved.bindings = [
      {
        ...savedBinding,
        reconnect: { ...savedBinding.reconnect, enabled: true },
      },
    ];
    const configuration = { ...savedBinding.configuration, baudRate };
    const current = {
      ...saved,
      bindings: [{ ...saved.bindings[0]!, configuration }],
    };
    render(
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={current}
        savedWorkspace={saved}
        workspaceId="default"
      />,
    );
    expect(adapter.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open COM5" }));
    await waitFor(() => expect(adapter.open).toHaveBeenCalledOnce());
    if (baudRate === "9600")
      expect(adapter.open).toHaveBeenCalledWith(
        "device",
        expect.any(AbortSignal),
        configuration,
        undefined,
        { workspaceId: "default", bindingId: savedBinding.bindingId },
      );
    else
      expect(adapter.open).toHaveBeenCalledWith(
        "device",
        expect.any(AbortSignal),
        configuration,
      );
  },
);

it.each(["name", "wait"])(
  "requires a fresh choice when a favorite changes its %s while focused",
  async (field) => {
    const { adapter, document } = deviceSelectionFixture();
    adapter.connection = await namedSessionConnection();
    adapter.state.sessions = [];
    const user = userEvent.setup();
    const favorite = document.bindings[1]!;
    const saved = { ...document, favoriteBindingIds: [favorite.bindingId] };
    const layout = workbenchLayoutLabels(workbenchI18n.t).layout;
    const content = (workspace: WorkspaceDocument) => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        toolLabels={layout}
        initialWorkspace={workspace}
        savedWorkspace={workspace}
        workspaceId="default"
      />
    );
    const view = render(content(saved));
    const picker = screen.getByRole("combobox", { name: layout.chooseDevice });
    await user.click(picker);
    const option = await screen.findByRole("option", {
      name: /COM14 secondary.*115200/,
    });
    option.focus();
    view.rerender(content(structuredClone(saved)));
    expect(option).not.toHaveAttribute("aria-disabled", "true");
    const next = structuredClone(saved);
    if (field === "name") next.views[1]!.name = "Scope";
    else next.bindings[1]!.configuration.writeWaitMs = "567";
    view.rerender(content(next));
    expect(option).toHaveFocus();
    expect(option).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("option", { name: "COM14" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    view.rerender(content(saved));
    expect(option).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("listbox")).toBeVisible();
    await user.keyboard("{Escape}");
    expect(picker).toHaveTextContent("COM5");
    await user.click(picker);
    await user.click(
      await screen.findByRole("option", { name: /COM14 secondary.*115200/ }),
    );
    expect(picker).toHaveTextContent("COM14");
    expect(adapter.open).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it.each(["removed", "rebound", "reconfigured", "opened read-only"])(
  "checks the selected favorite after it is %s while the old port is online",
  async (change) => {
    const { adapter, document, first, second } = deviceSelectionFixture();
    adapter.connection = await namedSessionConnection();
    adapter.state.sessions = [];
    const user = userEvent.setup();
    const favorite = document.bindings[1]!;
    const saved = { ...document, favoriteBindingIds: [favorite.bindingId] };
    const layout = workbenchLayoutLabels(workbenchI18n.t).layout;
    const content = (workspace: WorkspaceDocument) => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        toolLabels={layout}
        initialWorkspace={workspace}
        savedWorkspace={workspace}
        workspaceId="default"
      />
    );
    const view = render(content(saved));
    const picker = screen.getByRole("combobox", { name: layout.chooseDevice });
    await user.click(picker);
    await user.click(
      await screen.findByRole("option", { name: /COM14 secondary.*115200/ }),
    );
    const open = { name: "Open COM14" };
    expect(screen.getByRole("button", open)).toBeEnabled();
    if (change === "opened read-only") {
      const active = {
        ...session("shared"),
        deviceId: second.deviceId,
        configuration: { ...favorite.configuration, baudRate: "38400" },
        readOnly: true,
      };
      adapter.open = vi.fn().mockResolvedValue(active);
      adapter.state.sessions = [active];
      view.rerender(content(saved));
      expect(adapter.open).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", open));
      await waitFor(() =>
        expect(adapter.open).toHaveBeenCalledExactlyOnceWith(
          second.deviceId,
          expect.any(AbortSignal),
          active.configuration,
        ),
      );
      expect(adapter.send).not.toHaveBeenCalled();
      return;
    }
    const updated = {
      ...saved,
      favoriteBindingIds: change === "removed" ? [] : saved.favoriteBindingIds,
      bindings: saved.bindings.map((binding) => {
        if (binding !== favorite) return binding;
        if (change === "rebound")
          return {
            ...binding,
            deviceId: first.deviceId,
            portName: first.systemName,
          };
        if (change === "reconfigured")
          return {
            ...binding,
            configuration: { ...binding.configuration, baudRate: "57600" },
          };
        return binding;
      }),
    };
    view.rerender(content(updated));
    expect(picker).toHaveTextContent("COM14 · " + labels.bindingUnmatched);
    expect(screen.queryByRole("button", open)).toBeNull();
    expect(screen.queryByRole("button", { name: "Open COM5" })).toBeNull();
    expect(adapter.open).not.toHaveBeenCalled();
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "COM14" }));
    await user.click(screen.getByRole("button", open));
    await waitFor(() => expect(adapter.open).toHaveBeenCalledOnce());
    expect(vi.mocked(adapter.open).mock.calls[0]![0]).toBe(second.deviceId);
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it("reviews the saved binding after an identity mismatch, then offers the newly bound port", async () => {
  const { adapter, document, first, second } = deviceSelectionFixture();
  const current = session();
  adapter.state.sessions = [current];
  const tools = vi.fn(
    (_tool: WorkbenchTool, _context: WorkbenchToolContext) => null,
  );
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = (workspace: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={workspace}
      savedWorkspace={workspace}
      workspaceId="default"
      renderTool={tools}
      toolLabels={toolLabels}
    />
  );
  const view = render(content(document));
  fireEvent.click(screen.getByRole("button", { name: "Open COM5" }));
  await screen.findByRole("button", { name: "Close session" });
  adapter.state.devices = [second];
  adapter.state.sessions = [
    {
      ...current,
      state: "disconnected",
      reconnect: { state: "requires_rebind", attempts: "2" },
    },
  ];
  view.rerender(content(document));
  const review = await screen.findByRole("button", {
    name: "Review device binding",
  });
  fireEvent.click(review);
  const saved = document.bindings.find(
    (binding) => binding.deviceId === first.deviceId,
  )!;
  expect(tools).toHaveBeenLastCalledWith(
    "devices",
    expect.objectContaining({ reviewDeviceBindingId: saved.bindingId }),
  );
  const dialog = screen.getByRole("dialog", { name: "Devices" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  view.rerender(
    content({
      ...document,
      bindings: document.bindings.map((binding) =>
        binding.bindingId === saved.bindingId
          ? {
              ...binding,
              deviceId: second.deviceId,
              portName: second.systemName,
            }
          : binding,
      ),
    }),
  );
  expect(
    await screen.findByRole("button", { name: "Open COM14" }),
  ).toBeEnabled();
  expect(adapter.open).toHaveBeenCalledOnce();
});

it.each(["templateConnection", "connectionSequence"] as const)(
  "allows an explicit reopen on the same port through %s only while its confirmed identity matches",
  async (key) => {
    const { adapter, document, first } = deviceSelectionFixture();
    adapter.connectionSequenceIntent = vi.fn();
    const { layout } = workbenchLayoutLabels(workbenchI18n.t);
    const tools = vi.fn(
      (_tool: WorkbenchTool, _context: WorkbenchToolContext) => null,
    );
    async function expectToolOpen(canOpen: boolean) {
      const name =
        key === "templateConnection"
          ? layout.sessionTemplates
          : layout.connectionSequence;
      const menu = screen.getByRole("button", { name: "Workspace menu" });
      menu.focus();
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      const item = await screen.findByRole("menuitem", { name });
      item.focus();
      fireEvent.keyDown(item, { key: "Enter" });
      const dialog = await screen.findByRole("dialog", { name });
      expect(tools.mock.lastCall![1][key]?.canOpen).toBe(canOpen);
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
    }
    const content = () => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={document}
        savedWorkspace={document}
        workspaceId="default"
        renderTool={tools}
        toolLabels={layout}
      />
    );
    const view = render(content());
    const open = { name: "Open COM5" };
    fireEvent.click(screen.getByRole("button", open));
    await screen.findByRole("button", { name: "Close session" });
    adapter.state.sessions = [
      {
        ...session(),
        state: "disconnected",
        txGate: "disconnected",
        reconnect: { state: "requires_rebind", attempts: "0" },
      },
    ];
    view.rerender(content());
    const review = { name: "Review device binding" };
    expect(screen.queryByRole("button", open)).toBeNull();
    await expectToolOpen(false);
    fireEvent.click(screen.getByRole("button", review));
    const context = tools.mock.lastCall![1];
    const dialog = screen.getByRole("dialog", { name: "Devices" });
    act(() =>
      context.onDeviceRebound!({
        bindingId: context.reviewDeviceBindingId!,
        deviceId: first.deviceId,
        expectedDevice: {
          systemName: first.systemName,
          fingerprint: first.fingerprint,
        },
      }),
    );
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByRole("button", open)).toBeEnabled();
    await expectToolOpen(true);
    adapter.state.devices = [
      {
        ...first,
        fingerprint: { ...first.fingerprint, serialNumber: "OTHER" },
      },
    ];
    view.rerender(content());
    expect(screen.queryByRole("button", open)).toBeNull();
    expect(screen.getByRole("button", review)).toBeEnabled();
    await expectToolOpen(false);
    expect(adapter.open).toHaveBeenCalledOnce();
    expect(adapter.connectionSequenceIntent).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

function connectionDiagnostic(adapter: WorkbenchHost) {
  const { layout } = workbenchLayoutLabels(workbenchI18n.t);
  const { diagnostics } = workbenchToolLabels(workbenchI18n.t);
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={layout}
      renderTool={(tool, context) =>
        tool === "diagnostics" ? (
          <DiagnosticPanel
            {...context.diagnostic}
            labels={diagnostics}
            items={context.items}
            openError={context.openError}
          />
        ) : null
      }
    />
  );
  return { layout, diagnostics, content };
}

it("does not offer a failed open on a replacement behind the same port ID", async () => {
  const adapter = host();
  const port = {
    ...adapter.state.devices[0]!,
    systemName: "COM14",
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "A",
    } as const,
  };
  adapter.state.devices = [port];
  adapter.state.sessions = [];
  const connect = vi.fn<WorkbenchHost["open"]>().mockRejectedValue(
    new HostRequestError({
      code: "ACCESS_DENIED",
      message: "Access denied",
      retryable: false,
    }),
  );
  adapter.trustedConnect = connect;
  const { content } = connectionDiagnostic(adapter);
  const user = userEvent.setup();
  const view = render(content());
  const inspect = { name: en["workbench.diagnostics.openFailure"] };
  await user.click(screen.getByRole("button", { name: "Open COM14" }));
  await screen.findByRole("button", inspect);
  adapter.state.devices = [{ ...port, manufacturer: "Updated metadata" }];
  view.rerender(content());
  expect(screen.getByRole("button", inspect)).toBeEnabled();
  adapter.state.devices = [
    { ...port, fingerprint: { ...port.fingerprint, serialNumber: "B" } },
  ];
  view.rerender(content());
  expect(screen.queryByRole("button", inspect)).toBeNull();
  expect(connect).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Open COM14" }));
  await screen.findByRole("button", inspect);
  expect(connect).toHaveBeenCalledTimes(2);
});

it.each([
  ["linux", ["linuxPermissions", "linuxGroup"]],
  ["darwin", ["macosRelease", "macosAccessory"]],
  ["win32", ["windowsRelease", "windowsDeviceManager"]],
  [undefined, ["systemCheck"]],
] as const)(
  "uses the local Host platform %s for an ambiguous port instead of the webview",
  async (localHostPlatform, steps) => {
    const adapter = host();
    adapter.connection = {
      ...(await namedSessionConnection()),
      localHostPlatform,
    };
    adapter.state.devices = [
      {
        ...adapter.state.devices[0]!,
        systemName: "/dev/ttyS0",
        fingerprint: { transport: "serial", evidence: "unreliable" },
      },
    ];
    adapter.state.sessions = [];
    const connect = vi.fn<WorkbenchHost["open"]>().mockRejectedValue(
      new HostRequestError({
        code: "ACCESS_DENIED",
        message: "Access denied",
        retryable: false,
      }),
    );
    adapter.trustedConnect = connect;
    const agent = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    try {
      const user = userEvent.setup();
      const { content, diagnostics } = connectionDiagnostic(adapter);
      render(content());
      await user.click(screen.getByRole("button", { name: "Open /dev/ttyS0" }));
      await user.click(
        await screen.findByRole("button", {
          name: en["workbench.diagnostics.openFailure"],
        }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: diagnostics.diagnostics }),
      );
      expect(
        dialog.getAllByRole("listitem").map((item) => item.textContent),
      ).toEqual(steps.map((step) => diagnostics[step]));
      expect(connect).toHaveBeenCalledOnce();
      expect(adapter.open).not.toHaveBeenCalled();
    } finally {
      agent.mockRestore();
    }
  },
);

it.each([
  [
    "/dev/ttyUSB0",
    "ACCESS_DENIED",
    "accessDenied",
    ["linuxPermissions", "linuxGroup"],
  ],
  ["/dev/ttyS0", "ACCESS_DENIED", "accessDenied", ["systemCheck"]],
  ["/dev/ttyUSB0", "PERMISSION_DENIED", "permissionDenied", []],
] as const)(
  "diagnoses %s %s on a paired browser without opening the port again",
  async (systemName, code, cause, steps) => {
    const adapter = host();
    const device = {
      ...adapter.state.devices[0]!,
      systemName,
      fingerprint: { transport: "serial", evidence: "unreliable" } as const,
    };
    adapter.state.devices = [device];
    adapter.state.sessions = [];
    const connection = {
      ...(await namedSessionConnection()),
      browser: {
        closed: new AbortController().signal,
        openViewConnection: vi.fn(),
      },
    };
    const localConnect = vi.fn();
    const workspace = createHostWorkspace(connection, {
      connectDevice: localConnect,
      chooseFile: vi.fn(),
      applyDocumentIntent: vi.fn(),
    });
    adapter.connection = connection;
    adapter.trustedConnect = workspace.trustedConnect;
    const invoke = vi
      .spyOn(connection.client, "invoke")
      .mockImplementation(async (call) => {
        const error = {
          code,
          message: "Private open failure",
          retryable: false,
        };
        if (code === "PERMISSION_DENIED") throw new HostRequestError(error);
        return {
          ...operation(),
          actorId: call.actorId,
          requestId: call.requestId,
          actionId: call.actionId,
          target: call.target,
          state: "failed",
          error,
        };
      });
    const agent = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    try {
      const user = userEvent.setup();
      const { content, diagnostics } = connectionDiagnostic(adapter);
      render(content());
      await user.click(
        screen.getByRole("button", { name: `Open ${systemName}` }),
      );
      await user.click(
        await screen.findByRole("button", {
          name: en["workbench.diagnostics.openFailure"],
        }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: diagnostics.diagnostics }),
      );
      expect(dialog.getByText(diagnostics[cause])).toBeVisible();
      expect(
        dialog.queryAllByRole("listitem").map((item) => item.textContent),
      ).toEqual(steps.map((step) => diagnostics[step]));
      if (code === "PERMISSION_DENIED")
        expect(
          dialog.getByRole("button", { name: diagnostics.restoreAccess }),
        ).toBeEnabled();
      expect(invoke).toHaveBeenCalledOnce();
      expect(invoke.mock.calls[0]![0]).toMatchObject({
        actionId: "device.open",
        target: { hostId: device.hostId, kind: "device", id: device.deviceId },
      });
      expect(localConnect).not.toHaveBeenCalled();
      expect(adapter.open).not.toHaveBeenCalled();
    } finally {
      agent.mockRestore();
      workspace.dispose();
    }
  },
);

it.each([
  ["DEVICE_BUSY", "portBusy", ["windowsFindOwner"]],
  ["ACCESS_DENIED", "accessDenied", ["windowsRelease", "windowsDeviceManager"]],
  [
    "SERIAL_DRIVER_BLOCKED",
    "driverBlocked",
    ["windowsDeviceManager", "windowsDriver"],
  ],
  [
    "BACKEND_DISCONNECTED",
    "missingDevice",
    ["windowsDeviceManager", "windowsDriver"],
  ],
  [
    "DEVICE_NOT_FOUND",
    "missingDevice",
    ["windowsDeviceManager", "windowsDriver"],
  ],
] as const)(
  "explains %s and restores only the requested port on manual retry",
  async (code, cause, steps) => {
    const { adapter, first, second, secondSession } = deviceSelectionFixture();
    const { content, layout, diagnostics } = connectionDiagnostic(adapter);
    const user = userEvent.setup();
    const port = {
      ...second,
      fingerprint: { transport: "serial", evidence: "unreliable" } as const,
    };
    adapter.state.devices = [first, port];
    adapter.state.sessions = [];
    const connect = vi
      .fn<WorkbenchHost["open"]>()
      .mockRejectedValueOnce(
        new HostRequestError({
          code,
          message: "Private native error",
          retryable: false,
        }),
      )
      .mockResolvedValueOnce(secondSession);
    adapter.trustedConnect = connect;
    const view = render(content());
    const inspect = { name: en["workbench.diagnostics.openFailure"] };
    const retry = { name: diagnostics.retryOpen };
    async function selectPort() {
      await user.click(
        screen.getByRole("combobox", { name: layout.chooseDevice }),
      );
      await user.click(screen.getByRole("option", { name: port.systemName }));
    }
    async function inspectFailure() {
      await user.click(await screen.findByRole("button", inspect));
      return screen.findByRole("dialog", { name: diagnostics.diagnostics });
    }
    await selectPort();
    await user.click(screen.getByRole("button", { name: "Open COM14" }));
    let dialog = await inspectFailure();
    expect(within(dialog).getByText(port.systemName)).toBeVisible();
    expect(within(dialog).getByText(diagnostics[cause])).toBeVisible();
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(steps.map((step) => diagnostics[step]));
    expect(dialog).not.toHaveTextContent("Private native error");

    if (code === "BACKEND_DISCONNECTED") {
      const retryButton = within(dialog).getByRole("button", retry);
      retryButton.focus();
      expect(retryButton).toHaveFocus();
      adapter.state.devices = [first];
      view.rerender(content());
      const check = within(dialog).getByRole("combobox", {
        name: diagnostics.check,
      });
      expect(check).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("listbox")).toBeVisible();
      expect(connect).toHaveBeenCalledOnce();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(check).toHaveFocus());
      expect(within(dialog).queryByRole("button", retry)).toBeNull();
      expect(
        within(dialog).queryByRole("button", { name: diagnostics.open }),
      ).toBeNull();
      expect(dialog).not.toHaveTextContent(diagnostics[cause]);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      adapter.state.devices = [first, port];
      view.rerender(content());
      await selectPort();
      dialog = await inspectFailure();
    }
    expect(connect).toHaveBeenCalledOnce();
    expect(connect.mock.calls[0]![0]).toBe(port.deviceId);
    await user.click(within(dialog).getByRole("button", retry));
    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect).toHaveBeenLastCalledWith(
      port.deviceId,
      expect.any(AbortSignal),
      connect.mock.calls[0]![2],
    );

    adapter.state.sessions = [secondSession];
    view.rerender(content());
    expect(
      within(dialog).getByText(en["workbench.diagnostics.connected"]),
    ).toBeVisible();
    expect(within(dialog).queryByRole("button", retry)).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.queryByRole("button", inspect)).toBeNull();
    expect(
      screen.getByRole("button", { name: labels.closeSession }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(adapter.open).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it.each(["COM5", "COM14"])(
  "blocks the unconfirmed port in diagnostics, then opens the selected %s",
  async (port) => {
    const { adapter, document, first, second } = deviceSelectionFixture();
    const { layout } = workbenchLayoutLabels(workbenchI18n.t);
    const { diagnostics } = workbenchToolLabels(workbenchI18n.t);
    const user = userEvent.setup();
    const tools = vi.fn((tool: WorkbenchTool, context: WorkbenchToolContext) =>
      tool === "diagnostics" ? (
        <DiagnosticPanel
          {...context.diagnostic}
          labels={diagnostics}
          session={context.session}
          items={context.items}
          onReconnect={context.onReconnect}
        />
      ) : null,
    );
    const content = () => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={document}
        savedWorkspace={document}
        workspaceId="default"
        renderTool={tools}
        toolLabels={layout}
      />
    );
    async function checkOpen() {
      const menu = screen.getByRole("button", { name: "Workspace menu" });
      menu.focus();
      await user.keyboard("{ArrowDown}");
      const item = await screen.findByRole("menuitem", {
        name: diagnostics.diagnostics,
      });
      item.focus();
      await user.keyboard("{Enter}");
      await user.click(
        await screen.findByRole("combobox", { name: diagnostics.check }),
      );
      await user.click(
        screen.getByRole("option", { name: diagnostics.connectionProblem }),
      );
      return screen.getByRole("dialog", { name: diagnostics.diagnostics });
    }
    const view = render(content());
    await user.click(screen.getByRole("button", { name: "Open COM5" }));
    await screen.findByRole("button", { name: "Close session" });
    adapter.state.sessions = [
      {
        ...session(),
        state: "disconnected",
        txGate: "disconnected",
        reconnect: { state: "requires_rebind", attempts: "0" },
      },
    ];
    view.rerender(content());
    const blocked = await checkOpen();
    const open = { name: diagnostics.open };
    expect(within(blocked).getByText(diagnostics.noOpenFailure)).toBeVisible();
    expect(within(blocked).queryByRole("button", open)).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(blocked).not.toBeInTheDocument());

    if (port === first.systemName) {
      await user.click(
        screen.getByRole("button", { name: "Review device binding" }),
      );
      const context = tools.mock.lastCall![1];
      act(() =>
        context.onDeviceRebound!({
          bindingId: context.reviewDeviceBindingId!,
          deviceId: first.deviceId,
          expectedDevice: {
            systemName: first.systemName,
            fingerprint: first.fingerprint,
          },
        }),
      );
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } else {
      await user.click(
        screen.getByRole("combobox", { name: layout.chooseDevice }),
      );
      await user.click(screen.getByRole("option", { name: port }));
    }
    const allowed = await checkOpen();
    expect(adapter.open).toHaveBeenCalledOnce();
    await user.click(within(allowed).getByRole("button", open));
    expect(adapter.open).toHaveBeenCalledTimes(2);
    expect(adapter.open).toHaveBeenLastCalledWith(
      port === first.systemName ? first.deviceId : second.deviceId,
      expect.any(AbortSignal),
      expect.any(Object),
    );
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it.each(["same", "replacement"])(
  "reviews the selected port binding while reading another live session (%s)",
  async (choice) => {
    const { adapter, document, first, secondSession } =
      deviceSelectionFixture();
    const { layout } = workbenchLayoutLabels(workbenchI18n.t);
    const tools = vi.fn(
      (_tool: WorkbenchTool, _context: WorkbenchToolContext) => null,
    );
    const replacement = { ...first, deviceId: "unbound", systemName: "COM7" };
    const content = (saved = document) => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={saved}
        savedWorkspace={saved}
        workspaceId="default"
        renderTool={tools}
        toolLabels={layout}
      />
    );
    const view = render(content());
    const user = userEvent.setup();
    const open = { name: "Open COM5" };
    await user.click(screen.getByRole("button", open));
    const other = screen.getByRole("tab", { name: "COM14 secondary" });
    await user.click(other);
    await user.click(screen.getByRole("button", { name: "Open COM14" }));
    adapter.state.sessions = [
      {
        ...session(),
        state: "disconnected",
        reconnect: { state: "requires_rebind", attempts: "0" },
      },
      secondSession,
    ];
    adapter.state.devices = [...adapter.state.devices, replacement];
    view.rerender(content());
    const pick = async (name: string) => {
      await user.click(
        screen.getByRole("combobox", { name: layout.chooseDevice }),
      );
      await user.click(screen.getByRole("option", { name }));
    };
    await pick("COM7");
    expect(screen.getByRole("button", { name: "Open COM7" })).toBeEnabled();
    await pick("COM5");
    expect(other).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", open)).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Review device binding" }),
    );
    const context = tools.mock.lastCall![1];
    expect(context.reviewDeviceBindingId).toBe(document.views[0]!.bindingId);
    const confirmed = choice === "same" ? first : replacement;
    const updated = {
      ...document,
      bindings: document.bindings.map((binding) =>
        binding.bindingId === context.reviewDeviceBindingId
          ? {
              ...binding,
              deviceId: confirmed.deviceId,
              portName: confirmed.systemName,
            }
          : binding,
      ),
    };
    act(() => {
      context.onDeviceRebound!({
        bindingId: context.reviewDeviceBindingId!,
        deviceId: confirmed.deviceId,
        expectedDevice: {
          systemName: confirmed.systemName,
          fingerprint: confirmed.fingerprint,
        },
      });
    });
    view.rerender(content(updated));
    const dialog = screen.getByRole("dialog", { name: "Devices" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const reopen = { name: "Open " + confirmed.systemName };
    expect(screen.getByRole("button", reopen)).toBeEnabled();

    // 复制视图共享已确认绑定，同一端口的其他绑定仍独立复核。
    const primary = document.views[0]!;
    view.rerender(
      content({
        ...updated,
        bindings: [
          ...updated.bindings,
          { ...document.bindings[0]!, bindingId: "other-binding" },
        ],
        views: [
          ...document.views,
          { ...primary, id: "shared-view", name: "Shared view" },
          {
            ...primary,
            id: "other-view",
            name: "Other binding",
            bindingId: "other-binding",
          },
        ],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Workspace" }));
    const startup = tools.mock.lastCall![1].startupConnections!;
    for (const id of [primary.id, "shared-view"])
      expect(startup.blockedReason(confirmed.deviceId, id)).toBeUndefined();
    expect(startup.blockedReason(first.deviceId, "other-view")).toBe(
      "Device identity needs confirmation",
    );
    const panel = screen.getByRole("dialog", { name: "Workspace" });
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(panel).not.toBeInTheDocument());
    await user.click(screen.getByRole("tab", { name: "COM5 primary" }));
    expect(adapter.open).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", reopen));
    expect(adapter.open).toHaveBeenCalledTimes(3);
    expect(vi.mocked(adapter.open).mock.calls[2]![0]).toBe(confirmed.deviceId);
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it("targets the chosen serial device for controls while another session view stays selected", async () => {
  const adapter = host();
  adapter.state.devices = [
    ...adapter.state.devices,
    {
      ...adapter.state.devices[0]!,
      deviceId: "offline-device",
      systemName: "Offline serial",
    },
  ];
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={toolLabels}
      renderTool={(_tool, context) => (
        <output aria-label="Control target">{context.target?.sessionId}</output>
      )}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const user = userEvent.setup();
  const controls = screen.getByRole("button", {
    name: "Control lines and receipts",
  });
  await user.click(screen.getByRole("combobox", { name: "Choose device" }));
  await user.click(screen.getByRole("option", { name: "Offline serial" }));
  expect(controls).toBeDisabled();
  await user.click(screen.getByRole("combobox", { name: "Choose device" }));
  await user.click(screen.getByRole("option", { name: "Virtual serial" }));
  await user.click(controls);
  expect(screen.getByLabelText("Control target")).toHaveTextContent("session");
});
it("keeps the workspace entry stable while loading and localizes only its unnamed presentation", async () => {
  const adapter = host();
  const english = workbenchLayoutLabels(createTranslator(en)).layout;
  const chinese = workbenchLayoutLabels(createTranslator(zhCN)).layout;
  const content = (
    toolLabels: typeof english,
    initialWorkspace?: WorkspaceDocument,
  ) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={toolLabels}
      initialWorkspace={initialWorkspace}
      renderTool={() => null}
    />
  );
  const view = render(content(english));
  const entry = screen.getByRole("button", { name: "Workspace" });
  fireEvent.focus(entry);
  await waitFor(() => expect(entry).toHaveAccessibleDescription("Workspace"));
  view.rerender(content(english, { ...defaults.workspace, name: "" }));
  expect(screen.getByRole("button", { name: "Workspace" })).toBe(entry);
  await waitFor(() => expect(entry).toHaveAccessibleDescription("Workspace"));
  view.rerender(content(chinese, { ...defaults.workspace, name: "" }));
  expect(screen.getByRole("button", { name: "工作区" })).toBe(entry);
  await waitFor(() => expect(entry).toHaveAccessibleDescription("工作区"));
  view.rerender(content(chinese, { ...defaults.workspace, name: "Workspace" }));
  await waitFor(() =>
    expect(entry).toHaveAccessibleDescription("工作区: Workspace"),
  );
  expect(entry).toHaveTextContent("");
});
it("returns keyboard menu tools and internal tool jumps to the permanent menu trigger", async () => {
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout
      host={host()}
      labels={labels}
      toolLabels={tools}
      readMetrics={vi.fn().mockRejectedValue(new Error("UNAVAILABLE"))}
      renderTool={(tool, context) =>
        tool === "diagnostics" ? (
          <button onClick={context.onInspectMetrics}>Inspect metrics</button>
        ) : null
      }
    />,
  );
  const trigger = screen.getByRole("button", { name: "Workspace menu" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const tasks = await screen.findByRole("menuitem", { name: "Tasks" });
  tasks.focus();
  fireEvent.keyDown(tasks, { key: "Enter" });
  await screen.findByRole("dialog", { name: "Tasks" });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const diagnostics = await screen.findByRole("menuitem", {
    name: "Troubleshooting",
  });
  diagnostics.focus();
  fireEvent.keyDown(diagnostics, { key: "Enter" });
  const metrics = await screen.findByRole("button", {
    name: "Inspect metrics",
  });
  metrics.focus();
  fireEvent.click(metrics);
  await screen.findByRole("dialog", { name: "Host metrics" });
  await screen.findByRole("region", { name: "Host metrics" });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
});
it("releases an old reader without subscribing its stale session on a replacement attachment", async () => {
  const adapter = host(),
    stop = vi.fn();
  adapter.watchSession = vi.fn(() => stop);
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(adapter.watchSession).toHaveBeenCalledOnce());
  const next = {
    ...host(),
    state: { ...adapter.state, sessions: [] },
    watchSession: vi.fn(() => {
      throw new Error("SESSION_NOT_FOUND");
    }),
  };
  expect(() =>
    view.rerender(<WorkspaceLayout host={next} labels={labels} />),
  ).not.toThrow();
  expect(stop).toHaveBeenCalledOnce();
  expect(next.watchSession).not.toHaveBeenCalled();
});
it("returns focus to the adjacent view after deleting the selected tab", async () => {
  render(<WorkspaceLayout host={host()} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  const selected = screen.getByRole("tab", { selected: true });
  selected.focus();
  const count = screen.getAllByRole("tab").length;
  fireEvent.keyDown(selected, { key: "Delete", isComposing: true });
  fireEvent.keyDown(selected, { key: "Delete", shiftKey: true });
  expect(screen.getAllByRole("tab")).toHaveLength(count);
  fireEvent.keyDown(selected, { key: "Delete" });
  const adjacent = screen.getByRole("tab", { selected: true });
  expect(adjacent).toHaveFocus();
  fireEvent.keyDown(adjacent, { key: "Delete", repeat: true });
  expect(screen.getAllByRole("tab")).toHaveLength(count - 1);
  expect(adjacent).toHaveFocus();
});
it("saves the current window layout only on explicit save and keeps later runtime tabs when its receipt arrives", async () => {
  const adapter = host(),
    save = vi.fn().mockResolvedValue(undefined);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const view = render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={defaults.workspace}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close view" }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save current layout" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const snapshot = save.mock
    .calls[0]![0] as import("@serial-workbench/contracts").WorkspaceDocument;
  expect(snapshot.views).toHaveLength(1);
  expect(snapshot.views[0]?.id).toBe("session-session");
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  view.rerender(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={snapshot}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />,
  );
  expect(screen.getAllByRole("tab")).toHaveLength(2);
});
it("keeps a newer drag when the saved panel height arrives late", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const save = vi.fn().mockResolvedValue(undefined);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = (document: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="late-panel"
      initialWorkspace={document}
      savedWorkspace={document}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />
  );
  const mounted = render(content(original));
  const panel = screen.getByRole("region", { name: "Send" });
  const frame = panel.querySelector<HTMLElement>(".workbench-draft-frame")!;
  const bounds = vi.spyOn(panel, "getBoundingClientRect");
  const submit = screen.getByRole("button", { name: "Save current layout" });
  await waitFor(() => expect(submit).toBeEnabled());
  frame.style.height = "176px";
  bounds.mockReturnValue(new DOMRect(0, 0, 380, 240));
  fireEvent.click(submit);
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const first = save.mock.calls[0]![0] as WorkspaceDocument;
  expect(first.layout).toMatchObject({
    panelHeight: 240,
    panelHeightCustom: true,
  });
  frame.style.height = "164px";
  bounds.mockReturnValue(new DOMRect(0, 0, 380, 228));
  mounted.rerender(content(first));
  expect(frame.style.height).toBe("164px");
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  const second = save.mock.calls[1]![0] as WorkspaceDocument;
  expect(second.layout.panelHeight).toBe(228);
  expect(second.layout).not.toHaveProperty("panelHeightCustom");
  mounted.rerender(content(second));
  expect(frame.style.height).toBe("");
  expect(adapter.send).not.toHaveBeenCalled();
});

it("keeps formats edited while a layout save waits for its late receipt", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const save = vi
    .fn()
    .mockReturnValueOnce(waiting)
    .mockResolvedValue(undefined);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = (document: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="late-layout-formats"
      initialWorkspace={document}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />
  );
  const mounted = render(content(original));
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Send encoding" }));
  await user.click(screen.getByRole("option", { name: "GBK" }));
  fireEvent.click(screen.getByRole("button", { name: "Save current layout" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const committed = save.mock.calls[0]![0] as WorkspaceDocument;
  const submitted = structuredClone(committed);
  expect(committed.views[0]).toMatchObject({
    sendMode: "text",
    sendEncoding: "gbk",
  });
  await user.click(screen.getByRole("combobox", { name: "Send encoding" }));
  await user.click(screen.getByRole("option", { name: "ASCII" }));
  const hex = within(screen.getByRole("region", { name: "Send" })).getByRole(
    "radio",
    { name: "HEX" },
  );
  await waitFor(() => expect(hex).toBeEnabled());
  await user.click(hex);
  expect(hex).toBeChecked();
  expect(committed).toEqual(submitted);
  mounted.rerender(content(committed));
  await act(async () => finish());
  expect(
    screen.getByRole("combobox", { name: "Send encoding" }),
  ).toHaveTextContent("ASCII");
  expect(
    within(screen.getByRole("region", { name: "Send" })).getByRole("radio", {
      name: "HEX",
    }),
  ).toBeChecked();
  const saveButton = screen.getByRole("button", {
    name: "Save current layout",
  });
  await waitFor(() => expect(saveButton).toBeEnabled());
  fireEvent.click(saveButton);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  const latest = save.mock.calls[1]![0] as WorkspaceDocument;
  expect(latest.views[0]).toMatchObject({
    sendMode: "hex",
    sendEncoding: "ascii",
  });
  expect(committed).toEqual(submitted);
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});
it("applies same-workspace editor formats ahead of earlier runtime overrides when saving the layout", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const save = vi.fn().mockResolvedValue(undefined);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = (document: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="editing-formats"
      initialWorkspace={document}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />
  );
  const mounted = render(content(original));
  const receive = within(screen.getByRole("region", { name: "Receive" }));
  const send = within(screen.getByRole("region", { name: "Send" }));
  const receiveEncoding = () =>
    receive.getByRole("combobox", { name: "Receive encoding" });
  const sendEncoding = () =>
    send.getByRole("combobox", { name: "Send encoding" });
  const user = userEvent.setup();
  await user.click(receiveEncoding());
  await user.click(screen.getByRole("option", { name: "GBK" }));
  await user.click(sendEncoding());
  await user.click(screen.getByRole("option", { name: "Latin-1" }));
  await user.click(receive.getByRole("radio", { name: "HEX" }));
  const sendHex = send.getByRole("radio", { name: "HEX" });
  await waitFor(() => expect(sendHex).toBeEnabled());
  await user.click(sendHex);
  expect(receive.getByRole("radio", { name: "HEX" })).toBeChecked();
  expect(sendHex).toBeChecked();
  expect(receiveEncoding()).toHaveTextContent("GBK");
  expect(sendEncoding()).toHaveTextContent("Latin-1");
  const materialized: WorkspaceDocument = {
    ...original,
    views: original.views.map((view) => ({
      ...view,
      receiveMode: "hex",
      sendMode: "hex",
      receiveEncoding: "gbk",
      sendEncoding: "latin1",
    })),
  };
  mounted.rerender(content(materialized));
  mounted.rerender(
    content({
      ...materialized,
      views: materialized.views.map((view) => ({
        ...view,
        receiveMode: "text",
        sendMode: "text",
        receiveEncoding: "ascii",
        sendEncoding: "utf-16le",
      })),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save current layout" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const snapshot = save.mock.calls[0]![0] as WorkspaceDocument;
  expect(snapshot.views[0]).toMatchObject({
    receiveMode: "text",
    sendMode: "text",
    receiveEncoding: "ascii",
    sendEncoding: "utf-16le",
  });
  expect(receive.getByRole("radio", { name: "Text" })).toBeChecked();
  expect(send.getByRole("radio", { name: "Text" })).toBeChecked();
  expect(receiveEncoding()).toHaveTextContent("ASCII");
  expect(sendEncoding()).toHaveTextContent("UTF-16 LE");
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});
it("keeps runtime formats when same-workspace view metadata changes without a format edit", async () => {
  const adapter = host();
  const original = workspacePreset(adapter, "9600");
  const save = vi.fn().mockResolvedValue(undefined);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = (document: WorkspaceDocument) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="editing-view-name"
      initialWorkspace={document}
      toolLabels={tools}
      onSaveWindowLayout={save}
    />
  );
  const mounted = render(content(original));
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Receive encoding" }));
  await user.click(screen.getByRole("option", { name: "GBK" }));
  await user.click(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "HEX",
    }),
  );
  mounted.rerender(
    content({
      ...original,
      views: original.views.map((view) => ({ ...view, name: "Renamed view" })),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save current layout" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const snapshot = save.mock.calls[0]![0] as WorkspaceDocument;
  expect(snapshot.views[0]).toMatchObject({
    name: "Renamed view",
    receiveMode: "hex",
    receiveEncoding: "gbk",
  });
  expect(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "HEX",
    }),
  ).toBeChecked();
  expect(
    screen.getByRole("combobox", { name: "Receive encoding" }),
  ).toHaveTextContent("GBK");
});
it.each(["add", "remove", "replace"] as const)(
  "keeps a same-workspace capture import %s when saving the current layout",
  async (change) => {
    const adapter = host();
    const previous = {
      hostId: "host",
      kind: "capture",
      id: "before-import",
      revision: "1",
    };
    const imported = {
      hostId: "host",
      kind: "capture",
      id: "after-import",
      revision: "2",
    };
    const original: WorkspaceDocument = {
      ...workspacePreset(adapter, "9600"),
      captures: change === "add" ? [] : [previous],
    };
    const next: WorkspaceDocument = {
      ...original,
      captures: change === "remove" ? [] : [imported],
    };
    const save = vi.fn().mockResolvedValue(undefined);
    const tools = workbenchLayoutLabels(createTranslator(en)).layout;
    const content = (document: WorkspaceDocument) => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        workspaceKey="importing-captures"
        initialWorkspace={document}
        toolLabels={tools}
        onSaveWindowLayout={save}
      />
    );
    const mounted = render(content(original));
    mounted.rerender(content(next));
    fireEvent.click(
      screen.getByRole("button", { name: "Save current layout" }),
    );
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const snapshot = save.mock.calls[0]![0] as WorkspaceDocument;
    expect(snapshot.captures).toEqual(next.captures);
    expect(snapshot.views).toHaveLength(1);
    expect(adapter.open).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);
const receivedByte = (
  text: string,
  seq: string,
  sessionEpoch = "1",
  sessionId = "session",
): import("@serial-workbench/contracts").StreamItem => ({
  kind: "source",
  event: {
    hostId: "host",
    instanceEpoch: "1",
    sessionId,
    sessionEpoch,
    eventSeq: seq,
    configurationRevision: "1",
    time: {
      clockId: "clock",
      sourceMonoNs: seq,
      receivedWallTime: "2026-11-08T00:00:00Z",
      precision: {
        source: "host_read",
        resolutionNs: "1",
        syncMethod: "none",
      },
    },
    kind: "rx",
    payload: {
      bytesBase64: btoa(text),
      byteStart: String(Number(seq) - 1),
      byteEnd: seq,
    },
  },
});
it("releases a frozen snapshot when the same view switches to another session at the same epoch", async () => {
  const { adapter, document, secondSession } = deviceSelectionFixture();
  const stream = (text: string, source = session()) => ({
    items: [receivedByte(text, "1", source.sessionEpoch, source.sessionId)],
    trimmed: false,
    error: null,
  });
  adapter.state.streams = new Map([
    ["session", stream("A")],
    [secondSession.sessionId, stream("B", secondSession)],
  ]);
  const content = (workspace: WorkspaceDocument, workspaceRevision: string) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={workspace}
      workspaceRevision={workspaceRevision}
    />
  );
  const view = render(content(document, "1"));
  fireEvent.click(screen.getByRole("button", { name: "Open COM5" }));
  await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("A"));
  fireEvent.click(screen.getByRole("tab", { name: "COM14 secondary" }));
  fireEvent.click(screen.getByRole("button", { name: "Open COM14" }));
  await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("B"));
  fireEvent.click(screen.getByRole("tab", { name: "COM5 primary" }));
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  const frozen = screen.getByRole("log");
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "draft" },
  });
  adapter.state.streams = new Map(adapter.state.streams).set("session", {
    ...stream("A"),
    items: [receivedByte("A", "1"), receivedByte("C", "2")],
  });
  view.rerender(content({ ...document, name: "Renamed" }, "2"));
  expect(screen.getByRole("log")).toBe(frozen);
  expect(frozen).toHaveTextContent("A");
  expect(frozen).not.toHaveTextContent("C");
  expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();

  const primary = document.views[0]!;
  const secondary = document.views[1]!;
  view.rerender(
    content(
      {
        ...document,
        views: [{ ...primary, bindingId: secondary.bindingId }, secondary],
      },
      "3",
    ),
  );
  expect(
    screen.getByRole("combobox", { name: labels.devices }),
  ).toHaveTextContent("COM14");
  expect(screen.getByRole("log")).toHaveTextContent("B");
  expect(screen.getByRole("log")).not.toHaveTextContent("A");
  expect(screen.getByRole("button", { name: "Freeze" })).toBeInTheDocument();
  expect(adapter.open).toHaveBeenCalledTimes(2);
  expect(adapter.send).not.toHaveBeenCalled();
});
it("ends a frozen view when access to the current stream is revoked", async () => {
  const adapter = host();
  const content = () => <WorkspaceLayout host={adapter} labels={labels} />;
  const items = [receivedByte("A", "1")];
  adapter.state.streams = new Map([
    ["session", { items, trimmed: false, error: null }],
  ]);
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(screen.getByRole("log")).toHaveTextContent("A"));
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  const search = screen.getByRole("button", { name: labels.search });
  fireEvent.click(search);
  fireEvent.change(screen.getByRole("textbox", { name: labels.search }), {
    target: { value: "A" },
  });

  const denied = new HostRequestError({
    code: "PERMISSION_DENIED",
    message: "Revoked",
    retryable: false,
  });
  adapter.state.streams = new Map([
    ["session", { items: [], trimmed: false, error: denied }],
  ]);
  view.rerender(content());
  expect(screen.getByRole("log")).not.toHaveTextContent("A");
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  expect(screen.getByRole("button", { name: "Freeze" })).toBeDisabled();
  expect(search).toBeDisabled();
  expect(screen.queryByRole("textbox", { name: labels.search })).toBeNull();

  adapter.state.streams = new Map([
    [
      "session",
      {
        items: [...items, receivedByte("B", "2")],
        trimmed: false,
        error: null,
      },
    ],
  ]);
  view.rerender(content());
  expect(screen.getByRole("log")).toHaveTextContent("AB");
  expect(search).toBeEnabled();
  expect(search).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "Freeze" })).toBeEnabled();
  expect(adapter.open).toHaveBeenCalledTimes(1);
  expect(adapter.send).not.toHaveBeenCalled();
});
it("keeps only uncleared history in a read-only dialog after reconnect and closes it on revocation", async () => {
  const adapter = host();
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  const content = () => (
    <WorkspaceLayout host={adapter} labels={labels} toolLabels={toolLabels} />
  );
  const original = {
    items: [receivedByte("A", "1")],
    error: null,
    trimmed: false,
  };
  adapter.state.streams = new Map([["session", original]]);
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  const clear = () =>
    fireEvent.click(screen.getByRole("button", { name: "Clear receive view" }));
  clear();
  const restored = {
    items: [receivedByte("C", "1", "2")],
    trimmed: false,
    error: null,
    previousEpoch: {
      sessionEpoch: "1",
      items: [...original.items, receivedByte("B", "2")],
      trimmed: false,
    },
  };
  adapter.state = {
    ...adapter.state,
    sessions: [{ ...session(), sessionEpoch: "2" }],
    streams: new Map([["session", restored]]),
  };
  view.rerender(content());
  expect(screen.getByRole("log")).toHaveTextContent("C");
  clear();
  const history = { name: "History before disconnect" };
  fireEvent.click(screen.getByRole("button", history));
  const dialog = await screen.findByRole("dialog", {
    name: /History before disconnect.*Read only/,
  });
  expect(within(dialog).getByRole("log")).toHaveTextContent("B");
  expect(within(dialog).getByRole("log")).not.toHaveTextContent(/A|C/);
  const save = vi.spyOn(tauri, "saveTextExport").mockResolvedValue(null);
  try {
    const button = within(dialog).getByRole("button", {
      name: "Export previous RX",
    });
    await act(async () => fireEvent.click(button));
    expect(save).toHaveBeenCalledOnce();
    expect(JSON.parse(save.mock.calls[0]![1])).toEqual({
      schemaVersion: 1,
      sessionEpoch: "1",
      trimmed: true,
      items: [receivedByte("B", "2")],
    });
    expect(button).not.toHaveAttribute("aria-disabled");
  } finally {
    save.mockRestore();
  }
  expect(within(dialog).queryByRole("button", { name: "Send" })).toBeNull();
  adapter.state.streams = new Map([
    [
      "session",
      { items: [], trimmed: false, error: new Error("permission revoked") },
    ],
  ]);
  view.rerender(content());
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(screen.queryByRole("button", history)).toBeNull();
  expect(adapter.open).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
});
it("clears only the current view and shows new data after the bounded reader trims the cleared marker", async () => {
  const adapter = host();
  const toolLabels = workbenchLayoutLabels(createTranslator(en)).layout;
  adapter.state.streams = new Map([
    [
      "session",
      {
        items: [receivedByte("A", "1"), receivedByte("B", "2")],
        error: null,
        trimmed: false,
      },
    ],
  ]);
  const view = render(
    <WorkspaceLayout host={adapter} labels={labels} toolLabels={toolLabels} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  expect(screen.getByRole("log")).toHaveTextContent("AB");
  fireEvent.click(screen.getByRole("button", { name: "Clear receive view" }));
  expect(screen.getByRole("log")).not.toHaveTextContent("AB");
  adapter.state = {
    ...adapter.state,
    streams: new Map([
      [
        "session",
        { items: [receivedByte("C", "3")], error: null, trimmed: true },
      ],
    ]),
  };
  view.rerender(
    <WorkspaceLayout host={adapter} labels={labels} toolLabels={toolLabels} />,
  );
  expect(screen.getByText("C")).toBeInTheDocument();
  expect(adapter.refresh).not.toHaveBeenCalled();
  expect(adapter.open).toHaveBeenCalledOnce();
});
async function draftToolFixture() {
  const adapter = host();
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={tools}
      renderTool={(_tool, context) => (
        <output aria-label="Tool draft">
          {context.characterRemap?.sendText ??
            context.draftBytes?.join(",") ??
            "none"}
        </output>
      )}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  const draft = screen.getByRole("textbox", { name: labels.draft });
  function open(name: string) {
    const menu = screen.getByRole("button", { name: "Workspace menu" });
    menu.focus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    const item = screen.getByRole("menuitem", { name });
    fireEvent.keyDown(item, { key: "Enter" });
    return screen.getByLabelText("Tool draft");
  }
  return { adapter, draft, open };
}

it("keeps the remapping sample current while its dialog is open", async () => {
  const { draft, open } = await draftToolFixture();
  fireEvent.change(draft, { target: { value: "before" } });
  const sample = open("Character remapping");
  expect(sample).toHaveTextContent("before");
  fireEvent.change(draft, { target: { value: "after" } });
  expect(sample).toHaveTextContent("after");
  fireEvent.change(draft, { target: { value: "" } });
  expect(sample).toBeEmptyDOMElement();
});

it("withdraws old bytes before opening scheduled send and publishes only the latest draft", async () => {
  const { adapter, draft, open } = await draftToolFixture();
  vi.useFakeTimers();
  try {
    fireEvent.change(draft, { target: { value: "A" } });
    act(() => vi.advanceTimersByTime(150));
    fireEvent.change(draft, { target: { value: "B" } });
    const bytes = open("Scheduled send");
    expect(bytes).toHaveTextContent("none");
    act(() => vi.advanceTimersByTime(150));
    expect(bytes).toHaveTextContent("66");
    expect(adapter.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("watches exact send bytes and immediately disables a revoked target while catalog remains unchanged", async () => {
  const adapter = host();
  let publish:
    | ((
        values: readonly import("@/providers/host-context").HostActionAvailability[],
      ) => void)
    | undefined;
  let watched: readonly import("@/providers/host-context").HostActionCheckInput[] =
    [];
  adapter.watchActions = vi.fn<WorkbenchHost["watchActions"]>(
    (inputs, listener) => {
      watched = inputs;
      publish = listener;
      return () => {};
    },
  );
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "AT" },
  });
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  await waitFor(() =>
    expect(
      watched.find((input) => input.actionId === "session.tx")?.params,
    ).toEqual({ bytesBase64: "QVQ=", writeWaitMs: "1001" }),
  );
  act(() =>
    publish?.(
      watched.map((input) => ({
        input,
        result: {
          actionId: input.actionId,
          target: input.target,
          allowed: true,
        },
        error: null,
      })),
    ),
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  act(() =>
    publish?.(
      watched.map((input) => ({
        input,
        result: {
          actionId: input.actionId,
          target: input.target,
          allowed: false,
        },
        error: null,
      })),
    ),
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(adapter.send).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("AT");
});
it("keeps a last edit between the open reply and the session tab commit", async () => {
  const adapter = host();
  let finishOpen: (() => void) | undefined;
  adapter.open = vi.fn<WorkbenchHost["open"]>(
    () => new Promise((resolve) => (finishOpen = () => resolve(session()))),
  );
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  const draft = () => screen.getByRole("textbox", { name: "Send input" });
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await act(async () => {
    finishOpen?.();
    // Host 的应答已经处理，React 可能仍显示未连接的输入框。
    await Promise.resolve();
    fireEvent.change(draft(), { target: { value: "AT+KEEP" } });
  });
  expect(screen.getByRole("tab", { name: "Virtual serial" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(draft()).toHaveValue("AT+KEEP");
  expect(adapter.send).not.toHaveBeenCalled();
});
it("keeps an unconnected draft when explicitly opening a device", async () => {
  render(<WorkspaceLayout host={host()} labels={labels} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "STATUS?" },
  });
  fireEvent.keyDown(screen.getByRole("combobox", { name: labels.lineEnding }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "CRLF" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "STATUS?",
  );
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("9 B");
});
it("keeps the disconnected draft editable and receive tools visible without any session", () => {
  const adapter = host();
  adapter.state.sessions = [];
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "STATUS?" },
  });
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "STATUS?",
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("region", { name: "Receive" })).toBeInTheDocument();
  expect(
    screen.queryByRole("region", { name: "Tasks" }),
  ).not.toBeInTheDocument();
});
it("opens activity on demand and returns focus to its named trigger", async () => {
  render(<WorkspaceLayout host={host()} labels={labels} />);
  const trigger = screen.getByRole("button", { name: "Activity" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog", { name: "Activity" })).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await waitFor(() => expect(trigger).toHaveFocus());
});
it("closing a view only releases its reader while closing the session calls Host and retains the draft", async () => {
  const adapter = host(),
    stop = vi.fn(),
    close = vi.fn().mockResolvedValue(operation());
  adapter.watchSession = vi.fn(() => stop);
  render(
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled(),
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "UNSENT" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Close view" }));
  expect(close).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "UNSENT",
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Close session" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close session" }));
  await waitFor(() =>
    expect(close).toHaveBeenCalledWith(
      "session",
      session().sessionEpoch,
      expect.any(AbortSignal),
    ),
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "UNSENT",
  );
});

function commandContext(
  register: CommandsContextValue["register"],
): CommandsContextValue {
  return {
    commands: [],
    execute: vi.fn().mockResolvedValue(false),
    register,
    paletteOpen: false,
    shortcutHelp: false,
    setPaletteOpen: vi.fn(),
    aboutOpen: false,
    setAboutOpen: vi.fn(),
    fullscreen: false,
  };
}

function globalSendContext() {
  const shortcuts: (() => void)[] = [];
  const registerTarget = vi.fn((send: (signal: AbortSignal) => void) => {
    const lifetime = new AbortController();
    shortcuts.push(() => send(lifetime.signal));
    return () => lifetime.abort();
  });
  const commands = commandContext(() => () => {});
  commands.globalSend = {
    pending: false,
    binding: undefined,
    system: undefined,
    changeBinding: vi.fn(),
    openSystemSettings: vi.fn(),
    registerTarget,
  };
  return { commands, registerTarget, shortcuts };
}

it("keeps close subscribed during paused edits and waits for a new grant when the draft returns to A", async () => {
  const adapter = host();
  const { commands, registerTarget, shortcuts } = globalSendContext();
  const publish: ((allowed: boolean) => void)[] = [];
  const watch = adapter.watchActions;
  const observe = vi.fn<WorkbenchHost["watchActions"]>((inputs, listener) => {
    if (!inputs.some((input) => input.actionId === "session.tx"))
      return watch(inputs, listener);
    publish.push((allowed) =>
      listener(
        inputs.map((input) => ({
          input,
          result: { actionId: input.actionId, target: input.target, allowed },
          error: null,
        })),
      ),
    );
    return () => {};
  });
  adapter.watchActions = observe;
  const closeCount = () =>
    observe.mock.calls.filter(([inputs]) =>
      inputs.some((input) => input.actionId === "session.close"),
    ).length;
  render(
    <CommandsContext.Provider value={commands}>
      <WorkspaceLayout host={adapter} labels={labels} />
    </CommandsContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  const baseline = closeCount();
  expect(baseline).toBeGreaterThan(0);
  const draft = screen.getByRole("textbox", { name: labels.draft });
  const edit = (value: string) => {
    fireEvent.change(draft, { target: { value } });
    act(() => vi.advanceTimersByTime(400));
  };
  vi.useFakeTimers();
  try {
    edit("A");
    act(() => publish[0]!(true));
    expect(registerTarget).toHaveBeenCalledOnce();
    fireEvent.compositionStart(draft);
    edit("B");
    // 即使输入停顿后候选正文已获得 Host 许可，组字尚未完成时也不能成为发送目标。
    act(() => publish[1]!(true));
    expect(registerTarget).toHaveBeenCalledOnce();
    await act(async () => shortcuts[0]!());
    expect(adapter.send).not.toHaveBeenCalled();
    edit("A");
    fireEvent.compositionEnd(draft);
    expect(closeCount()).toBe(baseline);
    expect(publish).toHaveLength(3);
    act(() => publish[0]!(true));
    act(() => publish[1]!(true));
    expect(registerTarget).toHaveBeenCalledOnce();
    act(() => publish[2]!(true));
    expect(registerTarget).toHaveBeenCalledTimes(2);
    act(() => publish[2]!(false));
    expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
    await act(async () => shortcuts[1]!());
    expect(adapter.send).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("waits for a fresh grant before rearming the global send shortcut and retires it on view change", async () => {
  const adapter = host();
  const { commands, registerTarget, shortcuts } = globalSendContext();
  const content = () => (
    <CommandsContext.Provider value={commands}>
      <WorkspaceLayout host={adapter} labels={labels} />
    </CommandsContext.Provider>
  );
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.change(screen.getByRole("textbox", { name: labels.draft }), {
    target: { value: "AT" },
  });
  await waitFor(() => expect(registerTarget).toHaveBeenCalledOnce());
  adapter.state.sessions = [{ ...session(), readOnly: true, revision: "2" }];
  view.rerender(content());
  expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
  let publish!: (allowed: boolean) => void;
  adapter.watchActions = (inputs, listener) => {
    if (!inputs.some((input) => input.actionId === "session.tx"))
      return () => {};
    publish = (allowed) =>
      listener(
        inputs.map((input) => ({
          input,
          result: { actionId: input.actionId, target: input.target, allowed },
          error: null,
        })),
      );
    return () => {};
  };
  adapter.state.sessions = [{ ...session(), revision: "3" }];
  view.rerender(content());
  expect(registerTarget).toHaveBeenCalledOnce();
  act(() => publish(false));
  expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
  act(() => publish(true));
  expect(registerTarget).toHaveBeenCalledTimes(2);
  await act(async () => shortcuts[0]!());
  expect(adapter.send).not.toHaveBeenCalled();
  await act(async () => shortcuts[1]!());
  expect(adapter.send).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  await act(async () => shortcuts[1]!());
  expect(adapter.send).toHaveBeenCalledOnce();
});

it("revokes the palette focus target on device expiry and recovery changes without opening or retrying", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  const retry = vi.fn();
  const active = new Set<readonly AppCommand[]>();
  const commands = commandContext((items) => {
    active.add(items);
    return () => {
      active.delete(items);
    };
  });
  const focus: { current: HTMLElement | null } = { current: null };
  commands.paletteReturnFocus = focus;
  const content = (busy?: boolean) => (
    <CommandsContext.Provider value={commands}>
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        connectionRecovery={
          busy === undefined
            ? undefined
            : { busy, label: "Retry connection", onRetry: retry }
        }
      />
    </CommandsContext.Provider>
  );
  const find = () =>
    [...active]
      .flat()
      .find((item) => item.id === "workbench:focusConnectionAction");
  const view = render(content());
  const open = await screen.findByRole("button", {
    name: "Open Virtual serial",
  });
  await waitFor(() => expect(find()).toBeDefined());
  const old = find()!;
  await act(() => old.run());
  expect(focus.current).toBe(open);
  adapter.state = { ...adapter.state, devicesStale: true };
  view.rerender(content());
  expect(find()?.unavailableReason).toBeTruthy();
  expect(commandAvailable(find()!)).toBe(false);
  expect(commandAvailable(old)).toBe(false);
  await act(() => old.run());
  expect(focus.current).toBeNull();
  view.rerender(content(false));
  const restore = find()!;
  await act(() => restore.run());
  expect(focus.current).toBe(
    screen.getByRole("button", { name: "Retry connection" }),
  );
  view.rerender(content(true));
  expect(find()).toBeUndefined();
  await act(() => restore.run());
  expect(focus.current).toBeNull();
  expect(adapter.open).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
});
it("invalidates view commands when the tab selection or workspace revision changes", async () => {
  const adapter = host();
  const save = vi.fn().mockResolvedValue(undefined);
  const active = new Set<readonly AppCommand[]>();
  const commands = commandContext((items) => {
    active.add(items);
    return () => {
      active.delete(items);
    };
  });
  const content = (revision: string) => (
    <CommandsContext.Provider value={commands}>
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={defaults.workspace}
        workspaceRevision={revision}
        onSaveWindowLayout={save}
      />
    </CommandsContext.Provider>
  );
  const find = (id: string) =>
    [...active].flat().find((item) => item.id === "workbench:" + id)!;
  const view = render(content("1"));
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const first = await screen.findByRole("tab", { name: "Virtual serial" });
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  const duplicate = find("duplicateView");
  const closeTab = find("closeView");
  const previous = [...active]
    .flat()
    .find((item) => item.id === "previous-view")!;
  const next = [...active].flat().find((item) => item.id === "next-view")!;
  expect(commandAvailable(previous)).toBe(true);
  expect(commandAvailable(next)).toBe(true);
  const other = find("closeOtherViews");
  expect(commandAvailable(other)).toBe(true);
  fireEvent.click(first);
  for (const stale of [other, duplicate, closeTab, previous, next]) {
    expect(commandAvailable(stale)).toBe(false);
    await act(() => stale.run());
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  }
  const oldSave = find("saveCurrentLayout");
  const oldClose = find("closeAllViews");
  view.rerender(content("2"));
  expect(commandAvailable(oldSave)).toBe(false);
  expect(commandAvailable(oldClose)).toBe(false);
  await act(() => oldSave.run());
  await act(() => oldClose.run());
  expect(save).not.toHaveBeenCalled();
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  expect(commandAvailable(find("saveCurrentLayout"))).toBe(true);
});
it("keeps the close command registered across Raw updates and rejects an old session", async () => {
  const adapter = host();
  let closeAllowed = true;
  const publishChecks = new Set<() => void>();
  adapter.watchActions = (inputs, listener) => {
    const publish = () =>
      listener(
        inputs.map((input) => ({
          input,
          result: {
            actionId: input.actionId,
            target: input.target,
            allowed: input.actionId !== "session.close" || closeAllowed,
          },
          error: null,
        })),
      );
    publishChecks.add(publish);
    publish();
    return () => {
      publishChecks.delete(publish);
    };
  };
  const close = vi.fn().mockResolvedValue(undefined);
  const active = new Set<readonly AppCommand[]>();
  const unregister = vi.fn((items: readonly AppCommand[]) => {
    active.delete(items);
  });
  const register = vi.fn((items: readonly AppCommand[]) => {
    active.add(items);
    return () => unregister(items);
  });
  const commands = commandContext(register);
  const content = () => (
    <CommandsContext.Provider value={commands}>
      <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />
    </CommandsContext.Provider>
  );
  const registeredClose = () =>
    [...active].flat().find((command) => command.id === "host:session.close");

  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(registeredClose()).toBeDefined());
  const previousCommand = registeredClose()!;
  const registrations = register.mock.calls.length;
  const removals = unregister.mock.calls.length;

  adapter.state = {
    ...adapter.state,
    streams: new Map([
      ["session", { items: [txItem("tx")], error: null, trimmed: false }],
    ]),
  };
  view.rerender(content());
  expect(register).toHaveBeenCalledTimes(registrations);
  expect(unregister).toHaveBeenCalledTimes(removals);

  act(() => {
    closeAllowed = false;
    for (const publish of publishChecks) publish();
  });
  await waitFor(() => expect(registeredClose()).toBeUndefined());
  expect(commandAvailable(previousCommand)).toBe(false);
  await act(() => previousCommand.run());
  expect(close).not.toHaveBeenCalled();

  closeAllowed = true;
  adapter.state = {
    ...adapter.state,
    sessions: [{ ...session(), sessionEpoch: "2" }],
    streams: new Map(),
  };
  view.rerender(content());
  await waitFor(() => expect(registeredClose()).toBeDefined());
  await act(() => previousCommand.run());
  expect(close).not.toHaveBeenCalled();

  expect(commandAvailable(previousCommand)).toBe(false);
  expect(commandAvailable(registeredClose()!)).toBe(true);
  await act(() => registeredClose()!.run());
  expect(close).toHaveBeenCalledExactlyOnceWith(
    "session",
    "2",
    expect.any(AbortSignal),
  );
});

it("shows busy close feedback until the Host closes and keeps the unsent draft", async () => {
  const adapter = host();
  let finish = () => {};
  const close = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const content = () => (
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />
  );
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const button = await screen.findByRole("button", {
    name: labels.closeSession,
  });
  await waitFor(() => expect(button).toBeEnabled());
  const draft = screen.getByRole("textbox", { name: "Send input" });
  fireEvent.change(draft, { target: { value: "UNSENT" } });
  try {
    fireEvent.click(button);
    const pending = screen.getByRole("button", { name: labels.closing });
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending).toBeDisabled();
    expect(pending.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
    fireEvent.click(pending);
    expect(close).toHaveBeenCalledTimes(1);
    expect(draft).toHaveValue("UNSENT");

    const projectedSession = session();
    adapter.state = {
      ...adapter.state,
      sessions: [{ ...projectedSession, state: "closing" }],
    };
    view.rerender(content());
    expect(screen.getByRole("button", { name: labels.closing })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Open Virtual serial" }),
    ).not.toBeInTheDocument();

    adapter.state = {
      ...adapter.state,
      sessions: [{ ...projectedSession, state: "closed" }],
    };
    view.rerender(content());
    expect(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    ).toBeEnabled();
    expect(draft).toHaveValue("UNSENT");
  } finally {
    await act(async () => finish());
  }
});

it.each([false, true])(
  "keeps a late close error associated with the initiating port (switched: %s)",
  async (switched) => {
    const { adapter, second, document } = deviceSelectionFixture();
    let reject!: (reason: unknown) => void;
    const close = vi.fn(
      () => new Promise<void>((_resolve, fail) => (reject = fail)),
    );
    render(
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        initialWorkspace={document}
        formatError={(error) => error.code ?? "INTERNAL"}
        onCloseSession={close}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open COM5" }));
    const button = await screen.findByRole("button", { name: "Close session" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(close).toHaveBeenCalledWith(
      "session",
      session().sessionEpoch,
      expect.any(AbortSignal),
    );
    if (switched) {
      const picker = screen.getByRole("combobox", { name: labels.devices });
      const user = userEvent.setup();
      await user.click(picker);
      await user.click(screen.getByRole("option", { name: second.systemName }));
      expect(picker).toHaveTextContent(second.systemName);
    }
    await act(async () => reject({ code: "PERMISSION_DENIED" }));
    if (switched)
      expect(screen.queryByText("PERMISSION_DENIED")).not.toBeInTheDocument();
    else
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "PERMISSION_DENIED",
      );
  },
);

it("keeps the close action available while a send is still being accepted", async () => {
  const adapter = host();
  let finish = (_result: ReturnType<typeof operation>) => {};
  adapter.send = vi.fn(
    () =>
      new Promise<ReturnType<typeof operation>>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const close = await screen.findByRole("button", { name: "Close session" });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "still pending" },
  });
  const send = screen.getByRole("button", { name: "Send" });
  await waitFor(() => expect(send).toBeEnabled());
  try {
    fireEvent.click(send);
    await waitFor(() => expect(adapter.send).toHaveBeenCalledOnce());
    const pending = screen.getByRole("button", { name: labels.sending });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pending);
    expect(adapter.send).toHaveBeenCalledOnce();
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(pending.querySelector(".animate-spin")).not.toBeNull();
    expect(close).toBeEnabled();
  } finally {
    await act(async () => finish(operation()));
  }
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
});

it("keeps the actual connection button stable while close authorization is being checked", async () => {
  const adapter = host();
  let publishUnknown = () => {};
  adapter.watchActions = vi.fn<WorkbenchHost["watchActions"]>(
    (inputs, listener) => {
      listener(
        inputs.map((input) => ({
          input,
          result: {
            actionId: input.actionId,
            target: input.target,
            allowed: true,
          },
          error: null,
        })),
      );
      publishUnknown = () =>
        listener(inputs.map((input) => ({ input, result: null, error: null })));
      return () => {};
    },
  );
  render(
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  const connected = await screen.findByRole("button", {
    name: "Close session",
  });
  await waitFor(() => expect(connected).toBeEnabled());
  act(() => publishUnknown());
  expect(screen.getByRole("button", { name: "Close session" })).toBe(connected);
  expect(connected).toBeEnabled();
  expect(connected).toHaveAttribute("aria-pressed", "true");
  expect(
    screen.queryByRole("button", { name: "Open Virtual serial" }),
  ).not.toBeInTheDocument();
  expect(adapter.open).toHaveBeenCalledOnce();
});

it.each([
  ["Restore connection access", "Restoring connection access…", "modify"],
  ["恢复连接访问", "正在恢复连接访问…", "raw"],
] as const)(
  "restores an existing connected view explicitly after confirmed %s denial",
  async (restoreAccess, restoringAccess, source) => {
    const user = userEvent.setup();
    const adapter = host();
    let lastAllowed: boolean | null = true;
    let publish: (allowed: boolean | null) => void = () => {};
    let publishForeign = () => {};
    const watch = adapter.watchActions;
    adapter.watchActions = vi.fn<WorkbenchHost["watchActions"]>(
      (inputs, listener) => {
        if (!inputs.some((input) => input.actionId === "session.close"))
          return watch(inputs, listener);
        publish = (allowed) => {
          lastAllowed = allowed;
          listener(
            inputs.map((input) => ({
              input,
              result:
                allowed === null
                  ? null
                  : { actionId: input.actionId, target: input.target, allowed },
              error: null,
            })),
          );
        };
        publishForeign = () =>
          listener(
            inputs.map((input) => {
              const foreign = {
                ...input,
                target: { ...input.target, sessionEpoch: "999" },
              };
              return {
                input: foreign,
                result: {
                  actionId: foreign.actionId,
                  target: foreign.target,
                  allowed: false,
                },
                error: null,
              };
            }),
          );
        // 关闭目标变化后，夹具保留已确认的权限。
        publish(lastAllowed);
        return () => {};
      },
    );
    const messages = source === "raw" ? zhCN : en;
    const localized = {
      ...labels,
      restoreAccess: messages["workbench.restoreAccess"],
      restoringAccess: messages["workbench.restoringAccess"],
    };
    expect(localized.restoreAccess).toBe(restoreAccess);
    expect(localized.restoringAccess).toBe(restoringAccess);
    const close = vi.fn();
    const content = () => (
      <WorkspaceLayout
        host={adapter}
        labels={localized}
        onCloseSession={close}
      />
    );
    const view = render(content());
    await user.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    const tab = await screen.findByRole("tab", { name: /Virtual serial/ });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Close session" }),
      ).toBeEnabled(),
    );
    const draft = screen.getByRole("textbox", { name: "Send input" });
    fireEvent.change(draft, { target: { value: "DO NOT TRANSMIT" } });
    const restore = vi.fn().mockResolvedValue(session());
    adapter.trustedConnect = restore;
    act(() => publish(null));
    const menuTrigger = screen.getByRole("button", { name: "Expand" });
    await user.click(menuTrigger);
    expect(
      screen.queryByRole("menuitem", { name: restoreAccess }),
    ).not.toBeInTheDocument();
    act(() => publishForeign());
    expect(
      screen.queryByRole("menuitem", { name: restoreAccess }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
    );
    if (source === "raw") {
      adapter.state = {
        ...adapter.state,
        streams: new Map([
          [
            "session",
            {
              items: [],
              trimmed: false,
              error: new HostRequestError({
                code: "PERMISSION_DENIED",
                message: "read denied",
                retryable: false,
              }),
            },
          ],
        ]),
      };
      view.rerender(content());
    } else act(() => publish(false));
    expect(restore).not.toHaveBeenCalled();
    const connected = screen.getByRole("button", { name: "Close session" });
    expect(connected).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Expand" }));
    const restoreCommand = await screen.findByRole("menuitem", {
      name: restoreAccess,
    });
    await waitFor(() =>
      expect(restoreCommand).not.toHaveAttribute("data-disabled"),
    );
    await user.click(restoreCommand);
    await waitFor(() =>
      expect(restore).toHaveBeenCalledExactlyOnceWith(
        "device",
        expect.any(AbortSignal),
        session().configuration,
      ),
    );
    expect(screen.getByRole("tab", { name: /Virtual serial/ })).toBe(tab);
    expect(screen.getByRole("textbox", { name: "Send input" })).toBe(draft);
    expect(draft).toHaveValue("DO NOT TRANSMIT");
    expect(adapter.send).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  },
);

it.each(["port", "fingerprint", "closing"] as const)(
  "prevents access restoration after the connection target changes (%s)",
  async (change) => {
    const user = userEvent.setup();
    const adapter = host();
    const port = {
      ...adapter.state.devices[0]!,
      fingerprint: {
        transport: "serial",
        evidence: "serialNumber",
        serialNumber: "A",
      } as const,
    };
    adapter.state.devices = [port];
    let finishClose = () => {};
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishClose = resolve;
        }),
    );
    const content = () => (
      <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />
    );
    const view = render(content());
    await user.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await screen.findByRole("tab", { name: /Virtual serial/ });
    const restore = vi.fn().mockResolvedValue(session());
    adapter.trustedConnect = restore;
    adapter.state = {
      ...adapter.state,
      streams: new Map([
        [
          "session",
          {
            items: [],
            trimmed: false,
            error: new HostRequestError({
              code: "PERMISSION_DENIED",
              message: "read denied",
              retryable: false,
            }),
          },
        ],
      ]),
    };
    view.rerender(content());
    const trigger = screen.getByRole("button", { name: "Expand" });
    const action = { name: labels.restoreAccess };
    await user.click(trigger);
    const item = await screen.findByRole("menuitem", action);
    expect(item).not.toHaveAttribute("data-disabled");
    item.focus();
    expect(item).toHaveFocus();
    try {
      if (change === "closing") {
        await user.keyboard("{Escape}");
        await waitFor(() => expect(trigger).toHaveFocus());
        await user.click(
          screen.getByRole("button", { name: labels.closeSession }),
        );
        expect(close).toHaveBeenCalledOnce();
        expect(
          screen.getByRole("button", { name: labels.closing }),
        ).toBeDisabled();
        await user.click(trigger);
        await screen.findByRole("menu");
      } else {
        adapter.state = {
          ...adapter.state,
          devices: [
            change === "port"
              ? { ...port, systemName: "Other port" }
              : {
                  ...port,
                  fingerprint: { ...port.fingerprint, serialNumber: "B" },
                },
          ],
        };
        view.rerender(content());
      }
      const remaining = screen.queryByRole("menuitem", action);
      if (remaining) {
        remaining.focus();
        await user.keyboard("{Enter}");
        expect(remaining).toHaveAttribute("aria-disabled", "true");
      }
      expect(restore).not.toHaveBeenCalled();
      expect(adapter.open).toHaveBeenCalledOnce();
      expect(adapter.send).not.toHaveBeenCalled();
    } finally {
      await act(async () => finishClose());
    }
  },
);

it.each(["readonly", "closed", "SOURCE_ENDED"] as const)(
  "does not offer access restoration for %s",
  async (reason) => {
    const adapter = host();
    const props = { host: adapter, labels, onCloseSession: vi.fn() };
    const view = render(<WorkspaceLayout {...props} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await screen.findByRole("tab", { name: /Virtual serial/ });
    adapter.trustedConnect = vi.fn().mockResolvedValue(session());
    adapter.watchActions = vi.fn<WorkbenchHost["watchActions"]>(
      (inputs, listener) => {
        listener(
          inputs.map((input) => ({
            input,
            result: {
              actionId: input.actionId,
              target: input.target,
              allowed: false,
            },
            error: null,
          })),
        );
        return () => {};
      },
    );
    adapter.state = {
      ...adapter.state,
      sessions: adapter.state.sessions.map((value) =>
        value.sessionId !== "session"
          ? value
          : {
              ...value,
              ...(reason === "readonly"
                ? { readOnly: true }
                : reason === "closed"
                  ? { state: "closed" as const }
                  : {}),
            },
      ),
      streams:
        reason === "SOURCE_ENDED"
          ? new Map([
              [
                "session",
                {
                  items: [],
                  trimmed: false,
                  error: new HostRequestError({
                    code: "SOURCE_ENDED",
                    message: "source ended",
                    retryable: false,
                  }),
                },
              ],
            ])
          : adapter.state.streams,
    };
    view.rerender(<WorkspaceLayout {...props} />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Expand" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      screen.queryByRole("menuitem", { name: labels.restoreAccess }),
    ).not.toBeInTheDocument();
    expect(adapter.trustedConnect).not.toHaveBeenCalled();
  },
);

it("does not recreate action observations when metadata republishes the same session target", async () => {
  const adapter = host();
  const close = vi.fn();
  const view = render(
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("button", { name: "Close session" });
  const count = vi.mocked(adapter.watchActions).mock.calls.length;
  adapter.state = {
    ...adapter.state,
    devices: adapter.state.devices.map((device) => ({ ...device })),
    sessions: adapter.state.sessions.map((value) => ({ ...value })),
  };
  view.rerender(
    <WorkspaceLayout host={adapter} labels={labels} onCloseSession={close} />,
  );
  expect(adapter.watchActions).toHaveBeenCalledTimes(count);
});
it("reports a failed replay import without guessing a device connection diagnosis", async () => {
  render(
    <WorkspaceLayout
      host={host()}
      labels={labels}
      formatError={() => "Recording file is corrupt"}
      onOpenReplay={vi.fn().mockRejectedValue(
        new HostRequestError({
          code: "CAPTURE_CORRUPT",
          message:
            "cargo run --secret=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
          retryable: false,
        }),
      )}
    />,
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Expand" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Open replay" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Recording file is corrupt",
  );
  expect(
    screen.queryByText(/EXPLICIT_FIXTURE_SECRET|cargo run|C:\/private/),
  ).not.toBeInTheDocument();
});
it("drops the old replay picker without unlocking or aborting a newer submission", async () => {
  const adapter = host();
  const first = deferredOperation();
  const second = deferredOperation();
  const calls: { signal?: AbortSignal; submit?: () => void }[] = [];
  const opener = (signal?: AbortSignal, submit?: () => void) => {
    calls.push({ signal, submit });
    return calls.length === 1 ? first.promise : second.promise;
  };
  const layout = (workspaceSelection: number) => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceSelection={workspaceSelection}
      onOpenReplay={opener}
    />
  );
  const view = render(layout(1));
  const pick = () => {
    fireEvent.pointerDown(screen.getByRole("button", { name: "Expand" }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Open replay" }));
  };
  pick();
  await waitFor(() => expect(calls).toHaveLength(1));
  view.rerender(layout(2));
  expect(calls[0]?.signal?.aborted).toBe(true);
  pick();
  await waitFor(() => expect(calls).toHaveLength(2));
  await act(async () => {
    calls[0]?.submit?.();
    first.resolve(operation("late"));
    await first.promise;
  });
  const stop = screen.getByRole("button", {
    name: en["workbench.stopWaiting"],
  });
  expect(stop).toBeEnabled();
  act(() => calls[1]?.submit?.());
  expect(stop).not.toBeInTheDocument();
  view.rerender(layout(3));
  expect(calls[1]?.signal?.aborted).toBe(false);
  await act(async () => {
    second.resolve(operation("submitted"));
    await second.promise;
  });
});

async function queueReplay() {
  const adapter = host();
  const replay = { read: vi.fn(), readRecord: vi.fn(), control: vi.fn() };
  const queued = {
    ...operation("replay"),
    actionId: "replay.open",
    state: "queued" as const,
    revealTarget: { pageId: "workbench" },
  };
  const openReplay = vi.fn().mockResolvedValue(queued);
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  const layout = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={tools}
      renderTool={(tool) =>
        tool === "workspace" ? <input aria-label="Workspace draft" /> : null
      }
      replay={replay}
      onOpenReplay={openReplay}
    />
  );
  const view = render(layout());
  const menu = screen.getByRole("button", { name: "Workspace menu" });
  fireEvent.pointerDown(menu, { button: 0, ctrlKey: false });
  fireEvent.click(screen.getByRole("menuitem", { name: "Open replay" }));
  await waitFor(() => expect(openReplay).toHaveBeenCalledOnce());
  adapter.state = {
    ...adapter.state,
    operations: [queued],
    operationSummaries: [queued],
  };
  view.rerender(layout());
  const settled = {
    ...queued,
    state: "succeeded" as const,
    revision: "2",
    result: {
      kind: "opened" as const,
      value: {
        sessionId: "session",
        sessionEpoch: "1",
        revision: "1",
        reused: false,
      },
    },
  };
  const finish = () => {
    adapter.state = {
      ...adapter.state,
      operations: [settled],
      operationSummaries: [settled],
    };
    view.rerender(layout());
  };
  return { adapter, finish };
}
it("opens the replay selected here when its real session arrives after admission", async () => {
  const { adapter, finish } = await queueReplay();
  finish();
  expect(
    await screen.findByRole("button", { name: "Read replay" }),
  ).toBeInTheDocument();
  expect(adapter.watchSession).not.toHaveBeenCalled();
});
it("keeps the newer workspace editor and its focus when a queued replay opens", async () => {
  const user = userEvent.setup();
  const { finish } = await queueReplay();
  const trigger = screen.getByRole("button", { name: "Workspace" });
  await user.click(trigger);
  const editor = await screen.findByRole("textbox", {
    name: "Workspace draft",
  });
  await user.type(editor, "Unsaved");
  finish();
  expect(editor).toHaveFocus();
  expect(editor).toHaveValue("Unsaved");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole("button", { name: "Read replay" })).toBeNull();
});
function host(): WorkbenchHost {
  return {
    state: {
      status: "ready",
      error: null,
      devices: [
        {
          deviceId: "device",
          hostId: "host",
          systemName: "Virtual serial",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          capabilities: session().capabilities,
        },
      ],
      sessions: [session(), { ...session("other"), deviceId: "other-device" }],
      operations: [],
      operationSummaries: [],
      operationSummariesReady: true,
      streams: new Map(),
      catalog: actionCatalog,
      devicesStale: false,
    },
    checkAction: vi.fn(
      async (
        input: import("@/providers/host-context").HostActionCheckInput,
      ) => ({ actionId: input.actionId, target: input.target, allowed: true }),
    ),
    watchActions: vi.fn((inputs, listener) => {
      listener(
        inputs.map(
          (input: import("@/providers/host-context").HostActionCheckInput) => ({
            input,
            result: {
              actionId: input.actionId,
              target: input.target,
              allowed: true,
            },
            error: null,
          }),
        ),
      );
      return () => {};
    }),
    open: vi.fn().mockResolvedValue(session()),
    send: vi.fn().mockResolvedValue(operation()),
    waitForOperation: vi.fn(async (value) => value),
    takeover: vi.fn().mockResolvedValue(operation()),
    refresh: vi.fn().mockResolvedValue(undefined),
    watchSession: vi.fn(() => () => {}),
  };
}
it("explicitly authorizes the existing session once and adds a second tab without reader churn", async () => {
  const adapter = host();
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await screen.findByRole("tab", { name: /Virtual serial/ });
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  fireEvent.click(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "HEX",
    }),
  );
  expect(adapter.open).toHaveBeenCalledTimes(1);
  expect(adapter.watchSession).toHaveBeenCalledTimes(1);
});
it("opening a device then adding a second view makes exactly one Host open", async () => {
  const adapter = host();
  adapter.state.sessions = [];
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await waitFor(() => expect(adapter.open).toHaveBeenCalledTimes(1));
  adapter.state = { ...adapter.state, sessions: [session()] };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  await screen.findByRole("tab", { name: /Virtual serial/ });
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(screen.getAllByRole("tab")).toHaveLength(2);
  expect(adapter.open).toHaveBeenCalledTimes(1);
});
it("keeps capture progress live when receive rendering is frozen and disables read-only controls", async () => {
  const adapter = host();
  adapter.state.operationSummaries = [
    {
      ...operation("capture"),
      actionId: "capture.start",
      state: "running",
      progress: { completed: "4", unit: "bytes" },
    },
  ];
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  await locateActivity("Locate capture");
  fireEvent.click(screen.getByRole("button", { name: "Freeze" }));
  adapter.state = {
    ...adapter.state,
    sessions: adapter.state.sessions.map((value) => ({
      ...value,
      readOnly: true,
    })),
    operationSummaries: [
      {
        ...adapter.state.operationSummaries[0]!,
        revision: "2",
        progress: { completed: "8", unit: "bytes" },
      },
    ],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Capture" }));
  expect(
    within(screen.getByRole("region", { name: "Capture" })).getByText("8 B"),
  ).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
});
it("activity navigation preserves drafts and an old operation update cannot steal a newer selection", async () => {
  const adapter = host();
  const first = operation("a");
  adapter.state.operationSummaries = [first];
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  await locateActivity(/Locate a/);
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "unsent command" },
  });
  const newer = operation("b", "other");
  adapter.state = { ...adapter.state, operationSummaries: [first, newer] };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  await locateActivity(/Locate b/);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("");
  adapter.state = {
    ...adapter.state,
    operationSummaries: [{ ...first, revision: "2", state: "failed" }, newer],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
    labels.sessionLabel,
  );
  await locateActivity(/Locate a/);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "unsent command",
  );
});
it("pairs every StrictMode reader watch with cleanup without a second device sidebar", async () => {
  const adapter = host();
  const stop = vi.fn();
  adapter.watchSession = vi.fn(() => stop);
  const view = render(
    <StrictMode>
      <WorkspaceLayout host={adapter} labels={labels} />
    </StrictMode>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await waitFor(() => expect(adapter.watchSession).toHaveBeenCalled());
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(
    vi.mocked(adapter.watchSession).mock.calls.length,
  );
});
it("releases the previous attachment reader before watching a replacement Host", async () => {
  const adapter = host();
  const stopOld = vi.fn();
  const stopNew = vi.fn();
  adapter.watchSession = vi.fn(() => stopOld);
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await screen.findByRole("tab", { name: /Virtual serial/ });
  const replacement = { ...adapter, watchSession: vi.fn(() => stopNew) };
  view.rerender(<WorkspaceLayout host={replacement} labels={labels} />);
  expect(stopOld).toHaveBeenCalledTimes(1);
  expect(replacement.watchSession).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(stopNew).toHaveBeenCalledTimes(1);
});
it("does not move selection when an earlier open completes after explicit activity navigation", async () => {
  const adapter = host();
  adapter.state.sessions = [{ ...session("other"), deviceId: "other-device" }];
  adapter.state.operationSummaries = [operation("other-operation", "other")];
  let finish!: (value: ReturnType<typeof session>) => void;
  adapter.open = vi.fn(
    () =>
      new Promise<ReturnType<typeof session>>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await locateActivity("Locate other-operation");
  adapter.state = {
    ...adapter.state,
    sessions: [...adapter.state.sessions, session()],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  await act(async () => finish(session()));
  expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
    labels.sessionLabel,
  );
});
it("restores named colored views as configuration without opening or subscribing", () => {
  const adapter = host();
  adapter.state.operationSummaries = [operation("historical-operation")];
  const workspace: WorkspaceDocument = {
    name: "Bench",
    layout: { sidebarWidth: 280, panelHeight: 240 },
    captures: [],
    favoriteBindingIds: [],
    bindings: [
      {
        bindingId: "binding",
        hostId: "host",
        deviceId: "device",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        configuration: session().configuration,
        reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
      },
    ],
    views: [
      {
        id: "view-1",
        name: "Motor controller",
        color: "#2266aa",
        icon: "terminal",
        pinned: false,
        receiveMode: "hex",
        sendMode: "hex",
        bindingId: "binding",
      },
    ],
  };
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={workspace}
    />,
  );
  expect(
    screen.getByRole("tab", { name: "Motor controller" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.watchSession).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  expect(
    screen.getByRole("tab", { name: "Motor controller", selected: true }),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("region", { name: "Receive" })).getByRole("radio", {
      name: "HEX",
    }),
  ).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(screen.getAllByRole("tab", { selected: true })).toHaveLength(1);
});
it("restores client drafts without sending and keeps duplicate views independent", async () => {
  const adapter = host();
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialDrafts={{ "session-session": "STATUS?" }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "STATUS?",
  );
  expect(adapter.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "New view" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("");
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "VERSION?" },
  });
  fireEvent.click(screen.getAllByRole("tab")[0]!);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "STATUS?",
  );
});
function deferredOperation() {
  let resolve!: (value: Operation) => void;
  const promise = new Promise<Operation>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function openSendView(adapter: WorkbenchHost) {
  const content = () => (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialDrafts={{ "session-session": "Hello" }}
    />
  );
  const view = render(content());
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  await screen.findByRole("tab", { name: "Virtual serial" });
  return {
    send: () => screen.getByRole("button", { name: labels.send }),
    draft: () => screen.getByRole("textbox", { name: labels.draft }),
    receipt: () =>
      within(screen.getByRole("region", { name: labels.send })).getByRole(
        "button",
        { name: labels.receipt },
      ),
    duplicate: () =>
      fireEvent.click(screen.getByRole("button", { name: "New view" })),
    select: (index: number) =>
      fireEvent.click(screen.getAllByRole("tab")[index]!),
    refresh: () => view.rerender(content()),
  };
}

it("keeps admission, terminal wait and the actual receipt with the sending view", async () => {
  const adapter = host();
  const ui = await openSendView(adapter);
  const admission = deferredOperation();
  const terminal = deferredOperation();
  const send = vi.mocked(adapter.send);
  send.mockReturnValueOnce(admission.promise);
  send.mockResolvedValueOnce(operation("other-view"));
  vi.mocked(adapter.waitForOperation).mockReturnValueOnce(terminal.promise);
  fireEvent.click(ui.send());
  const [target, , signal] = send.mock.calls[0]!;
  const queued: Operation = {
    ...operation("first-view"),
    actionId: "session.tx",
    target,
    state: "queued",
  };
  ui.duplicate();
  expect(signal?.aborted).toBe(false);
  fireEvent.change(ui.draft(), { target: { value: "second" } });
  await act(async () => {
    fireEvent.click(ui.send());
  });
  expect(send.mock.calls[1]?.[1]).toEqual(new TextEncoder().encode("second"));
  ui.select(0);
  expect(ui.draft()).toHaveValue("Hello");
  expect(screen.getByRole("button", { name: labels.sending })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  fireEvent.keyDown(ui.draft(), { key: "Enter", ctrlKey: true });
  expect(send).toHaveBeenCalledTimes(2);

  ui.select(1);
  await act(async () => admission.resolve(queued));
  expect(adapter.waitForOperation).toHaveBeenCalledWith(
    queued,
    signal,
    "terminal",
  );
  expect(ui.send()).toBeEnabled();
  ui.select(0);
  expect(screen.getByRole("button", { name: labels.sending })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  ui.select(1);
  const record = txItem("tx", "0", "partial");
  if (record.kind !== "source" || record.event.kind !== "tx")
    throw new Error("Expected a TX receipt");
  const settled: Operation = {
    ...queued,
    state: "succeeded",
    revision: "2",
    result: {
      kind: "tx",
      value: { ...record.event.payload, operationId: queued.operationId },
    },
  };
  await act(async () => terminal.resolve(settled));
  const receiptButton = ui.receipt;
  fireEvent.click(receiptButton());
  const receipt = () => screen.findByRole("status", { name: labels.receipt });
  expect(await receipt()).toHaveTextContent("other-view");
  fireEvent.click(receiptButton());
  ui.select(0);
  expect(ui.send()).toBeEnabled();
  fireEvent.click(receiptButton());
  expect(await receipt()).toHaveTextContent(queued.operationId);
  expect(await receipt()).toHaveTextContent(labels.partial);
  expect(send).toHaveBeenCalledTimes(2);
});

it("retires an inactive view's pending request when the session epoch changes", async () => {
  const adapter = host();
  const ui = await openSendView(adapter);
  const admission = deferredOperation();
  const send = vi.mocked(adapter.send);
  send.mockReturnValueOnce(admission.promise);
  fireEvent.click(ui.send());
  const signal = send.mock.calls[0]![2];
  ui.duplicate();
  expect(signal?.aborted).toBe(false);
  adapter.state = {
    ...adapter.state,
    sessions: [{ ...session(), sessionEpoch: "2" }],
  };
  ui.refresh();
  expect(signal?.aborted).toBe(true);
  ui.select(0);
  await act(async () => admission.resolve(operation("old-epoch")));
  expect(ui.send()).toBeEnabled();
  expect(ui.receipt()).toBeDisabled();
  expect(send).toHaveBeenCalledTimes(1);
});

function mcpQuery(
  id: string,
  client: string,
  sessionId: string,
): ActivitySummary {
  return {
    activityId: id,
    actorId: client,
    mcpClientId: client,
    requestId: id,
    actionId: "session.get",
    target: { hostId: "host", id: sessionId, kind: "session" },
    revealTarget: { pageId: "workbench", sessionId },
    observations: "1",
    observedAt: "2026-11-20T00:00:00Z",
  };
}
it.each(["reconnect", "remount"])(
  "isolates late takeover results after %s",
  async (change) => {
    const adapter = host();
    adapter.connection = await namedSessionConnection();
    adapter.state.activities = [mcpQuery("one", "Bench assistant", "session")];
    const first = deferredOperation(),
      second = deferredOperation();
    vi.mocked(adapter.takeover!)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const layout = () => <WorkspaceLayout host={adapter} labels={labels} />;
    const view = render(layout());
    async function openActivity() {
      fireEvent.click(
        screen.getByRole("button", { name: "Open Virtual serial" }),
      );
      await screen.findByRole("tab", { name: "Virtual serial" });
      fireEvent.click(screen.getByRole("button", { name: "Activity" }));
      fireEvent.keyDown(
        await screen.findByRole("combobox", { name: labels.mcpClient }),
        { key: "ArrowDown" },
      );
      fireEvent.click(
        await screen.findByRole("option", { name: "Bench assistant" }),
      );
    }
    await openActivity();
    const control = () =>
      screen.getByRole("button", { name: "Take control of Virtual serial" });
    fireEvent.click(control());
    expect(control()).toBeDisabled();
    if (change === "remount") {
      const signal = vi.mocked(adapter.takeover!).mock.calls[0]?.[2];
      view.unmount();
      expect(signal?.aborted).toBe(true);
      render(layout());
      await openActivity();
    } else {
      adapter.connection = await namedSessionConnection({ generation: "2" });
      view.rerender(layout());
    }
    expect(control()).toBeEnabled();
    fireEvent.click(control());
    expect(adapter.takeover).toHaveBeenCalledTimes(2);
    const done = (id: string, affectedOperationIds: string[]): Operation => ({
      ...operation(id),
      actionId: "session.takeover",
      state: "succeeded",
      result: { kind: "takeover", value: { affectedOperationIds } },
    });
    await act(async () => first.resolve(done("old", ["old"])));
    expect(screen.getByText(labels.takeoverPending)).toBeInTheDocument();
    expect(screen.queryByText(labels.takeoverDone)).not.toBeInTheDocument();
    expect(control()).toBeDisabled();
    await act(async () => second.resolve(done("new", [])));
    expect(
      screen.getByText(
        labels.takeoverDetail("Bench assistant", "Virtual serial", 0),
      ),
    ).toBeInTheDocument();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);
it.each([false, true])(
  "keeps late takeover failures with the requesting MCP selection (switched: %s)",
  async (switched) => {
    const adapter = host();
    adapter.state.activities = [
      mcpQuery("first", "Bench assistant", "session"),
      mcpQuery("second", "Other assistant", "session"),
    ];
    let reject!: (reason: unknown) => void;
    vi.mocked(adapter.takeover!).mockReturnValueOnce(
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
    );
    const formatError = vi.fn(
      (error: { code?: string }) => error.code ?? "INTERNAL",
    );
    render(
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        formatError={formatError}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open Virtual serial" }),
    );
    await screen.findByRole("tab", { name: "Virtual serial" });
    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    const selectMcp = async (name: string) => {
      fireEvent.keyDown(
        await screen.findByRole("combobox", { name: labels.mcpClient }),
        { key: "ArrowDown" },
      );
      fireEvent.click(await screen.findByRole("option", { name }));
    };
    await selectMcp("Bench assistant");
    fireEvent.click(
      screen.getByRole("button", { name: "Take control of Virtual serial" }),
    );
    expect(adapter.takeover).toHaveBeenCalledOnce();
    if (switched) await selectMcp("Other assistant");
    await act(async () => reject({ code: "TAKEOVER_DECLINED" }));
    if (switched)
      expect(formatError).not.toHaveBeenCalledWith({
        code: "TAKEOVER_DECLINED",
      });
    else
      expect(await screen.findByText("TAKEOVER_DECLINED")).toBeInTheDocument();
  },
);
it("follows and takes over only the selected MCP client while preserving a draft", async () => {
  const adapter = host();
  const first = mcpQuery("first", "Bench assistant", "session");
  const other = mcpQuery("other", "Other assistant", "other");
  const newer = mcpQuery("newer", "Bench assistant", "other");
  adapter.state = { ...adapter.state, activities: [first, other] };
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  fireEvent.keyDown(
    await screen.findByRole("combobox", { name: labels.mcpClient }),
    {
      key: "ArrowDown",
    },
  );
  fireEvent.click(
    await screen.findByRole("option", { name: "Bench assistant" }),
  );
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.closeView,
    }),
  );
  expect(
    await screen.findByRole("tab", { name: "Virtual serial", selected: true }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "Keep my draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  fireEvent.click(screen.getByRole("button", { name: labels.pauseFollow }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.closeView,
    }),
  );
  adapter.state = { ...adapter.state, activities: [first, other, newer] };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(
    await screen.findByRole("textbox", { name: "Send input" }),
  ).toHaveValue("Keep my draft");
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  fireEvent.click(screen.getByRole("button", { name: labels.follow }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.closeView,
    }),
  );
  expect(
    await screen.findByRole("tab", {
      name: labels.sessionLabel,
      selected: true,
    }),
  ).toBeInTheDocument();
  adapter.state = {
    ...adapter.state,
    activities: [{ ...first, observations: "2" }, other, newer],
  };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(
    screen.getByRole("tab", { name: labels.sessionLabel, selected: true }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Virtual serial" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "Keep my draft",
  );
  expect(adapter.send).not.toHaveBeenCalled();
  let finishTakeover!: (value: ReturnType<typeof operation>) => void;
  vi.mocked(adapter.takeover!).mockReturnValueOnce(
    new Promise((resolve) => {
      finishTakeover = resolve;
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  const take = screen.getByRole("button", {
    name: "Take control of Virtual serial",
  });
  fireEvent.click(take);
  expect(adapter.takeover).toHaveBeenCalledWith(
    {
      hostId: "host",
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    "Bench assistant",
    expect.any(AbortSignal),
  );
  expect(take).toBeDisabled();
  expect(screen.getByText(labels.takeoverPending)).toBeInTheDocument();
  expect(screen.queryByText(labels.takeoverDone)).not.toBeInTheDocument();
  finishTakeover({
    ...operation("takeover-result"),
    actionId: "session.takeover",
    state: "succeeded",
    result: {
      kind: "takeover",
      value: { affectedOperationIds: ["tx-one", "tx-two"] },
    },
  });
  expect(await screen.findByText(labels.takeoverDone)).toBeInTheDocument();
  const detail = labels.takeoverDetail("Bench assistant", "Virtual serial", 2);
  expect(screen.getByText(detail)).toBeInTheDocument();
  expect(screen.queryByText("tx-one")).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("combobox", { name: labels.mcpClient }), {
    key: "ArrowDown",
  });
  fireEvent.click(
    await screen.findByRole("option", { name: "Other assistant" }),
  );
  expect(screen.queryByText(detail)).not.toBeInTheDocument();
  expect(screen.queryByText(labels.takeoverDone)).not.toBeInTheDocument();
  expect(adapter.takeover).toHaveBeenCalledTimes(1);
});
it("does not open devices while the Host is unavailable", () => {
  const adapter = host();
  adapter.state = {
    ...adapter.state,
    status: "error",
    catalog: [],
    sessions: [],
  };
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(
    screen.getByRole("button", { name: /Open Virtual serial/ }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /Open Virtual serial/ }));
  expect(adapter.open).not.toHaveBeenCalled();
});
it("allows an explicit trusted connection from metadata-only mode without enabling ordinary sends", async () => {
  const adapter = host();
  adapter.state = { ...adapter.state, catalog: [], sessions: [] };
  adapter.trustedConnect = vi.fn().mockResolvedValue(session());
  const view = render(<WorkspaceLayout host={adapter} labels={labels} />);
  const button = screen.getByRole("button", { name: "Open Virtual serial" });
  expect(button).toBeEnabled();
  expect(adapter.trustedConnect).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() =>
    expect(adapter.trustedConnect).toHaveBeenCalledWith(
      "device",
      expect.any(AbortSignal),
      defaults.serialConfiguration,
    ),
  );
  expect(adapter.open).not.toHaveBeenCalled();
  adapter.state = { ...adapter.state, sessions: [session()] };
  view.rerender(<WorkspaceLayout host={adapter} labels={labels} />);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
});
function draftOperation(id: string, epoch = "1", hostId = "host"): Operation {
  return {
    ...operation(id),
    actionId: "swb.reference.fields.decode",
    target: {
      hostId,
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: epoch,
    },
    revealTarget: { pageId: "workbench" },
  };
}
function draftPage(adapter: WorkbenchHost) {
  return (
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={workbenchLayoutLabels(createTranslator(en)).layout}
      renderTool={(tool, context) => (
        <p>
          {tool} {context.revealedOperationId ?? "no draft"}
        </p>
      )}
    />
  );
}

it("waits for the same MCP protocol draft to succeed before following it once", async () => {
  const adapter = host();
  const draft = draftOperation("follow");
  adapter.state.activities = [
    {
      ...mcpQuery("draft", "Bench assistant", "session"),
      actionId: draft.actionId,
      operationId: draft.operationId,
      target: draft.target,
      revealTarget: draft.revealTarget,
    },
  ];
  adapter.state.operationSummaries = [{ ...draft, state: "running" }];
  const view = render(draftPage(adapter));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  fireEvent.keyDown(
    await screen.findByRole("combobox", { name: labels.mcpClient }),
    { key: "ArrowDown" },
  );
  fireEvent.click(
    await screen.findByRole("option", { name: "Bench assistant" }),
  );
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.closeView,
    }),
  );
  expect(screen.queryByText("framing follow")).not.toBeInTheDocument();
  adapter.state = {
    ...adapter.state,
    operationSummaries: [{ ...draft, revision: "2" }],
  };
  view.rerender(draftPage(adapter));
  expect(await screen.findByText("framing follow")).toBeInTheDocument();
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.closeView,
    }),
  );
  await waitFor(() =>
    expect(screen.queryByText("framing follow")).not.toBeInTheDocument(),
  );
  adapter.state = {
    ...adapter.state,
    activities: [...adapter.state.activities!],
  };
  view.rerender(draftPage(adapter));
  expect(screen.queryByText("framing follow")).not.toBeInTheDocument();
});

it("locates device files only in the original session and clears the receipt after reconnect", async () => {
  const adapter = host();
  adapter.state.catalog = [
    ...actionCatalog,
    ...["list", "read"].map((kind) => ({
      ...actionCatalog[0]!,
      actionId: "swb.reference.device-files.micropython." + kind,
    })),
  ];
  const file = (id: string, epoch = "1", hostId = "host") => ({
    ...draftOperation(id, epoch, hostId),
    actionId: "swb.reference.device-files.micropython.read",
    revealTarget: {
      pageId: "workbench",
      panelId: "deviceFiles",
      sessionId: "session",
    },
  });
  adapter.state.operationSummaries = [
    file("current"),
    file("old", "0"),
    file("foreign", "1", "other"),
    {
      ...file("missing-action"),
      actionId: "swb.reference.device-files.micropython.create",
    },
    { ...file("wrong-host"), executionHostId: "other" },
  ];
  const view = render(draftPage(adapter));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  for (const id of ["old", "foreign", "wrong-host", "missing-action"])
    expect(
      await screen.findByRole("button", { name: "Locate " + id }),
    ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Locate current" }));
  expect(await screen.findByText("transfer current")).toBeInTheDocument();
  adapter.state = {
    ...adapter.state,
    sessions: [{ ...session(), sessionEpoch: "2" }],
  };
  view.rerender(draftPage(adapter));
  expect(screen.queryByText("transfer current")).not.toBeInTheDocument();
});

it("locates a protocol draft only in its original session and clears it after reconnect", async () => {
  const adapter = host();
  const current = draftOperation("current");
  adapter.state.operationSummaries = [
    { ...current, state: "running" },
    draftOperation("old", "0"),
    draftOperation("foreign", "1", "other"),
  ];
  const view = render(draftPage(adapter));
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  expect(
    await screen.findByRole("button", { name: "Locate old" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Locate foreign" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Locate current" })).toBeDisabled();
  adapter.state = {
    ...adapter.state,
    operationSummaries: [current],
    sessions: [{ ...session(), readOnly: true }],
  };
  view.rerender(draftPage(adapter));
  expect(screen.getByRole("button", { name: "Locate current" })).toBeDisabled();
  adapter.state = { ...adapter.state, sessions: [session()] };
  view.rerender(draftPage(adapter));
  fireEvent.click(screen.getByRole("button", { name: "Locate current" }));
  expect(await screen.findByText("framing current")).toBeInTheDocument();
  adapter.state = {
    ...adapter.state,
    sessions: [{ ...session(), sessionEpoch: "2" }],
  };
  view.rerender(draftPage(adapter));
  expect(screen.queryByText("framing current")).not.toBeInTheDocument();
});

it("locates a safe MCP summary while operation details remain unavailable", async () => {
  const adapter = host();
  const source = operation("safe-summary");
  adapter.state.operationSummaries = [
    {
      operationId: source.operationId,
      executionHostId: source.executionHostId,
      actorId: "mcp",
      actionId: source.actionId,
      target: source.target,
      executionMode: source.executionMode,
      state: "running",
      revision: "1",
      acceptedAt: source.acceptedAt,
      revealTarget: source.revealTarget,
      progress: { completed: "10", unit: "bytes" },
    },
  ];
  render(<WorkspaceLayout host={adapter} labels={labels} />);
  await locateActivity("Locate safe-summary");
  expect(
    screen.getByRole("textbox", { name: "Send input" }),
  ).toBeInTheDocument();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Expand" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: "Tasks" }));
  expect(
    within(await screen.findByRole("region", { name: "Tasks" })).getByText(
      "No operations",
    ),
  ).toBeInTheDocument();
});
it("uses the replay reader for a real replay.open result without opening a serial reader", async () => {
  const adapter = host();
  const opened = {
    ...operation("replay"),
    actionId: "replay.open",
    result: {
      kind: "opened" as const,
      value: {
        sessionId: "session",
        sessionEpoch: "1",
        revision: "1",
        reused: false,
      },
    },
  };
  adapter.state.operations = [opened];
  adapter.state.operationSummaries = [opened];
  const replay = {
    read: vi.fn().mockResolvedValue({
      records: [],
      readerGeneration: "1",
      nextRecord: "0",
      atEnd: true,
    }),
    readRecord: vi.fn(),
    control: vi.fn(),
  };
  const view = render(
    <WorkspaceLayout host={adapter} labels={labels} replay={replay} />,
  );
  await locateActivity("Locate replay");
  expect(adapter.watchSession).not.toHaveBeenCalled();
  expect(replay.read).not.toHaveBeenCalled();

  const refreshed = {
    ...adapter,
    state: {
      ...adapter.state,
      operations: [],
      replaySessionEpochs: new Map([["session", "1"]]),
    },
  };
  view.rerender(
    <WorkspaceLayout host={refreshed} labels={labels} replay={replay} />,
  );
  expect(adapter.watchSession).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "Read replay" }));
  await screen.findByText("End reached");
});

async function locateActivity(name: string | RegExp) {
  fireEvent.click(screen.getByRole("button", { name: "Activity" }));
  fireEvent.click(await screen.findByRole("button", { name }));
}

it("restores isolated readonly capture tabs without connecting or overwriting the local draft", async () => {
  const adapter = host();
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "saved",
    revision: "1",
  };
  const document = { ...defaults.workspace, views: [], captures: [reference] };
  const view = render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="pending"
      initialDrafts={{ unconnected: "keep draft" }}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Send input" });
  input.focus();
  view.rerender(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      workspaceKey="loaded"
      initialDrafts={{ unconnected: "keep draft" }}
      initialWorkspace={document}
    />,
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "keep draft",
  );
  expect(input).toHaveFocus();
  const capture = screen.getByRole("tab", { name: /Recording 1/ });
  fireEvent.click(capture);
  expect(
    screen.getByRole("textbox", { name: "Send input" }),
  ).not.toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "New view" })).toBeDisabled();
  expect(adapter.open).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
});

it("associates only this window's capture operation and saves refs separately from device views", async () => {
  const adapter = host();
  const ref = { hostId: "host", kind: "capture", id: "saved", revision: "2" };
  const capture = {
    ...operation("mine"),
    actionId: "capture.start",
    state: "running" as const,
  };
  const start = vi.fn().mockResolvedValue(capture);
  const save = vi.fn().mockResolvedValue(undefined);
  const props = {
    host: adapter,
    labels,
    initialWorkspace: { ...defaults.workspace, views: [], captures: [] },
    workspaceKey: "one",
    onStartCapture: start,
    onSaveWindowLayout: save,
  };
  const view = render(<WorkspaceLayout {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await screen.findByRole("tab", { name: /Virtual serial/ });
  fireEvent.click(screen.getByRole("button", { name: "Capture" }));
  fireEvent.click(screen.getByRole("button", { name: "Start capture" }));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  adapter.state = {
    ...adapter.state,
    operations: [
      { ...capture, result: { kind: "reference", value: { resultRef: ref } } },
    ],
  };
  view.rerender(<WorkspaceLayout {...props} />);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await screen.findByRole("tab", { name: /Recording 1/ });
  const saveButton = screen.getAllByRole("button", { name: "Save drafts" })[0]!;
  fireEvent.click(saveButton);
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const value = save.mock.calls[0]![0] as WorkspaceDocument;
  expect(value.captures).toEqual([ref]);
  expect(value.views).toHaveLength(1);
  expect(value.views[0]?.id).not.toContain("capture/");
  view.unmount();
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={value}
      workspaceKey="one"
    />,
  );
  expect(screen.getByRole("tab", { name: /Recording 1/ })).toBeInTheDocument();
});

it("keeps an initial unbound draft editable when a restored document has only captures", () => {
  const document = {
    ...defaults.workspace,
    views: [],
    captures: [{ hostId: "host", kind: "capture", id: "unconnected" }],
  };
  render(
    <WorkspaceLayout
      host={host()}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ unconnected: "local text" }}
    />,
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "local text",
  );
  expect(
    screen.getByRole("textbox", { name: "Send input" }),
  ).not.toHaveAttribute("readonly");
});

it("keeps capture and Host view ids in separate draft namespaces", () => {
  const document = {
    ...defaults.workspace,
    views: [
      {
        id: "same",
        name: "Device view",
        color: "#2266aa",
        icon: "terminal",
        pinned: false,
        receiveMode: "text" as const,
        sendMode: "text" as const,
        bindingId: "binding",
      },
    ],
    captures: [{ hostId: "host", kind: "capture", id: "same" }],
  };
  render(
    <WorkspaceLayout
      host={host()}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ same: "device draft" }}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("");
  expect(
    screen.getByRole("textbox", { name: "Send input" }),
  ).not.toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("tab", { name: /Device view/ }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "device draft",
  );
});

it("invalidates the restored capture tail when only the workspace document revision advances", async () => {
  const adapter = host();
  const reference = {
    hostId: "host",
    kind: "capture",
    id: "revision-tail",
    revision: "1",
  };
  const pending: {
    signal?: AbortSignal;
    resolve: (
      value: import("@serial-workbench/contracts").CaptureTailResult,
    ) => void;
  }[] = [];
  const read = vi.fn(
    (_reference: unknown, signal?: AbortSignal) =>
      new Promise<import("@serial-workbench/contracts").CaptureTailResult>(
        (resolve) => pending.push({ signal, resolve }),
      ),
  );
  const props = {
    host: adapter,
    labels,
    initialWorkspace: {
      ...defaults.workspace,
      views: [],
      captures: [reference],
    },
    workspaceKey: "same-target",
    workspaceSelection: 0,
    readCaptureTail: read,
  };
  const view = render(<WorkspaceLayout {...props} workspaceRevision="1" />);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  view.rerender(<WorkspaceLayout {...props} workspaceRevision="2" />);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(pending[0]?.signal?.aborted).toBe(true);
  const tail = {
    captureRef: reference,
    state: "complete" as const,
    verifiedPrefix: "0",
    containerComplete: true,
    sourceContinuous: true,
    records: [],
  };
  await act(async () => {
    pending[0]!.resolve({
      ...tail,
      firstRecord: "10",
      sourceFingerprint: "a".repeat(64),
    });
    pending[1]!.resolve({
      ...tail,
      firstRecord: "20",
      sourceFingerprint: "b".repeat(64),
    });
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: labels.captureTail + " · " + labels.expand,
    }),
  );
  const details = await screen.findByRole("dialog", {
    name: labels.captureTail,
  });
  expect(
    within(details).getByText(labels.captureFirstRecord + ": 20"),
  ).toBeVisible();
  expect(
    within(details).queryByText(labels.captureFirstRecord + ": 10"),
  ).not.toBeInTheDocument();
});

it("shares the existing unconnected draft owner across capture tabs without changing a same-named device draft", async () => {
  const adapter = host();
  const save = vi.fn().mockResolvedValue(undefined);
  const document = {
    ...defaults.workspace,
    views: [
      {
        id: "unconnected",
        name: "Device view",
        bindingId: "binding",
        color: "#2266aa",
        icon: "terminal",
        pinned: false,
        receiveMode: "text" as const,
        sendMode: "text" as const,
      },
    ],
    captures: [
      { hostId: "host", kind: "capture", id: "x".repeat(128), revision: "1" },
      { hostId: "host", kind: "capture", id: "another", revision: "1" },
    ],
  };
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      initialWorkspace={document}
      initialDrafts={{ unconnected: "UNBOUND", "view/unconnected": "DEVICE" }}
      onSaveDrafts={save}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).toHaveValue("UNBOUND");
  expect(input).not.toHaveAttribute("readonly");
  expect(screen.getByText("Unconnected draft")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "41" } });
  const sender = screen.getByRole("region", { name: "Send" });
  fireEvent.click(within(sender).getByRole("radio", { name: "HEX" }));
  fireEvent.keyDown(
    within(sender).getByRole("combobox", { name: "Line ending" }),
    { key: "Enter" },
  );
  fireEvent.keyDown(screen.getByRole("option", { name: "CRLF" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("tab", { name: /Recording 2/ }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "34 31",
  );
  expect(within(sender).getByRole("radio", { name: "HEX" })).toBeChecked();
  expect(
    within(sender).getByRole("combobox", { name: "Line ending" }),
  ).toHaveTextContent("CRLF");
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("4 B");
  expect(
    screen.queryByRole("button", { name: /^Byte preview:/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Send file" })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Send input" }), {
    key: "Enter",
    ctrlKey: true,
  });
  fireEvent.click(
    screen
      .getAllByRole("button", { name: "Save drafts" })
      .find((button) => !button.hasAttribute("disabled"))!,
  );
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      { unconnected: "34 31", "view/unconnected": "DEVICE" },
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  );
  fireEvent.click(screen.getByRole("tab", { name: "Device view" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "DEVICE",
  );
  expect(
    within(screen.getByRole("region", { name: "Send" })).getByRole("radio", {
      name: "Text",
    }),
  ).toBeChecked();
  fireEvent.click(screen.getByRole("tab", { name: "Send input" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "34 31",
  );
  expect(
    within(screen.getByRole("region", { name: "Send" })).getByRole("radio", {
      name: "HEX",
    }),
  ).toBeChecked();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(adapter.open).not.toHaveBeenCalled();
});

it("keeps capture draft saving directly reachable while disclosing its layout blocker nearby", async () => {
  const adapter = host(),
    save = vi.fn().mockResolvedValue(undefined),
    layoutSave = vi.fn();
  const blocker =
    "Connect before saving this layout; the unconnected draft can be saved separately.";
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={tools}
      initialWorkspace={{
        ...defaults.workspace,
        views: [],
        captures: [
          {
            hostId: "host",
            kind: "capture",
            id: "compact-draft",
            revision: "1",
          },
        ],
      }}
      initialDrafts={{ unconnected: "UNBOUND" }}
      onSaveDrafts={save}
      onSaveWindowLayout={layoutSave}
      unboundDraftMessage={blocker}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  expect(screen.queryByText(blocker)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "EDIT KEPT" },
  });
  const saveButton = screen.getByRole("button", { name: "Save drafts" });
  expect(saveButton).toBeEnabled();
  expect(saveButton).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save current layout" }),
  ).toBeDisabled();
  const trigger = within(
    screen.getByRole("region", { name: "Send" }),
  ).getByRole("button", { name: /Unconnected draft · Save current layout/ });
  expect(trigger).toHaveAccessibleName(/Save current layout/);
  expect(trigger).toHaveAccessibleName(/Unconnected draft/);
  expect(trigger).toHaveAccessibleName(/Expand/);
  fireEvent.click(trigger);
  const details = await screen.findByRole("dialog", {
    name: labels.unconnectedDraft,
  });
  expect(within(details).getByText(blocker)).toBeVisible();
  fireEvent.keyDown(details, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(trigger).toHaveFocus();
  fireEvent.click(saveButton);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      { unconnected: "EDIT KEPT" },
      expect.any(AbortSignal),
      expect.any(Function),
    ),
  );
  expect(layoutSave).not.toHaveBeenCalled();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(adapter.open).not.toHaveBeenCalled();
});

it("keeps the capture draft disclosure named while using a compact icon", () => {
  render(
    <WorkspaceLayout
      host={host()}
      labels={labels}
      initialWorkspace={{
        ...defaults.workspace,
        views: [],
        captures: [
          { hostId: "host", kind: "capture", id: "fallback", revision: "1" },
        ],
      }}
      initialDrafts={{ unconnected: "UNBOUND" }}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  const trigger = within(
    screen.getByRole("region", { name: "Send" }),
  ).getByRole("button", { name: /Unconnected draft/ });
  expect(trigger).toHaveTextContent("");
  expect(trigger).toHaveAccessibleName(/Save drafts/);
});

it("keeps capture Host failures visible while retaining device-status facts in the draft disclosure", async () => {
  const adapter = host(),
    tools = workbenchLayoutLabels(createTranslator(en)).layout;
  adapter.state = {
    ...adapter.state,
    status: "error",
    error: new Error("private host failure"),
    devices: [],
    devicesStale: true,
  };
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={tools}
      initialWorkspace={{
        ...defaults.workspace,
        views: [],
        captures: [
          {
            hostId: "host",
            kind: "capture",
            id: "failure-layout",
            revision: "1",
          },
        ],
      }}
      initialDrafts={{ unconnected: "UNBOUND" }}
      onSaveDrafts={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    labels.unavailable,
  );
  expect(screen.getByRole("alert")).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Unconnected draft · Save current layout · Expand",
    }),
  );
  const details = await screen.findByRole("dialog", {
    name: labels.unconnectedDraft,
  });
  expect(within(details).queryByText(labels.noDevices)).not.toBeInTheDocument();
  expect(within(details).getByText(tools.deviceListStale)).toBeVisible();
  fireEvent.keyDown(details, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save drafts" })).toBeVisible();
  expect(adapter.send).not.toHaveBeenCalled();
  expect(adapter.open).not.toHaveBeenCalled();
});

it("compacts only the disabled capture close control after a real connection and keeps the device action unchanged", async () => {
  const adapter = host(),
    connected = session(),
    close = vi.fn().mockResolvedValue(operation("close"));
  adapter.state = { ...adapter.state, sessions: [] };
  adapter.open = vi.fn(async () => {
    adapter.state = { ...adapter.state, sessions: [connected] };
    return connected;
  });
  const tools = workbenchLayoutLabels(createTranslator(en)).layout;
  render(
    <WorkspaceLayout
      host={adapter}
      labels={labels}
      toolLabels={tools}
      initialWorkspace={{
        ...defaults.workspace,
        views: [],
        captures: [
          {
            hostId: "host",
            kind: "capture",
            id: "connection-chrome",
            revision: "1",
          },
        ],
      }}
      initialDrafts={{ unconnected: "UNBOUND" }}
      onCloseSession={close}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Virtual serial" }));
  await waitFor(() => expect(adapter.open).toHaveBeenCalledOnce());
  const deviceTab = await screen.findByRole("tab", { name: "Virtual serial" });
  expect(deviceTab).toHaveAttribute("aria-selected", "true");
  const deviceClose = screen.getByRole("button", { name: "Close session" });
  expect(deviceClose).not.toHaveTextContent("Close session");
  expect(deviceClose).toBeEnabled();
  fireEvent.click(screen.getByRole("tab", { name: /Recording 1/ }));
  const captureClose = screen.getByRole("button", { name: "Close session" });
  expect(captureClose).toBeDisabled();
  expect(captureClose).toHaveAccessibleName("Close session");
  expect(captureClose).not.toHaveTextContent("Close session");
  expect(
    screen.getByRole("button", {
      name: "Connection parameters",
    }),
  ).toBeDisabled();
  expect(screen.queryByText("115200 / 8N1")).not.toBeInTheDocument();
  fireEvent.click(captureClose);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(deviceTab);
  const returnedClose = screen.getByRole("button", { name: "Close session" });
  expect(returnedClose).toBeEnabled();
  expect(returnedClose).not.toHaveTextContent("Close session");
  fireEvent.click(returnedClose);
  await waitFor(() =>
    expect(close).toHaveBeenCalledWith(
      connected.sessionId,
      connected.sessionEpoch,
      expect.any(AbortSignal),
    ),
  );
  expect(close).toHaveBeenCalledOnce();
  expect(adapter.send).not.toHaveBeenCalled();
});

it.each([
  ["requires_rebind", "same", "Device identity needs confirmation"],
  ["requires_rebind", "saved", "Device identity needs confirmation"],
  ["requires_rebind", "candidate", "Device identity needs confirmation"],
  ["waiting", "same", "Waiting to retry"],
  ["attempting", "saved", "Reopening the port"],
] as const)(
  "blocks only the affected startup connection while reconnect is %s on the %s device",
  async (state, owner, reason) => {
    const { adapter, document, first, second } = deviceSelectionFixture();
    const candidate =
      owner === "same" ? first : { ...first, deviceId: "new-id" };
    adapter.state.devices = [candidate, second];
    adapter.state.sessions = [
      {
        ...session(),
        deviceId: owner === "candidate" ? candidate.deviceId : first.deviceId,
        state: "disconnected",
        txGate: "disconnected",
        reconnect: { state, attempts: "1" },
      },
    ];
    const invoke = vi.fn();
    const renderTool = vi.fn(
      (_: WorkbenchTool, { startupConnections }: WorkbenchToolContext) =>
        startupConnections && (
          <WorkspaceStartup
            host={{ ...adapter, invoke }}
            base={{
              scope: {
                scopeId: "workspace.default",
                target: {
                  hostId: first.hostId,
                  kind: "workspace",
                  id: "default",
                },
              },
              document: { revision: "1", value: document },
            }}
            connections={startupConnections}
          />
        ),
    );
    const content = () => (
      <WorkspaceLayout
        host={adapter}
        labels={labels}
        toolLabels={workbenchLayoutLabels(workbenchI18n.t).layout}
        initialWorkspace={document}
        savedWorkspace={document}
        workspaceId="default"
        renderTool={renderTool}
      />
    );
    const view = render(content());
    // 当前选中正常设备，另一行仍需按它自己的重连状态判断。
    fireEvent.click(screen.getByRole("tab", { name: "COM14 secondary" }));
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    const name = "Connections & scripts";
    fireEvent.click(await screen.findByRole("button", { name }));
    const startup = within(await screen.findByRole("dialog", { name }));
    // 直接请求也要核对原绑定，不能通过同名端口的新 ID 重复打开。
    await act(async () => {
      renderTool.mock.lastCall![1].startupConnections!.connect(
        "primary-view",
        candidate.deviceId,
        document.bindings[0]!.configuration,
      );
    });
    expect(adapter.open).not.toHaveBeenCalled();
    const blocked = startup.getByRole("button", {
      name: "Connect COM5 primary",
    });
    expect(blocked).toBeDisabled();
    expect(blocked).toHaveAccessibleDescription("COM5 · " + reason);
    if (state !== "requires_rebind") {
      adapter.state.sessions = [
        {
          ...adapter.state.sessions[0]!,
          reconnect: { state: "stopped", attempts: "1" },
        },
      ];
      view.rerender(content());
      expect(blocked).toBeEnabled();
      expect(blocked).toHaveAccessibleDescription("COM5");
    }
    const connect = startup.getByRole("button", {
      name: "Connect COM14 secondary",
    });
    expect(connect).toBeEnabled();
    expect(adapter.open).not.toHaveBeenCalled();
    fireEvent.click(connect);
    await waitFor(() =>
      expect(adapter.open).toHaveBeenCalledExactlyOnceWith(
        second.deviceId,
        expect.any(AbortSignal),
        document.bindings[1]!.configuration,
      ),
    );
    expect(invoke).not.toHaveBeenCalled();
    expect(adapter.send).not.toHaveBeenCalled();
  },
);

it("releases the same-workspace connection control when an older startup wait is invalidated", async () => {
  const { adapter, document, first } = deviceSelectionFixture();
  adapter.state.sessions = [];
  let resolveOld!: (value: ReturnType<typeof session>) => void;
  const pending = new Promise<ReturnType<typeof session>>((resolve) => {
    resolveOld = resolve;
  });
  const connect = vi.fn<NonNullable<WorkbenchHost["trustedConnect"]>>(
    () => pending,
  );
  adapter.trustedConnect = connect;
  const props: import("./workspace-layout").WorkspaceLayoutProps = {
    host: adapter,
    labels,
    toolLabels: workbenchLayoutLabels(createTranslator(en)).layout,
    initialWorkspace: document,
    savedWorkspace: document,
    workspaceKey: "startup-revision",
    workspaceSelection: 0,
    renderTool: (tool, context) => {
      if (tool !== "workspace") return null;
      const startup = context.startupConnections;
      return (
        <button
          disabled={!startup || startup.busy}
          onClick={() =>
            startup?.connect(
              "primary-view",
              first.deviceId,
              document.bindings[0]!.configuration,
            )
          }
        >
          Connect saved port
        </button>
      );
    },
  };
  const view = render(<WorkspaceLayout {...props} workspaceRevision="1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Workspace" }));
  const start = screen.getByRole("button", { name: "Connect saved port" });
  fireEvent.click(start);
  await waitFor(() => expect(connect).toHaveBeenCalledOnce());
  expect(start).toBeDisabled();
  const oldSignal = connect.mock.calls[0]?.[1];
  view.rerender(<WorkspaceLayout {...props} workspaceRevision="2" />);
  expect(oldSignal?.aborted).toBe(true);
  expect(start).toBeEnabled();
  await act(async () => resolveOld(session("retired-startup-result")));
  expect(start).toBeEnabled();
  expect(connect).toHaveBeenCalledOnce();
});
