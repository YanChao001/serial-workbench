import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "sonner";
import type { WorkspaceDocumentResult } from "@serial-workbench/contracts";
import {
  UnsavedWorkContext,
  type UnsavedWork,
} from "@/providers/unsaved-work-context";
import { DeviceLibrary, type DeviceLibraryProps } from "./device-library";
import {
  device,
  deviceLabels,
  deviceRebound,
  favoriteSaved,
  workspace,
} from "./device-library.test-fixtures";
import { session } from "./test-fixtures";

afterEach(cleanup);
beforeEach(() => {
  render(<Toaster />);
});
function renderFavorites(content: ReactNode) {
  const view = render(content);
  fireEvent.keyDown(screen.getByRole("tab", { name: "Favorites" }), {
    key: "Enter",
  });
  return {
    ...view,
    rerender(content: ReactNode) {
      view.rerender(content);
      fireEvent.keyDown(screen.getByRole("tab", { name: "Favorites" }), {
        key: "Enter",
      });
    },
  };
}

function pendingResult() {
  let resolve!: (result: WorkspaceDocumentResult) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<WorkspaceDocumentResult>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function props(): DeviceLibraryProps {
  return {
    devices: [device(), device("device-b")],
    workspace: workspace(),
    labels: deviceLabels,
  };
}
function registry() {
  const work = new Map<string, UnsavedWork>();
  const value = {
    requestLeave: async () => true,
    releaseScope: () => {},
    register: (item: UnsavedWork) => {
      work.set(item.id, item);
    },
    unregister: (id: string) => {
      work.delete(id);
    },
  };
  return { work, value };
}
function choose(
  deviceId = "device-a",
  name = deviceId === "device-a" ? "COM9 · serial-42" : "COM2 · serial-42",
) {
  const tab = screen.getByRole("tab", { name: "Favorites" });
  if (tab.getAttribute("aria-selected") !== "true")
    fireEvent.keyDown(tab, { key: "Enter" });
  const select = screen.getByRole("combobox", {
    name: "Choose a device explicitly Binding 1",
  });
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  const option = screen.getByRole("option", {
    name,
  });
  option.focus();
  fireEvent.keyDown(option, { key: "Enter" });
}

function rebindButton() {
  return screen.getByRole("button", { name: "Rebind Binding 1" });
}

function savedDevice() {
  return within(
    screen.getByRole("region", { name: deviceLabels.originalBinding }),
  );
}

it("retains an unsubmitted rebind through CAS conflicts until the document is acknowledged", async () => {
  const { work, value } = registry();
  const result = pendingResult();
  const onRebindDevice = vi
    .fn()
    .mockRejectedValueOnce({
      code: "REVISION_CONFLICT",
      message: "Workspace changed",
    })
    .mockReturnValueOnce(result.promise);
  const onAcknowledged = vi.fn();
  renderFavorites(
    <UnsavedWorkContext.Provider value={value}>
      <DeviceLibrary
        {...props()}
        onRebindDevice={onRebindDevice}
        onAcknowledged={onAcknowledged}
      />
    </UnsavedWorkContext.Provider>,
  );
  choose();
  expect([...work.values()].some((item) => item.dirty)).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Rebind Binding 1" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "REVISION_CONFLICT",
  );
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM9");
  fireEvent.click(screen.getByRole("button", { name: "Rebind Binding 1" }));
  await waitFor(() => expect(onRebindDevice).toHaveBeenCalledTimes(2));
  expect([...work.values()].some((item) => item.dirty)).toBe(true);
  expect(onAcknowledged).not.toHaveBeenCalled();
  await act(async () => result.resolve(deviceRebound()));
  expect(savedDevice().getByText("COM9")).toBeVisible();
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("Choose a device explicitly");
  expect([...work.values()].some((item) => item.dirty)).toBe(false);
  expect(onAcknowledged).toHaveBeenCalledWith(deviceRebound());
});

it.each([
  [
    "PCIROOT(0)#USBROOT(1)#USB(2)",
    "PCIROOT(0)#USBROOT(1)#USB(3)",
    "USBROOT(1)",
  ],
  [
    "/sys/devices/pci/usb1/1-2/ttyUSB0",
    "/sys/devices/pci/usb1/1-3/ttyUSB1",
    "usb1",
  ],
  [
    "IOService:/platform/USB@01/portA",
    "IOService:/platform/USB@01/portB",
    "USB@01",
  ],
])(
  "browses shared serial branches on one Host without opening a port (%s)",
  async (firstPath, secondPath, common) => {
    const first = device();
    const second = device("device-b");
    first.fingerprint.topologyPath = firstPath;
    second.fingerprint.topologyPath = secondPath;
    const devices = [
      first,
      second,
      { ...second, hostId: "remote", systemName: "foreign" },
      { ...device("unknown"), systemName: "opaque" },
    ];
    const { rerender } = render(
      <DeviceLibrary devices={devices} labels={deviceLabels} />,
    );
    const summary = screen.getByText(deviceLabels.serialTopology);
    expect(screen.queryByText(common)).toBeNull();
    fireEvent.click(summary);
    const tree = within(summary.closest("details")!);
    expect(await tree.findByText(common)).toBeVisible();
    expect(tree.queryByText("foreign")).toBeNull();
    expect(tree.queryByText("opaque")).toBeNull();
    expect(tree.getByRole("button", { name: "COM9" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    fireEvent.click(tree.getByRole("button", { name: "COM2" }));
    expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
    expect(tree.getByRole("button", { name: "COM2" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    rerender(<DeviceLibrary devices={[second]} labels={deviceLabels} />);
    expect(tree.queryByText("COM9")).toBeNull();
    rerender(
      <DeviceLibrary devices={[second]} devicesStale labels={deviceLabels} />,
    );
    expect(screen.queryByText(deviceLabels.serialTopology)).toBeNull();
  },
);

it("distinguishes same-name ports across Hosts and preserves the exact selection after reorder", () => {
  const first = {
    ...device(),
    hostId: "host:one",
    deviceId: "port",
    driver: "driver-A",
  };
  const second = {
    ...device(),
    hostId: "host",
    deviceId: "one:port",
    driver: "driver-B",
  };
  const panel = (devices: (typeof first)[]) => (
    <DeviceLibrary devices={devices} labels={deviceLabels} />
  );
  const { rerender } = render(panel([first, second]));
  fireEvent.click(screen.getByRole("button", { name: "COM9 host" }));
  expect(screen.getByText("driver-B")).toBeVisible();
  rerender(panel([second, first]));
  expect(
    screen.getByRole("button", { name: "COM9 host", pressed: true }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "COM9 host:one" }));
  expect(screen.getByText("driver-A")).toBeVisible();
  rerender(panel([first]));
  expect(
    screen.getByRole("button", { name: "COM9", pressed: true }),
  ).toBeVisible();
});

it("returns focus only when the focused device disappears", () => {
  const first = device();
  const second = device("device-b");
  const panel = (devices: (typeof first)[]) => (
    <DeviceLibrary devices={devices} labels={deviceLabels} />
  );
  const { rerender } = render(panel([first, second]));
  const search = screen.getByRole("searchbox");
  const button = screen.getByRole("button", { name: "COM9" });
  button.focus();
  rerender(panel([first]));
  expect(button).toHaveFocus();
  rerender(panel([second]));
  expect(search).toHaveFocus();
  fireEvent.change(search, { target: { value: "COM" } });
  rerender(panel([first, second]));
  expect(search).toHaveFocus();
  expect(search).toHaveValue("COM");
});

it("keeps the committed device filter through composition, cancellation and blur", () => {
  const first = { ...device(), manufacturer: "串口" };
  const other = device("device-b");
  const view = (devices: DeviceLibraryProps["devices"]) => (
    <DeviceLibrary devices={devices} labels={deviceLabels} />
  );
  const { rerender } = render(view([first, other]));
  fireEvent.click(screen.getByRole("button", { name: "COM2" }));
  const search = screen.getByRole("searchbox");
  search.focus();
  fireEvent.change(search, { target: { value: "COM" } });
  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: "COM chu" } });
  expect(search).toHaveValue("COM chu");
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
  rerender(view([first]));
  expect(screen.getByRole("heading", { name: "COM9" })).toBeVisible();
  rerender(view([other, first]));
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(search).toHaveFocus();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(search).toHaveValue("COM chu");
  fireEvent.change(search, { target: { value: "COM" } });
  fireEvent.compositionEnd(search);
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: "COM 串" } });
  fireEvent.compositionEnd(search, { data: "串" });
  expect(screen.getByRole("heading", { name: "COM9" })).toBeVisible();
  fireEvent.compositionStart(search);
  fireEvent.change(search, { target: { value: "COM 串k" } });
  fireEvent.blur(search);
  expect(search).toHaveValue("COM 串");
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
});

it("does not move focus or clear a filter on a trailing IME key or held Escape", () => {
  render(<DeviceLibrary devices={[device()]} labels={deviceLabels} />);
  const search = screen.getByRole("searchbox");
  search.focus();
  fireEvent.change(search, { target: { value: "COM" } });
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    fireEvent.keyDown(search, { key: "ArrowDown", ...ime });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: "Escape", ...ime });
    expect(search).toHaveValue("COM");
  }
  fireEvent.keyDown(search, { key: "Escape", repeat: true });
  expect(search).toHaveValue("COM");
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(screen.getByRole("button", { name: "COM9" })).toHaveFocus();
});

it("filters the online list by combined identity fields without switching the saved selection", () => {
  const other = {
    ...device("device-b"),
    driver: "Driver-B",
    fingerprint: {
      ...device().fingerprint,
      vid: 10,
      pid: 255,
      serialNumber: "B-20",
    },
  };
  render(<DeviceLibrary devices={[device(), other]} labels={deviceLabels} />);
  fireEvent.click(screen.getByRole("button", { name: "COM2" }));
  const search = screen.getByRole("searchbox", {
    name: deviceLabels.filterDevices,
  });
  const filter = (value: string) =>
    fireEvent.change(search, { target: { value } });
  search.focus();
  fireEvent.keyDown(search, { key: "ArrowDown", isComposing: true });
  expect(search).toHaveFocus();
  fireEvent.keyDown(search, { key: "ArrowDown", altKey: true });
  expect(search).toHaveFocus();
  filter("  1234:5678  SERIAL-42 usb/1/2 acme host ");
  fireEvent.keyDown(search, { key: "ArrowDown" });
  const match = screen.getByRole("button", { name: "COM9" });
  expect(match).toHaveFocus();
  fireEvent.keyDown(match, { key: "ArrowDown" });
  expect(match).toHaveFocus();
  expect(screen.getByRole("heading", { name: "COM9" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "COM2" })).toBeNull();
  filter("000A:00fF driver-b");
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
  filter("serial-42 Driver-B");
  expect(screen.getByText(deviceLabels.noMatchingDevices)).toBeVisible();
  expect(screen.queryByText("Driver-B")).toBeNull();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(search).toHaveValue("");
  expect(
    screen.getByRole("button", { name: "COM2", pressed: true }),
  ).toBeVisible();
});

it("warns about duplicate serials across hidden ports only in a fresh local directory", () => {
  const a = device();
  const b = device("device-b");
  const view = (other: typeof b, stale = false, first = a) => (
    <DeviceLibrary
      devices={[first, other]}
      devicesStale={stale}
      labels={deviceLabels}
    />
  );
  const { rerender } = render(view(b));
  const warning = () => screen.queryByText(deviceLabels.duplicatePortSerial);
  expect(warning()).toBeVisible();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "COM9" },
  });
  expect(screen.queryByRole("button", { name: "COM2" })).toBeNull();
  expect(warning()).toBeVisible();
  rerender(view(b, true));
  expect(warning()).toBeNull();
  rerender(view({ ...b, hostId: "other-host" }));
  expect(warning()).toBeNull();
  rerender(
    view({ ...b, fingerprint: { ...b.fingerprint, transport: "virtual" } }),
  );
  expect(warning()).toBeNull();
  const blank = { ...b.fingerprint, serialNumber: " " };
  rerender(
    view({ ...b, fingerprint: blank }, false, { ...a, fingerprint: blank }),
  );
  expect(warning()).toBeNull();
  rerender(view(b));
  expect(warning()).toBeVisible();
  rerender(
    view({ ...b, fingerprint: { ...b.fingerprint, serialNumber: "unique" } }),
  );
  expect(warning()).toBeNull();
});

it("shows the selected port's friendly name and reported metadata, with readable identity details", () => {
  render(
    <DeviceLibrary
      devices={[
        device(),
        {
          ...device("device-b"),
          manufacturer: " ",
          driver: undefined,
          fingerprint: { transport: "serial", evidence: "unreliable" },
        },
      ]}
      labels={deviceLabels}
    />,
  );
  expect(screen.getByRole("heading", { name: "COM9" })).toBeVisible();
  expect(screen.getByText("USB Serial (COM9)")).toBeVisible();
  expect(screen.getByText("ACME")).toBeVisible();
  expect(screen.getByText("driver-v1")).toBeVisible();
  const identity = () =>
    screen.getByRole("button", { name: deviceLabels.deviceIdentity });
  fireEvent.click(identity());
  const detail = within(
    screen.getByRole("dialog", { name: deviceLabels.deviceIdentity }),
  );
  expect(screen.getByText("serial · host")).toBeVisible();
  expect(detail.getByText("serial-42")).toBeVisible();
  expect(
    detail.getByText(deviceLabels.portSerialNumber, { selector: "dt" }),
  ).toBeVisible();
  expect(detail.queryByText(deviceLabels.serialIdentity)).toBeNull();
  expect(detail.getByText("usb/1/2")).toBeVisible();
  expect(detail.queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "COM2" }));
  expect(screen.getByRole("heading", { name: "COM2" })).toBeVisible();
  expect(screen.getByText("USB Serial (COM2)")).toBeVisible();
  expect(screen.queryByText("USB Serial (COM9)")).toBeNull();
  expect(screen.queryByText("Manufacturer")).toBeNull();
  expect(screen.queryByText("Driver")).toBeNull();
  expect(screen.queryByText("driver-v1")).toBeNull();
  fireEvent.click(identity());
  expect(screen.getByText("Cannot uniquely identify")).toBeVisible();
});

it("distinguishes same-name copies and prioritizes an explicit rebind review", () => {
  const base = workspace();
  const value = base.document.value;
  value.bindings.push({ ...value.bindings[0]!, bindingId: "copy" });
  value.views = value.bindings.map(({ bindingId }) => ({
    id: "view-" + bindingId,
    bindingId,
    name: "Sensor",
    color: "#2266AA",
    icon: "terminal",
    pinned: false,
    receiveMode: "text",
    sendMode: "text",
  }));
  const content = (reviewBindingId?: string) => (
    <DeviceLibrary
      {...props()}
      workspace={base}
      initialBindingId="copy"
      reviewBindingId={reviewBindingId}
    />
  );
  const mounted = renderFavorites(content());
  const picker = () => screen.getByRole("combobox", { name: "Binding" });
  expect(picker()).toHaveTextContent("Sensor (2)");
  expect(
    screen.getByRole("button", { name: "Rebind Sensor (2)" }),
  ).toBeDisabled();
  mounted.rerender(content("probe"));
  expect(picker()).toHaveTextContent("Sensor (1)");
});

it("never guesses an ambiguous candidate and only submits the explicitly confirmed rebind", async () => {
  const onRebindDevice = vi.fn().mockResolvedValue(deviceRebound("device-b"));
  const base = props();
  renderFavorites(<DeviceLibrary {...base} onRebindDevice={onRebindDevice} />);

  expect(rebindButton()).toBeDisabled();
  expect(onRebindDevice).not.toHaveBeenCalled();
  choose("device-b");
  expect(onRebindDevice).not.toHaveBeenCalled();
  fireEvent.click(rebindButton());
  await savedDevice().findByText("COM2");
  expect(onRebindDevice).toHaveBeenCalledWith(
    base.workspace,
    {
      bindingId: "probe",
      deviceId: "device-b",
      expectedDevice: {
        systemName: "COM2",
        fingerprint: device("device-b").fingerprint,
      },
    },
    expect.any(AbortSignal),
  );
});

it("compares USB locations and requires a fresh choice when the selected device moves", () => {
  const base = props();
  const original = workspace();
  const saved = original.document.value.bindings[0]!;
  saved.portName = "COM5";
  saved.fingerprint = {
    transport: "serial",
    evidence: "topology",
    vid: 0x1a86,
    pid: 0x7523,
    topologyPath: "usb/4",
  };
  const candidate = {
    ...device(),
    fingerprint: { ...saved.fingerprint, topologyPath: "usb/3/2" },
  };
  const plugin = {
    ...device("plugin"),
    systemName: "External plugin",
    fingerprint: { ...saved.fingerprint, transport: "plugin" as const },
  };
  const onRebindDevice = vi.fn();
  const view = renderFavorites(
    <DeviceLibrary
      {...base}
      workspace={original}
      devices={[candidate, plugin]}
      onRebindDevice={onRebindDevice}
    />,
  );
  expect(savedDevice().getByText("COM5")).toBeVisible();
  expect(savedDevice().getByText("usb/4")).toBeVisible();
  const newDevice = within(
    screen.getByRole("region", { name: deviceLabels.replacementDevice }),
  );
  const select = newDevice.getByRole("combobox");
  select.focus();
  fireEvent.keyDown(select, { key: "ArrowDown" });
  expect(screen.queryByRole("option", { name: "External plugin" })).toBeNull();
  const option = screen.getByRole("option", { name: "COM9" });
  option.focus();
  fireEvent.keyDown(option, { key: "Enter" });
  expect(newDevice.getByText("usb/3/2")).toBeVisible();

  expect(rebindButton()).toBeEnabled();

  view.rerender(
    <DeviceLibrary
      {...base}
      workspace={original}
      devices={[
        {
          ...candidate,
          fingerprint: { ...candidate.fingerprint, topologyPath: "usb/3/1" },
        },
      ]}
      onRebindDevice={onRebindDevice}
    />,
  );
  expect(rebindButton()).toBeDisabled();
  expect(newDevice.getByRole("status")).toHaveTextContent(
    deviceLabels.rebindTargetChanged,
  );
  expect(newDevice.queryByText("usb/3/1")).toBeNull();
  choose("device-a", "COM9");
  expect(rebindButton()).toBeEnabled();
  expect(newDevice.getByText("usb/3/1")).toBeVisible();
  expect(onRebindDevice).not.toHaveBeenCalled();
});

it.each(["identity change", "removal", "stale catalog"])(
  "requires a fresh choice when the original device returns after %s",
  async (event) => {
    const { work, value } = registry();
    const base = props();
    const onRebindDevice = vi.fn().mockResolvedValue(deviceRebound());
    const content = (devices: DeviceLibraryProps["devices"], stale = false) => (
      <UnsavedWorkContext.Provider value={value}>
        <DeviceLibrary
          {...base}
          devices={devices}
          devicesStale={stale}
          onRebindDevice={stale ? undefined : onRebindDevice}
        />
      </UnsavedWorkContext.Provider>
    );
    const view = renderFavorites(content(base.devices));

    choose();
    expect(rebindButton()).toBeEnabled();
    const oldSave = [...work.values()][0]!.save!;
    const changed = device();
    changed.fingerprint.topologyPath = "usb/2/7";
    const other = device("device-b");
    if (event === "stale catalog") {
      view.rerender(content(base.devices, true));
      expect(
        savedDevice().getByText(deviceLabels.deviceAvailabilityUnknown),
      ).toBeVisible();
      expect(screen.queryByText(deviceLabels.unmatched)).toBeNull();
      expect(screen.queryByText(deviceLabels.noDevices)).toBeNull();
      expect(
        screen.getByRole("combobox", {
          name: "Choose a device explicitly Binding 1",
        }),
      ).toBeDisabled();
      await expect(oldSave()).rejects.toThrow(deviceLabels.chooseDevice);
      expect([...work.values()][0]?.save).toBeUndefined();
      expect(onRebindDevice).not.toHaveBeenCalled();
    } else
      view.rerender(content(event === "removal" ? [other] : [changed, other]));
    expect(rebindButton()).toBeDisabled();
    expect(screen.getByText(deviceLabels.rebindTargetChanged)).toBeVisible();

    view.rerender(content(base.devices));
    expect(rebindButton()).toBeDisabled();
    expect(screen.getByText(deviceLabels.rebindTargetChanged)).toBeVisible();
    expect([...work.values()][0]?.save).toBeUndefined();
    await expect(oldSave()).rejects.toThrow(deviceLabels.chooseDevice);
    expect(onRebindDevice).not.toHaveBeenCalled();

    choose();
    expect(rebindButton()).toBeEnabled();
    expect(screen.queryByText(deviceLabels.rebindTargetChanged)).toBeNull();
    fireEvent.click(rebindButton());
    await savedDevice().findByText("COM9");
    expect(onRebindDevice).toHaveBeenCalledOnce();
  },
);

it.each(["DEVICE_NOT_FOUND", "DISCOVERY_STALE", "REBIND_TARGET_CHANGED"])(
  "requires a fresh choice after %s even if the directory looks unchanged",
  async (code) => {
    const result = pendingResult();
    const onRebindDevice = vi.fn().mockReturnValueOnce(result.promise);
    const content = () => (
      <DeviceLibrary {...props()} onRebindDevice={onRebindDevice} />
    );
    const view = renderFavorites(content());

    choose();
    fireEvent.click(rebindButton());
    await act(async () => result.reject({ code }));
    view.rerender(content());
    expect(rebindButton()).toBeDisabled();
    const candidate = within(
      screen.getByRole("region", { name: deviceLabels.replacementDevice }),
    );
    expect(candidate.getByRole("status")).toHaveTextContent(
      deviceLabels.rebindTargetChanged,
    );
    fireEvent.click(rebindButton());
    expect(onRebindDevice).toHaveBeenCalledOnce();
    choose();
    expect(rebindButton()).toBeEnabled();
    expect(candidate.queryByRole("status")).toBeNull();
  },
);

it("preserves a newer choice when the submitted device disappears", async () => {
  const result = pendingResult();
  const onRebindDevice = vi.fn().mockReturnValueOnce(result.promise);
  renderFavorites(
    <DeviceLibrary {...props()} onRebindDevice={onRebindDevice} />,
  );

  choose();
  fireEvent.click(rebindButton());
  choose("device-b");
  await act(async () => result.reject({ code: "DEVICE_NOT_FOUND" }));
  expect(rebindButton()).toBeEnabled();
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM2");
});

it("keeps a rebind choice across unrelated directory and metadata updates", async () => {
  const base = props();
  const onRebindDevice = vi.fn().mockResolvedValue(deviceRebound());
  const view = renderFavorites(
    <DeviceLibrary {...base} onRebindDevice={onRebindDevice} />,
  );
  choose();
  view.rerender(
    <DeviceLibrary
      {...base}
      devices={[device("other"), { ...device(), driver: "driver-v2" }]}
      onRebindDevice={onRebindDevice}
    />,
  );

  expect(rebindButton()).toBeEnabled();
  expect(screen.queryByText(deviceLabels.rebindTargetChanged)).toBeNull();
  fireEvent.click(rebindButton());
  await savedDevice().findByText("COM9");
  expect(onRebindDevice).toHaveBeenCalledOnce();
  expect(onRebindDevice.mock.calls[0]?.[1].deviceId).toBe("device-a");
});

it("keeps Host history separate and uses readable device and parameter summaries", () => {
  const onSaveFavorites = vi.fn();
  const onRebindDevice = vi.fn();
  renderFavorites(
    <DeviceLibrary
      {...props()}
      devices={[]}
      recent={{
        revision: "4",
        entries: [
          {
            deviceId: "missing-device",
            openedAt: "2026-11-07T12:00:00Z",
            fingerprint: {
              transport: "serial",
              evidence: "topology",
              topologyPath: "old-usb-path",
            },
            configuration: session().configuration,
          },
        ],
      }}
      onSaveFavorites={onSaveFavorites}
      onRebindDevice={onRebindDevice}
    />,
  );
  expect(savedDevice().getByText(deviceLabels.unmatched)).toBeVisible();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Recent connections" }), {
    key: "Enter",
  });
  expect(screen.getByText(deviceLabels.portNotRecorded)).toBeVisible();
  expect(
    screen.getByText(deviceLabels.deviceAvailabilityUnknown),
  ).toBeVisible();
  expect(screen.queryByText("missing-device")).toBeNull();
  expect(screen.getByLabelText("Requested configuration")).toHaveTextContent(
    "115200 / 8N1",
  );
  fireEvent.click(
    screen.getByRole("button", { name: deviceLabels.deviceIdentity }),
  );
  const identity = within(
    screen.getByRole("dialog", { name: deviceLabels.deviceIdentity }),
  );
  expect(identity.getByText("USB port location")).toBeVisible();
  expect(identity.getByText("old-usb-path")).toBeVisible();
  expect(identity.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Refresh recent" })).toBeNull();
  expect(onSaveFavorites).not.toHaveBeenCalled();
  expect(onRebindDevice).not.toHaveBeenCalled();
});

it("waits for a real favorite document and uses its revision for the next explicit save", async () => {
  const result = pendingResult();
  const onSaveFavorites = vi
    .fn()
    .mockReturnValueOnce(result.promise)
    .mockResolvedValueOnce(workspace());
  const onAcknowledged = vi.fn();
  const base = props();
  renderFavorites(
    <DeviceLibrary
      {...base}
      onSaveFavorites={onSaveFavorites}
      onAcknowledged={onAcknowledged}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  );
  await waitFor(() => expect(onSaveFavorites).toHaveBeenCalledOnce());
  expect(onSaveFavorites).toHaveBeenCalledWith(
    base.workspace,
    { bindingIds: [] },
    expect.any(AbortSignal),
  );
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeDisabled();
  expect(onAcknowledged).not.toHaveBeenCalled();
  await act(async () => result.resolve(favoriteSaved()));
  fireEvent.click(
    screen.getByRole("button", { name: "Add favorite Binding 1" }),
  );
  await waitFor(() => expect(onSaveFavorites).toHaveBeenCalledTimes(2));
  expect(onSaveFavorites.mock.calls[1]?.[0].document.revision).toBe("8");
  expect(onSaveFavorites.mock.calls[1]?.[1]).toEqual({ bindingIds: ["probe"] });
});

it("gates each intent on its callback and explicit disabled context", () => {
  const base = props();
  const onSaveFavorites = vi.fn().mockResolvedValue(favoriteSaved());
  const onRebindDevice = vi.fn().mockResolvedValue(deviceRebound());
  const view = renderFavorites(<DeviceLibrary {...base} />);
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeDisabled();
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toBeDisabled();
  view.rerender(<DeviceLibrary {...base} onSaveFavorites={onSaveFavorites} />);
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeEnabled();
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toBeDisabled();
  view.rerender(
    <DeviceLibrary
      {...base}
      onSaveFavorites={onSaveFavorites}
      onRebindDevice={onRebindDevice}
      disabled
    />,
  );
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeDisabled();
  view.rerender(<DeviceLibrary {...base} onRebindDevice={onRebindDevice} />);
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeDisabled();
  choose();
  expect(
    screen.getByRole("button", { name: "Rebind Binding 1" }),
  ).toBeEnabled();
  view.rerender(
    <DeviceLibrary
      {...base}
      workspace={undefined}
      onSaveFavorites={onSaveFavorites}
      onRebindDevice={onRebindDevice}
    />,
  );
  expect(screen.getByText("No workspace bindings")).toBeVisible();
  expect(onSaveFavorites).not.toHaveBeenCalled();
  expect(onRebindDevice).not.toHaveBeenCalled();
});

it("preserves a newer rebind selection while acknowledging the submitted document", async () => {
  const result = pendingResult();
  const onRebindDevice = vi
    .fn()
    .mockReturnValueOnce(result.promise)
    .mockResolvedValueOnce(deviceRebound("device-b"));
  renderFavorites(
    <DeviceLibrary {...props()} onRebindDevice={onRebindDevice} />,
  );
  choose();
  fireEvent.click(screen.getByRole("button", { name: "Rebind Binding 1" }));
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toBeEnabled();
  choose("device-b");
  await act(async () => result.resolve(deviceRebound()));
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM2");
  fireEvent.click(screen.getByRole("button", { name: "Rebind Binding 1" }));
  await savedDevice().findByText("COM2");
  expect(onRebindDevice.mock.calls[1]?.[0].document.revision).toBe("8");
});

it.each(["matching", "different"] as const)(
  "handles a %s workspace revision arriving before the rebind receipt",
  async (kind) => {
    const result = pendingResult();
    const onAcknowledged = vi.fn();
    const onRebindDevice = vi.fn().mockReturnValue(result.promise);
    const base = props();
    const content = (workspace: WorkspaceDocumentResult | undefined) => (
      <DeviceLibrary
        {...base}
        workspace={workspace}
        onRebindDevice={onRebindDevice}
        onAcknowledged={onAcknowledged}
      />
    );
    const view = renderFavorites(content(base.workspace));
    choose();

    fireEvent.click(rebindButton());
    const signal: AbortSignal = onRebindDevice.mock.calls[0]![2];
    const applied = deviceRebound();
    const incoming = kind === "matching" ? applied : deviceRebound("device-b");
    view.rerender(content(incoming));
    expect(signal.aborted).toBe(kind === "different");
    await act(async () => result.resolve(applied));
    if (kind === "matching") {
      expect(onAcknowledged).toHaveBeenCalledExactlyOnceWith(applied);
      expect(rebindButton()).toBeDisabled();
      expect(savedDevice().getByText("COM9")).toBeVisible();
    } else {
      expect(onAcknowledged).not.toHaveBeenCalled();
      expect(rebindButton()).toBeEnabled();
      expect(savedDevice().getByText("COM2")).toBeVisible();
    }
  },
);

it("saves pending rebind through leave negotiation and refuses to discard a newer selection", async () => {
  const { work, value } = registry();
  const result = pendingResult();
  const onRebindDevice = vi.fn().mockReturnValue(result.promise);
  renderFavorites(
    <UnsavedWorkContext.Provider value={value}>
      <DeviceLibrary {...props()} onRebindDevice={onRebindDevice} />
    </UnsavedWorkContext.Provider>,
  );
  choose();
  const signal = new AbortController().signal;
  let saving!: Promise<void>;
  act(() => {
    saving = [...work.values()][0]!.save!(signal);
  });
  choose("device-b");
  const rejected = expect(saving).rejects.toThrow("New changes need saving");
  await act(async () => {
    result.resolve(deviceRebound());
    await rejected;
  });
  expect([...work.values()].some((item) => item.dirty)).toBe(true);
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM2");
  await act(async () => {
    await [...work.values()][0]!.discard();
  });
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("Choose a device explicitly");
});

it.each(["host", "workspace", "unmount"] as const)(
  "ignores late results after a %s switch",
  async (kind) => {
    const result = pendingResult();
    const onAcknowledged = vi.fn();
    const onRebindDevice = vi.fn().mockReturnValue(result.promise);
    const base = props();
    const view = renderFavorites(
      <StrictMode>
        <DeviceLibrary
          {...base}
          onRebindDevice={onRebindDevice}
          onAcknowledged={onAcknowledged}
        />
      </StrictMode>,
    );
    choose();
    fireEvent.click(screen.getByRole("button", { name: "Rebind Binding 1" }));
    const signal: AbortSignal = onRebindDevice.mock.calls[0]![2];
    if (kind === "unmount") view.unmount();
    else {
      const next = workspace();
      if (kind === "host") next.scope.target.hostId = "other-host";
      else next.scope.target.id = "other-workspace";
      const devices =
        kind === "host"
          ? [
              device(),
              { ...device("device-b"), hostId: next.scope.target.hostId },
            ]
          : base.devices;
      view.rerender(
        <StrictMode>
          <DeviceLibrary
            {...base}
            devices={devices}
            workspace={next}
            onRebindDevice={onRebindDevice}
            onAcknowledged={onAcknowledged}
          />
        </StrictMode>,
      );
      choose("device-b");
    }
    expect(signal.aborted).toBe(true);
    await act(async () => result.resolve(deviceRebound()));
    expect(onAcknowledged).not.toHaveBeenCalled();
    if (kind !== "unmount") {
      expect(
        screen.getByLabelText("Choose a device explicitly Binding 1"),
      ).toHaveTextContent("COM2");
      expect(savedDevice().getByText(deviceLabels.unmatched)).toBeVisible();
    }
  },
);

it("a late rejection of a cancelled attempt cannot revoke a retried rebind", async () => {
  const { work, value } = registry();
  const first = pendingResult();
  const retry = pendingResult();
  const onRebound = vi.fn();
  const onRebindDevice = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(retry.promise);
  renderFavorites(
    <UnsavedWorkContext.Provider value={value}>
      <DeviceLibrary
        {...props()}
        onRebindDevice={onRebindDevice}
        onRebound={onRebound}
      />
    </UnsavedWorkContext.Provider>,
  );
  choose();
  const controller = new AbortController();
  const current = () => [...work.values()][0]!;
  let old!: Promise<void>;
  act(() => {
    old = current().save!(controller.signal);
  });
  act(() => controller.abort());
  let saved!: Promise<void>;
  act(() => {
    saved = current().save!(new AbortController().signal);
  });
  const rejected = expect(old).rejects.toMatchObject({ name: "AbortError" });
  await act(async () => {
    first.reject({ code: "REBIND_TARGET_CHANGED" });
    await rejected;
  });
  expect(current().dirty).toBe(true);
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM9");
  await act(async () => {
    retry.resolve(deviceRebound());
    await saved;
  });
  expect(onRebound).toHaveBeenCalledOnce();
  expect(onRebindDevice).toHaveBeenCalledTimes(2);
  expect(current().dirty).toBe(false);
});

it.each(["device", "workspace"] as const)(
  "keeps the target on a mismatched %s acknowledgement and refuses a detached save",
  async (kind) => {
    const { work, value } = registry();
    const wrong =
      kind === "device" ? deviceRebound("device-b") : deviceRebound();
    if (kind === "workspace") wrong.scope.target.id = "another";
    const onRebindDevice = vi.fn().mockResolvedValue(wrong);
    const onRebound = vi.fn();
    const mounted = renderFavorites(
      <UnsavedWorkContext.Provider value={value}>
        <DeviceLibrary
          {...props()}
          onRebindDevice={onRebindDevice}
          onRebound={onRebound}
        />
      </UnsavedWorkContext.Provider>,
    );
    choose();
    const current = () => [...work.values()][0]!;
    expect(current().label).toContain("Binding 1");
    expect(current().label).toContain("COM9");
    await act(async () => {
      await expect(
        current().save!(new AbortController().signal),
      ).rejects.toThrow();
    });
    expect(current().dirty).toBe(true);
    expect(onRebound).not.toHaveBeenCalled();
    const retained = current();
    expect(retained.retainAfterUnmount).toBe(false);
    mounted.unmount();
    await expect(retained.save!()).rejects.toThrow();
    expect(onRebindDevice).toHaveBeenCalledOnce();
  },
);

it("does not accept a document result after the leave signal is cancelled", async () => {
  const { work, value } = registry();
  const result = pendingResult();
  const onAcknowledged = vi.fn();
  const onRebindDevice = vi.fn().mockReturnValue(result.promise);
  renderFavorites(
    <UnsavedWorkContext.Provider value={value}>
      <DeviceLibrary
        {...props()}
        onRebindDevice={onRebindDevice}
        onAcknowledged={onAcknowledged}
      />
    </UnsavedWorkContext.Provider>,
  );
  choose();
  const controller = new AbortController();
  let saving!: Promise<void>;
  act(() => {
    saving = [...work.values()][0]!.save!(controller.signal);
  });
  act(() => controller.abort());
  const rejected = expect(saving).rejects.toMatchObject({ name: "AbortError" });
  await act(async () => {
    result.resolve(deviceRebound());
    await rejected;
  });
  expect(onAcknowledged).not.toHaveBeenCalled();
  expect(
    screen.getByLabelText("Choose a device explicitly Binding 1"),
  ).toHaveTextContent("COM9");
  expect(
    screen.getByRole("button", { name: "Rebind Binding 1" }),
  ).toBeEnabled();
});

it("keeps a newer Host workspace revision when an earlier save resolves late", async () => {
  const result = pendingResult();
  const onSaveFavorites = vi.fn().mockReturnValue(result.promise);
  const onAcknowledged = vi.fn();
  const base = props();
  const view = renderFavorites(
    <DeviceLibrary
      {...base}
      onSaveFavorites={onSaveFavorites}
      onAcknowledged={onAcknowledged}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  );
  const next = workspace();
  next.document.revision = "9";
  next.document.value.name = "New Host document";
  view.rerender(
    <DeviceLibrary
      {...base}
      workspace={next}
      onSaveFavorites={onSaveFavorites}
      onAcknowledged={onAcknowledged}
    />,
  );
  await act(async () => result.resolve(favoriteSaved()));
  expect(onAcknowledged).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  ).toBeEnabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove favorite Binding 1" }),
  );
  expect(onSaveFavorites.mock.calls[1]?.[0].document.revision).toBe("9");
});
