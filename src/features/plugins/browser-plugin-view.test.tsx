import { HostRequestError } from "@serial-workbench/host-client";
import { defaults } from "@serial-workbench/contracts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
import { pluginViewTitles } from "./plugin-card";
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
  titles: pluginViewTitles("swb.fixture", title),
  viewId: "fixture",
};

function startInEnglish() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      formatVersion: "0.1",
      value: { ...defaults.settings, language: "en" },
    }),
  );
}

it.each([
  ["NOT_FOUND", "plugins.viewExpired", true],
  ["CATALOG_CHANGED", "plugins.viewExpired", true],
  ["UNSUPPORTED_CAPABILITY", "plugins.viewExpired", true],
  ["PERMISSION_DENIED", "plugins.viewDenied", false],
] as const)(
  "returns %s to details without retrying a stale receipt",
  async (code, message, retired) => {
    startInEnglish();
    const forgetFeed = vi.fn();
    const openViewConnection = vi.fn().mockRejectedValue(
      new HostRequestError({
        code,
        message: "private detail",
        retryable: true,
      }),
    );
    const connection = {
      browser: { closed: new AbortController().signal, openViewConnection },
    };
    render(
      <SettingsProvider>
        <I18nProvider>
          <BrowserPluginView
            connection={connection as unknown as HostConnection}
            view={{ ...viewFixture, forgetFeed }}
            onClose={vi.fn()}
          />
        </I18nProvider>
      </SettingsProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(en[message]);
    expect(screen.getByRole("dialog")).not.toHaveTextContent("private detail");
    expect(
      screen.queryByRole("button", { name: en["plugins.reloadView"] }),
    ).toBeNull();
    expect(forgetFeed).toHaveBeenCalledTimes(retired ? 1 : 0);
    expect(openViewConnection).toHaveBeenCalledOnce();
  },
);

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
                opener: { current: event.currentTarget },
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

  startInEnglish();
  const user = userEvent.setup();
  render(<Fixture />);
  const open = screen.getByRole("button", { name: "View fixture" });
  await user.click(open);
  expect(screen.getByRole("dialog", { name: title })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    en["plugins.viewConnecting"],
  );
  expect(openViewConnection).toHaveBeenCalledTimes(1);

  await user.click(
    screen.getByRole("combobox", { name: en["common.language"] }),
  );
  await user.click(screen.getByRole("option", { name: "简体中文" }));
  expect(screen.getByRole("status")).toHaveTextContent(
    zhCN["plugins.viewConnecting"],
  );
  expect(screen.getByRole("dialog", { name: title })).toBeVisible();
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
    startInEnglish();
    const user = userEvent.setup();
    const switching = feed === "derived" && !legacy;
    const titles = pluginViewTitles(packageId, title);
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
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const subscribe = vi.fn(async () => {
      if (switching) await gate;
      return unsubscribe;
    });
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
      onCatalogChanged: subscribe,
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
            view={{ ...viewFixture, packageId, titles }}
            connection={connection as unknown as HostConnection}
            onClose={onClose}
          />
        </I18nProvider>
      </SettingsProvider>,
    );
    if (switching) {
      await waitFor(() => expect(subscribe).toHaveBeenCalledOnce());
      await user.click(screen.getByRole("combobox"));
      await user.click(screen.getByRole("option", { name: "简体中文" }));
      expect(screen.getByRole("dialog", { name: "电压图表" })).toBeVisible();
      expect(document.querySelector("iframe")).toBeNull();
      resume();
    }
    const frame = await waitFor(() => {
      const element = document.querySelector("iframe");
      if (!element) throw new Error("Plugin frame has not mounted");
      expect(element.title).toBe(switching ? "电压图表" : title);
      return element;
    });
    if (switching) expect(new URL(frame.src).hash.split(".")[1]).toBe("zh-CN");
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
    send(switching ? { frameId, localeUpdates: true } : frameId, [port]);
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    if (legacy)
      expect(
        await screen.findByText(en["plugins.chartPrecision"]),
      ).toBeVisible();
    else expect(screen.queryByText(en["plugins.chartPrecision"])).toBeNull();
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
    if (switching) {
      expect(port.postMessage).toHaveBeenLastCalledWith({
        kind: "viewLocale",
        locale: "zh-CN",
      });
      const originalUrl = frame.src;
      await user.click(screen.getByRole("combobox"));
      await user.click(screen.getByRole("option", { name: "English" }));
      expect(screen.getByRole("dialog", { name: title })).toBeVisible();
      expect(document.querySelector("iframe")).toBe(frame);
      expect(frame.title).toBe(title);
      expect(frame.src).toBe(originalUrl);
      expect(screen.getByRole("combobox")).toHaveFocus();
      expect(port.postMessage).toHaveBeenLastCalledWith({
        kind: "viewLocale",
        locale: "en",
      });
      expect(subscribe).toHaveBeenCalledOnce();
      expect(read).toHaveBeenCalledOnce();
      expect(signal.aborted).toBe(false);
    }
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
    act(() => main.abort());
    expect(screen.getByRole("alert")).toHaveTextContent(
      en["plugins.viewDisconnected"],
    );
    expect(
      screen.queryByRole("button", { name: en["plugins.reloadView"] }),
    ).toBeNull();
    if (legacy)
      expect(clear).toHaveBeenCalledWith(intervals.mock.results[index]!.value);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(frame.isConnected).toBe(false);
    unmount();
    expect(port.close).toHaveBeenCalledOnce();
    expect(frame.isConnected).toBe(false);
  },
);
