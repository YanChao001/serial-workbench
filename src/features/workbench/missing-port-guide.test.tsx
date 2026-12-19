import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { MissingPortGuide } from "./missing-port-guide";
import type { ComponentProps } from "react";

afterEach(cleanup);
const t = createTranslator(en);
function guide(props: Partial<ComponentProps<typeof MissingPortGuide>>) {
  return (
    <I18nContext.Provider value={{ language: "en", t }}>
      <MissingPortGuide
        disabled={false}
        stale={false}
        ports={[]}
        onRefresh={async () => {}}
        {...props}
      />
    </I18nContext.Provider>
  );
}
function port(systemName: string) {
  return {
    systemName,
    deviceId: systemName,
    fingerprint: { transport: "serial", evidence: "unreliable" } as const,
  };
}

it("only locates an unambiguous current port", async () => {
  const onInspect = vi.fn();
  const a = port("COM5");
  const view = render(guide({ onInspect }));
  expand();
  fireEvent.click(
    screen.getByRole("button", { name: t("workbench.tools.recheckPorts") }),
  );
  await screen.findByText(t("workbench.tools.noSerialFound"));
  view.rerender(guide({ onInspect, ports: [a, { ...a, deviceId: "second" }] }));
  expect(screen.getByRole("status").querySelector("button")).toBeNull();
  view.rerender(guide({ onInspect, ports: [a] }));
  fireEvent.click(screen.getByText("COM5"));
  expect(onInspect).toHaveBeenCalledWith(a.deviceId);
});

it("compares duplicate names by ID, prioritizes fingerprint changes and resets the baseline", async () => {
  const a = { ...port("COM5"), driver: "1" };
  const b = { ...a, deviceId: "second" };
  const view = render(guide({ ports: [a, b] }));
  expand();
  const refresh = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(refresh);
  await screen.findByText(t("workbench.tools.serialFound", { count: 2 }));
  const status = screen.getByRole("status");
  view.rerender(guide({ ports: [b, a] }));
  expect(status).not.toHaveTextContent("COM5");
  const updated = { ...b, driver: "2" };
  view.rerender(guide({ ports: [updated, a] }));
  expect(status).toHaveTextContent(t("workbench.tools.portDriverChanged"));
  expect(status).not.toHaveTextContent("→");
  const replacement = {
    ...updated,
    fingerprint: { ...updated.fingerprint, vid: 123 },
  };
  view.rerender(guide({ ports: [replacement, a] }));
  expect(status).toHaveTextContent(t("workbench.tools.portIdentityChanged"));
  expect(status).not.toHaveTextContent(t("workbench.tools.portDriverChanged"));
  fireEvent.click(refresh);
  await screen.findByText(t("workbench.tools.serialFound", { count: 2 }));
  expect(screen.getByRole("status")).not.toHaveTextContent("COM5");
});

it("shows the before and current driver for the same device only", async () => {
  const original = port("COM2");
  const reported = { ...original, driver: "usbserial 1.2" };
  const view = render(guide({ ports: [original] }));
  expand();
  const refresh = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(refresh);
  const found = t("workbench.tools.serialFound", { count: 1 });
  await screen.findByText(found);
  view.rerender(guide({ ports: [reported] }));
  const status = () => screen.getByRole("status");
  expect(status()).toHaveTextContent("Unknown → usbserial 1.2");
  fireEvent.click(refresh);
  await screen.findByText(found);
  expect(status()).not.toHaveTextContent("→");
  view.rerender(guide({ ports: [original] }));
  expect(status()).toHaveTextContent("usbserial 1.2 → Unknown");
  view.rerender(guide({ ports: [original], stale: true }));
  expect(status()).not.toHaveTextContent("usbserial");
  view.rerender(guide({ ports: [{ ...original, deviceId: "replacement" }] }));
  expect(status()).toHaveTextContent(t("workbench.tools.portIdentityChanged"));
  expect(status()).not.toHaveTextContent("usbserial");
});

const usb = (name: string, serialNumber = "board") => ({
  ...port(name),
  fingerprint: {
    transport: "serial",
    evidence: "serialNumber",
    serialNumber,
    vid: 1,
    pid: 2,
  } as const,
});
it("requires both serials to identify a swap and keeps inspection on the current device", async () => {
  const a = usb("COM1", "A"),
    b = usb("COM2", "B");
  const onInspect = vi.fn();
  const view = render(guide({ ports: [a, b], onInspect }));
  expand();
  fireEvent.click(
    screen.getByRole("button", { name: t("workbench.tools.recheckPorts") }),
  );
  await screen.findByText(t("workbench.tools.serialFound", { count: 2 }));
  const status = screen.getByRole("status");
  const movedA = { ...a, systemName: "COM2" },
    movedB = { ...b, systemName: "COM1" };
  const hint = t("workbench.tools.portMoves");
  for (const ports of [
    [b, a],
    [movedA, usb("COM1", "C")],
    [movedA, port("COM1")],
    [movedA, { ...movedB, fingerprint: { ...movedB.fingerprint, pid: 3 } }],
    [movedA, movedB, usb("COM3", "B")],
    [movedA, movedB, { ...usb("COM2", "C"), deviceId: "third" }],
  ]) {
    view.rerender(guide({ ports, onInspect }));
    expect(status).not.toHaveTextContent(hint);
  }
  view.rerender(guide({ ports: [movedB, movedA], onInspect }));
  expect(status).toHaveTextContent("COM1 → COM2");
  expect(status).toHaveTextContent("COM2 → COM1");
  expect(status).toHaveTextContent(t("workbench.tools.portIdentityChanged"));
  expect(status).not.toHaveTextContent(t("workbench.tools.portsAdded"));
  expect(status).not.toHaveTextContent(t("workbench.tools.portsRemoved"));
  expect(onInspect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("COM2"));
  expect(onInspect).toHaveBeenCalledExactlyOnceWith(a.deviceId);
});

it("suggests a changed port only for an unambiguous USB serial in both directories", async () => {
  const old = usb("COM1");
  const next = usb("COM9");
  const view = render(guide({ ports: [old] }));
  expand();
  const refresh = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(refresh);
  await screen.findByText(t("workbench.tools.serialFound", { count: 1 }));
  const status = screen.getByRole("status");
  const hint = t("workbench.tools.portMoves");
  view.rerender(guide({ ports: [next] }));
  expect(status).toHaveTextContent(hint);
  expect(status).toHaveTextContent("COM1 → COM9");
  for (const ports of [
    [next, usb("COM3", " board ")],
    [next, old],
    [usb("COM9", " ")],
    [{ ...next, fingerprint: { ...next.fingerprint, pid: 3 } }],
    [
      {
        ...next,
        fingerprint: { ...next.fingerprint, evidence: "unreliable" as const },
      },
    ],
    [old, usb("COM2")],
  ]) {
    view.rerender(guide({ ports }));
    expect(status).not.toHaveTextContent(hint);
  }
  fireEvent.click(refresh);
  await screen.findByText(t("workbench.tools.serialFound", { count: 2 }));
  view.rerender(guide({ ports: [next] }));
  expect(status).not.toHaveTextContent(hint);
});

function expand() {
  fireEvent.click(screen.getByText(t("workbench.tools.missingPort")));
}
it.each([
  ["win32", "Windows"],
  ["darwin", "macOS"],
  ["linux", "Linux"],
] as const)(
  "starts with the attached %s Host, without enumerating",
  (platform, name) => {
    const onRefresh = vi.fn();
    render(guide({ platform, onRefresh }));
    expand();
    expect(screen.getByRole("combobox")).toHaveTextContent(name);
    expect(onRefresh).not.toHaveBeenCalled();
  },
);
it("uses a late Host platform without enumerating", () => {
  const view = render(guide({}));
  expand();
  view.rerender(guide({ platform: "linux" }));
  expect(screen.getByRole("combobox")).toHaveTextContent("Linux");
});
it("compares names until the next check and hides changes while stale", async () => {
  const view = render(guide({ ports: ["COM1", "COM2"].map(port) }));
  expand();
  fireEvent.click(
    screen.getByRole("button", { name: t("workbench.tools.recheckPorts") }),
  );
  await screen.findByText(t("workbench.tools.serialFound", { count: 2 }));
  view.rerender(guide({ ports: ["COM2", "COM1"].map(port) }));
  expect(screen.queryByText(t("workbench.tools.portsAdded"))).toBeNull();
  view.rerender(guide({ ports: ["COM2", "COM3"].map(port) }));
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("COM3");
  expect(status).toHaveTextContent("COM1");
  expect(status).not.toHaveTextContent("COM2");
  view.rerender(guide({ ports: ["COM2", "COM3"].map(port), stale: true }));
  expect(status).not.toHaveTextContent("COM3");
  view.rerender(guide({ ports: [] }));
  expect(status).toHaveTextContent(t("workbench.tools.noSerialFound"));
  expect(status).toHaveTextContent("COM2");
});
it("deduplicates pending refresh, avoids stale counts and reports the updated directory", async () => {
  let finish!: () => void;
  const onRefresh = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(
    guide({
      onRefresh,
      stale: true,
      ports: ["COM1", "COM2", "COM3"].map(port),
    }),
  );
  expand();
  const check = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(check);
  fireEvent.click(check);
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(check).toHaveAttribute("aria-disabled", "true");
  expect(check).toHaveAttribute("aria-busy", "true");
  finish();
  await screen.findByText(t("workbench.tools.deviceListStale"));
  view.rerender(guide({ onRefresh, ports: ["COM4"].map(port) }));
  expect(screen.getByRole("status")).toHaveTextContent(
    t("workbench.tools.serialFound", { count: 1 }),
  );
  expect(screen.queryByText(t("workbench.tools.portsAdded"))).toBeNull();
});
it("lets the user retry after refresh fails", async () => {
  const onRefresh = vi
    .fn()
    .mockRejectedValueOnce({ code: "DEVICE_BUSY" })
    .mockResolvedValueOnce(undefined);
  render(guide({ onRefresh }));
  expand();
  const check = screen.getByRole("button", {
    name: t("workbench.tools.recheckPorts"),
  });
  fireEvent.click(check);
  await screen.findByRole("alert");
  fireEvent.click(check);
  await screen.findByText(t("workbench.tools.noSerialFound"));
  expect(screen.queryByRole("alert")).toBeNull();
});
