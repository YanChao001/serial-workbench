import { defaults } from "@serial-workbench/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { zhCN } from "@/i18n/zh-CN";
import type { HostConnection } from "@/lib/host-client";
import { STORAGE_KEY } from "@/lib/settings-model";
import { I18nProvider } from "@/providers/i18n";
import { SettingsProvider } from "@/providers/settings";
import * as assets from "./browser-view-assets";
import * as raw from "./browser-view-raw";
import * as derived from "./browser-view-derived";
import { useState } from "react";
import { BrowserPluginView, type BrowserViewOpen } from "./browser-plugin-view";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const title =
  "发布者提供的字段图表与测量记录 SerialMeasurementCollectionFromManyDevices";

const viewFixture: BrowserViewOpen = {
  archiveSha256: "0".repeat(64),
  dark: false,
  operationId: "operation",
  packageId: "swb.fixture",
  target: {
    hostId: "host",
    id: "session",
    kind: "session",
    sessionEpoch: "1",
    sessionId: "session",
  },
  title,
  viewId: "fixture",
};

it("keeps the plugin name, localized failure and close action accessible", async () => {
  let rejectOpen: (reason: Error) => void = () => {};
  const pending = new Promise<never>((_, reject) => {
    rejectOpen = reject;
  });
  const openViewConnection = vi.fn(() => pending);
  const connection = {
    browser: {
      closed: new AbortController().signal,
      openViewConnection,
    },
  };

  function Fixture() {
    const [view, setView] = useState<BrowserViewOpen>();
    return (
      <SettingsProvider>
        <I18nProvider>
          <button
            onClick={(event) =>
              setView({
                ...viewFixture,
                opener: event.currentTarget,
              })
            }
          >
            View fixture
          </button>
          {view ? (
            <BrowserPluginView
              connection={connection as unknown as HostConnection}
              view={view}
              onClose={() => setView(undefined)}
            />
          ) : null}
        </I18nProvider>
      </SettingsProvider>
    );
  }

  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      formatVersion: "0.1",
      value: { ...defaults.settings, language: "en" },
    }),
  );
  const user = userEvent.setup();
  render(<Fixture />);
  const open = screen.getByRole("button", { name: "View fixture" });
  await user.click(open);
  expect(screen.getByRole("dialog", { name: title })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(en["common.loading"]);
  expect(openViewConnection).toHaveBeenCalledTimes(1);

  await user.click(
    screen.getByRole("combobox", { name: en["common.language"] }),
  );
  await user.click(screen.getByRole("option", { name: "简体中文" }));
  expect(screen.getByRole("status")).toHaveTextContent(zhCN["common.loading"]);
  rejectOpen(new Error("fixture private path"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    zhCN["plugins.viewError"],
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText("fixture private path")).toBeNull();
  expect(openViewConnection).toHaveBeenCalledTimes(1);

  const close = screen.getByRole("button", { name: zhCN["common.close"] });
  close.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(open).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([
  [undefined, "swb.fixture", "0.1.3", false],
  ["derived", "swb.builtin.chart", "0.1.3", true],
  ["derived", "swb.builtin.chart", "0.1.4", false],
] as const)(
  "retains the stopped display until close and scopes scale refresh to the shipped chart (%s %s %s)",
  async (feed, packageId, version, legacy) => {
    const intervals = vi.spyOn(window, "setInterval");
    const clear = vi.spyOn(window, "clearInterval");
    const main = new AbortController();
    const unsubscribe = vi.fn();
    const driverRs485 = {
      rs422: false,
      txRts: true,
      afterRts: false,
      rxDuringTx: false,
      beforeMs: 7,
      afterMs: 1500,
    };
    const session = {
      ...viewFixture.target,
      capabilities: { rts: false, dtr: true, driverRs485 },
    };
    const connection = {
      browser: {
        closed: main.signal,
        openViewConnection: async () => ({
          browser: { closed: new AbortController().signal },
        }),
      },
      client: {
        query: async () => ({ kind: "session", value: session }),
      },
      buildQuery: vi.fn(),
      onCatalogChanged: async () => unsubscribe,
    };
    vi.spyOn(assets, "prepareBrowserView").mockResolvedValue({
      authorize: async () => {},
      version,
      feed,
      payload: {
        kind: "signed-view-assets",
        html: "",
        scripts: [],
        styles: [],
      },
    });
    const read =
      feed === "derived"
        ? vi.spyOn(derived, "readBrowserViewDerived").mockResolvedValue()
        : vi.spyOn(raw, "readBrowserViewRaw").mockResolvedValue();
    const onClose = vi.fn();
    const { unmount } = render(
      <SettingsProvider>
        <I18nProvider>
          <BrowserPluginView
            view={{ ...viewFixture, packageId }}
            connection={connection as unknown as HostConnection}
            onClose={onClose}
          />
        </I18nProvider>
      </SettingsProvider>,
    );
    const frame = await screen.findByTitle<HTMLIFrameElement>(title);
    const source = frame.contentWindow!;
    const transfer = vi
      .spyOn(source, "postMessage")
      .mockImplementation(() => {});
    frame.dispatchEvent(new Event("load"));
    await waitFor(() => expect(transfer).toHaveBeenCalled());
    const frameId = new URL(frame.src).hash.slice(1).split(".")[0];
    const port = {
      postMessage: vi.fn(),
      close: vi.fn(),
    } as unknown as MessagePort;
    const stop = { kind: "viewStopped", frameId };
    const send = (
      data: unknown,
      ports: MessagePort[] = [],
      sender: Window = source,
      origin = "null",
    ) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: sender,
          origin,
          data,
          ports,
        }),
      );
    const escape = { kind: "viewEscape", frameId };
    frame.focus();
    send(escape);
    expect(onClose).not.toHaveBeenCalled();
    send(stop);
    send(frameId, [port]);
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(port.postMessage).toHaveBeenCalledWith({
      ok: true,
      result: {
        kind: "session",
        value: {
          ...viewFixture.target,
          capabilities: { rts: false, dtr: true },
        },
      },
    });
    expect(session.capabilities.driverRs485).toBe(driverRs485);
    const signal = read.mock.calls[0]![5];
    screen.getByRole("combobox").focus();
    expect(frame).not.toHaveFocus();
    send(escape);
    frame.focus();
    expect(frame).toHaveFocus();
    send(escape, [], window);
    send(escape, [], source, location.origin);
    send({ ...escape, frameId: "previous" });
    expect(onClose).not.toHaveBeenCalled();
    if (feed === "derived") send(escape);
    send(stop, [], window);
    send({ ...stop, frameId: "stale" });
    expect(signal.aborted).toBe(false);
    send(stop);
    send(stop);
    expect(signal.aborted).toBe(true);
    expect(port.close).toHaveBeenCalledOnce();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(frame.isConnected).toBe(true);
    if (feed !== "derived") send(escape);
    expect(onClose).toHaveBeenCalledOnce();
    const index = intervals.mock.calls.findIndex(
      ([, period]) => period === 1000,
    );
    expect(index >= 0).toBe(legacy);
    if (legacy) {
      const check = intervals.mock.calls[index]![0];
      if (typeof check !== "function") throw new Error("Missing scale check");
      Object.defineProperty(frame, "clientWidth", { value: 760 });
      vi.stubGlobal("devicePixelRatio", 2);
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
        frames.push(callback),
      );
      check();
      frames.shift()!(0);
      expect(frame.style.maxWidth).toBe("759px");
      frames.shift()!(16);
      expect(frame.style.maxWidth).toBe("");
      check();
      expect(frames).toHaveLength(0);
    }
    main.abort();
    if (legacy)
      expect(clear).toHaveBeenCalledWith(intervals.mock.results[index]!.value);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(frame.isConnected).toBe(false);
    unmount();
    expect(port.close).toHaveBeenCalledOnce();
    expect(frame.isConnected).toBe(false);
  },
);
