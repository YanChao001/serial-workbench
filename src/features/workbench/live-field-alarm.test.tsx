import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { en } from "@/i18n/en";
import { DEFAULT_SETTINGS } from "@/lib/settings-model";
import { SettingsContext } from "@/providers/settings-context";
import {
  getDesktopStatus,
  sendSystemNotification,
  isTauri,
  presentBackgroundRuleAlert,
  type BackgroundAlertResult,
  saveTextExport,
} from "@/lib/tauri";
import { useSessionAnnouncement } from "./use-session-announcement";
import { useLiveFieldAlarm } from "./live-field-alarm";
import type { AlarmSnapshot } from "./live-field-chart-model";

vi.mock("@/lib/tauri", () => ({
  getDesktopStatus: vi.fn(),
  sendSystemNotification: vi.fn(),
  isTauri: vi.fn(() => true),
  presentBackgroundRuleAlert: vi.fn(),
  saveTextExport: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});
afterEach(() => {
  cleanup();
  vi.mocked(isTauri).mockReset();
  vi.mocked(presentBackgroundRuleAlert).mockReset();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("switches the limit and recovery hint together and locks direction while sampling", () => {
  const { start } = fixture(false);
  const below = screen.getByRole("checkbox", { name: "Alarm on low values" });
  fireEvent.click(below);
  expect(
    screen.getByRole("spinbutton", { name: "Low threshold (V)" }),
  ).toHaveValue(10);
  expect(screen.getByText(/Trigger at or below/)).toBeVisible();
  fireEvent.click(start);
  expect(below).toBeDisabled();
});

it("previews the recovery comparison in channel units without rounding past the boundary", () => {
  fixture(false);
  const limit = screen.getByRole("spinbutton", { name: "High threshold (V)" });
  const hysteresis = screen.getByRole("spinbutton", { name: "Hysteresis (V)" });
  const fill = (input: HTMLElement, value: string) =>
    fireEvent.change(input, { target: { value } });
  fill(limit, "0.3");
  expect(screen.getByText(/Recovery < 0\.3 V/)).toBeVisible();
  fill(hysteresis, "0.1");
  expect(screen.getByText(/Recovery ≤ 0\.2 V/)).toBeVisible();
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Alarm on low values" }),
  );
  expect(screen.getByText(/Recovery ≥ 0\.4 V/)).toBeVisible();
  fill(limit, "3e-7");
  fill(hysteresis, "1e-7");
  expect(screen.getByText(/Recovery ≥ 4e-7 V/)).toBeVisible();
  fill(hysteresis, "");
  expect(screen.queryByText(/Recovery ≥/)).toBeNull();
});

function pendingReply<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function fixture(background: boolean) {
  let fields = ["voltage", "current"];
  const owner = new AbortController();
  let publish: ((snapshot: AlarmSnapshot) => void) | undefined;
  let retained: AlarmSnapshot["events"] = [];
  function Panel() {
    const [running, setRunning] = useState(false);
    const alarm = useLiveFieldAlarm(
      fields,
      running,
      [{ id: "voltage", unit: "V" }],
      useSessionAnnouncement(),
    );
    return (
      <>
        {alarm.controls}
        <button
          disabled={alarm.invalid}
          onClick={() => {
            publish = alarm.observe(owner.signal);
            setRunning(true);
          }}
        >
          Start
        </button>
        <button
          onClick={() => {
            alarm.retainOnStop();
            owner.abort();
            setRunning(false);
          }}
        >
          Stop
        </button>
        {alarm.log(0, 10, vi.fn())}
      </>
    );
  }
  const panel = (backgroundEnabled: boolean) => (
    <SettingsContext.Provider
      value={{
        settings: { ...DEFAULT_SETTINGS, runInBackground: backgroundEnabled },
        update: vi.fn(),
        reset: async () => {},
        retrySave: vi.fn(),
        persistence: "saved",
        persistenceError: null,
      }}
    >
      <Panel />
    </SettingsContext.Provider>
  );
  const { rerender } = render(panel(background));
  fireEvent.click(screen.getByRole("checkbox", { name: "Threshold alarm" }));
  const start = screen.getByRole("button", { name: "Start" });
  expect(start).toBeDisabled();
  fireEvent.change(
    screen.getByRole("spinbutton", { name: "High threshold (V)" }),
    {
      target: { value: "10" },
    },
  );
  expect(start).toBeEnabled();
  return {
    start,
    owner,
    setFields(next: string[]) {
      fields = next;
      rerender(panel(background));
    },
    setBackground: (enabled: boolean) => rerender(panel(enabled)),
    send(total: number, active: boolean, keepHistory = false, defer = false) {
      retained = [
        {
          source: {
            hostId: "host",
            instanceEpoch: "1",
            sessionId: "session",
            sessionEpoch: "2",
            configurationRevision: "1",
            eventSeq: "2",
            time: {
              clockId: "clock",
              sourceMonoNs: "5",
              receivedWallTime: "2026-12-01T00:00:00Z",
              precision: {
                source: "host_read",
                resolutionNs: "1",
                syncMethod: "none",
              },
            },
          },
          index: total,
          active,
          value: active ? 12 : 7,
          eventStart: "2",
          eventEnd: "3",
          byteStart: "10",
          byteEnd: "12",
        },
        ...(keepHistory ? retained : []),
      ];
      if (!defer) act(() => publish?.({ active, total, events: retained }));
    },
  };
}

it("keeps a threshold bound to its original channel across removal and reordering", () => {
  const panel = fixture(false);
  const field = screen.getByRole("combobox", { name: "Monitored field" });
  panel.setFields(["current"]);
  expect(panel.start).toBeDisabled();
  expect(field).toHaveAccessibleDescription(/voltage/);
  expect(field).not.toHaveTextContent("current");
  panel.setFields(["current", "voltage"]);
  expect(field).toHaveTextContent("voltage");
  expect(panel.start).toBeEnabled();
});

it("announces the first change in place and keeps hidden updates readable", () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const { start, send } = fixture(false);
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(start);
  send(1, true);
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveAttribute("aria-atomic", "true");
  expect(status).toHaveTextContent(/Alarm.*voltage 12 V/);
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  send(2, false, true);
  expect(status).toHaveAttribute("aria-live", "off");
  expect(status).toHaveTextContent(/Recovered.*voltage 7 V/);
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.getByRole("status")).toBe(status);
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it.each(["hide", "start", "timeout"] as const)(
  "disposes a waiting preview on %s and ignores late audio permission",
  async (reason) => {
    const ready = pendingReply<void>();
    const close = vi.fn().mockResolvedValue(undefined);
    const createOscillator = vi.fn();
    const resume = vi.fn(() => ready.promise);
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "suspended";
        close = close;
        createOscillator = createOscillator;
        async resume() {
          await resume();
          this.state = "running";
        }
      },
    );
    const { start, owner } = fixture(false);
    const preview = screen.getByRole("button", {
      name: en["workbench.alarm.preview"],
    });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    vi.useFakeTimers();
    try {
      fireEvent.click(preview);
      fireEvent.click(preview);
      expect(preview).toHaveAttribute("aria-busy", "true");
      expect(preview).toHaveAccessibleDescription(
        en["workbench.alarm.previewPending"],
      );
      expect(resume).toHaveBeenCalledTimes(1);
      if (reason === "hide") {
        hidden.mockReturnValue(true);
        fireEvent(document, new Event("visibilitychange"));
        fireEvent.click(preview);
        hidden.mockReturnValue(false);
      } else if (reason === "start") {
        fireEvent.click(start);
        expect(preview).not.toBeInTheDocument();
      } else {
        act(() => {
          vi.advanceTimersByTime(3000);
        });
        expect(
          screen.getByText(en["workbench.alarm.previewFailed"]),
        ).toBeVisible();
        expect(preview).toHaveAttribute("aria-disabled", "false");
      }
      expect(close).toHaveBeenCalledTimes(1);
      await act(async () => {
        ready.resolve(undefined);
        await ready.promise;
      });
      expect(createOscillator).not.toHaveBeenCalled();
      expect(resume).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole("checkbox", { name: /Play a tone/ }),
      ).not.toBeChecked();
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
      owner.abort();
    } finally {
      vi.useRealTimers();
    }
  },
);

it("keeps the alarm preference and threshold when a preview fails", () => {
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        throw new Error("unavailable");
      }
    },
  );
  const { start } = fixture(false);
  const sound = screen.getByRole("checkbox", { name: /Play a tone/ });
  fireEvent.click(sound);
  fireEvent.click(
    screen.getByRole("button", { name: en["workbench.alarm.preview"] }),
  );
  expect(screen.getByText(en["workbench.alarm.previewFailed"])).toBeVisible();
  expect(sound).toBeChecked();
  expect(start).toBeEnabled();
  expect(
    screen.getByRole("spinbutton", { name: "High threshold (V)" }),
  ).toHaveValue(10);
});

it("sounds only on new visible alarms, rate limits and releases audio on mute or stop", () => {
  const close = vi.fn().mockResolvedValue(undefined);
  const startTone = vi.fn();
  const stopTone = vi.fn();
  const open = vi.fn();
  class Audio {
    constructor() {
      open();
    }
    currentTime = 2;
    state = "running";
    close = close;
    createOscillator() {
      return {
        frequency: { value: 0 },
        connect: vi.fn(),
        start: startTone,
        stop: stopTone,
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
    }
  }
  vi.stubGlobal("AudioContext", Audio);
  const { start, owner, send } = fixture(false);
  const sound = screen.getByRole("checkbox", { name: /Play a tone/ });
  expect(sound).not.toBeChecked();
  fireEvent.click(start);
  send(1, true);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(sound);
  expect(startTone).not.toHaveBeenCalled();
  const clock = vi.spyOn(performance, "now").mockReturnValue(1);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  send(2, false);
  send(3, true);
  hidden.mockReturnValue(false);
  send(3, true);
  send(4, false);
  expect(startTone).not.toHaveBeenCalled();
  send(5, true);
  expect(startTone).toHaveBeenCalledWith(2);
  expect(stopTone).toHaveBeenCalledWith(2.16);
  send(6, false);
  send(7, true);
  expect(startTone).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(5001);
  send(8, false);
  send(9, true);
  expect(startTone).toHaveBeenCalledTimes(2);
  fireEvent.click(sound);
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent.click(sound);
  send(10, false);
  send(11, true);
  expect(startTone).toHaveBeenCalledTimes(2);
  owner.abort();
  send(12, true);
  expect(close).toHaveBeenCalledTimes(2);
  expect(startTone).toHaveBeenCalledTimes(2);
  expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
});

it("keeps recording after the audio device refuses to start", async () => {
  const close = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "suspended";
      close = close;
      resume() {
        return Promise.reject(new Error("unavailable"));
      }
    },
  );
  const { start, send, owner } = fixture(false);
  fireEvent.click(screen.getByRole("checkbox", { name: /Play a tone/ }));
  fireEvent.click(start);
  expect(
    await screen.findByText(en["workbench.alarm.soundUnavailable"]),
  ).toHaveAttribute("role", "status");
  send(1, true);
  expect(screen.getByRole("listitem")).toHaveTextContent(
    "Alarm · voltage 12 V",
  );
  owner.abort();
  expect(close).toHaveBeenCalledTimes(1);
});

it("keeps local transitions when background alerts are unavailable", () => {
  const { start, send } = fixture(false);
  expect(
    screen.getByRole("checkbox", { name: /Enable Run in background/ }),
  ).toBeDisabled();
  fireEvent.click(start);
  send(1, true);
  expect(screen.getByRole("listitem")).toHaveTextContent(
    "Alarm · voltage 12 V",
  );
  expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
});
it("reports a same-batch recovery without losing the triggering frame receipt", async () => {
  vi.mocked(presentBackgroundRuleAlert).mockResolvedValueOnce("submitted");
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(1, true, true, true);
  await act(async () => send(2, false, true));
  expect(presentBackgroundRuleAlert).toHaveBeenCalledExactlyOnceWith(
    "Recovered · voltage 7 V (Alarm 12 V)",
  );
  expect(
    screen.getByText("System notification requested.").closest("li"),
  ).toHaveTextContent("Frame 2");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it("switches tray alerts without restarting sampling, replaying events or resetting the cooldown", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(1);
  vi.mocked(presentBackgroundRuleAlert)
    .mockResolvedValueOnce("submitted")
    .mockResolvedValueOnce("submitted");
  const { start, send } = fixture(true);
  fireEvent.click(start);
  const tray = screen.getByRole("checkbox", { name: /Tray notification/ });
  expect(tray).toBeEnabled();
  expect(
    screen.getByRole("spinbutton", { name: "High threshold (V)" }),
  ).toBeDisabled();
  send(1, true);
  fireEvent.click(tray);
  expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
  send(2, false, true);
  await act(async () => send(3, true, true));
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  fireEvent.click(tray);
  fireEvent.click(tray);
  send(4, false, true);
  send(5, true, true);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  fireEvent.click(tray);
  clock.mockReturnValue(6000);
  send(6, false, true);
  send(7, true, true);
  fireEvent.click(tray);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  send(8, false, true);
  await act(async () => send(9, true, true));
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole("listitem")).toHaveLength(9);
});

it("retains an in-flight tray receipt across toggles and avoids a second request", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(1);
  let resolve!: (value: BackgroundAlertResult) => void;
  const reply = new Promise<BackgroundAlertResult>((done) => {
    resolve = done;
  });
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(reply);
  const { start, send } = fixture(true);
  const tray = screen.getByRole("checkbox", { name: /Tray notification/ });
  fireEvent.click(tray);
  fireEvent.click(start);
  send(1, true);
  fireEvent.click(tray);
  clock.mockReturnValue(6000);
  fireEvent.click(tray);
  send(2, false, true);
  send(3, true, true);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  fireEvent.click(tray);
  await act(async () => {
    resolve("submitted");
    await reply;
  });
  expect(
    screen.getByText("System notification requested.").closest("li"),
  ).toHaveTextContent("Frame 2");
});

it("stops tray requests when background mode is disabled during monitoring", async () => {
  const { start, send, setBackground } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  setBackground(false);
  vi.mocked(presentBackgroundRuleAlert).mockResolvedValueOnce("submitted");
  await act(async () => send(1, true));
  expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
  expect(screen.getByRole("listitem")).toHaveTextContent(
    "Alarm · voltage 12 V",
  );
  send(2, false);
  setBackground(true);
  expect(presentBackgroundRuleAlert).not.toHaveBeenCalled();
  await act(async () => send(3, true));
  expect(presentBackgroundRuleAlert).toHaveBeenCalledExactlyOnceWith(
    "Alarm · voltage 12 V",
  );
});
it("uses the sampled event for a single tray request, keeps logging and drops late results", async () => {
  let resolve!: (value: BackgroundAlertResult) => void;
  const reply = new Promise<BackgroundAlertResult>((done) => {
    resolve = done;
  });
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(reply);
  const { start, send, owner } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(1, true);
  send(1, true);
  send(2, false);
  send(3, true);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledExactlyOnceWith(
    "Alarm · voltage 12 V",
  );
  expect(screen.getByRole("button", { name: /Frame 4/ })).toBeEnabled();
  owner.abort();
  await act(async () => {
    resolve("submitted");
    await reply;
  });
  expect(
    screen.queryByText("System notification requested."),
  ).not.toBeInTheDocument();
  send(4, false);
  expect(screen.getByRole("listitem")).toHaveTextContent("Frame 4");
});

it("describes the same retained window that the alarm file exports", async () => {
  const { start, send } = fixture(false);
  fireEvent.click(start);
  send(1, true);
  const button = screen.getByRole("button", { name: "Export alarm events" });
  expect(button).toHaveAccessibleDescription(en["workbench.alarm.exportAll"]);
  send(5, true);
  send(6, false, true);
  expect(button).toHaveAccessibleDescription(/latest 2 events.*omitted: 4/);
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  await act(async () => {
    fireEvent.click(button);
  });
  const report: unknown = JSON.parse(
    vi.mocked(saveTextExport).mock.lastCall![1],
  );
  expect(report).toMatchObject({
    total: 6,
    dropped: 4,
    events: [{ index: 5 }, { index: 6 }],
  });
});

it("keeps the clicked event range when sampling continues during save or a later export is cancelled", async () => {
  const { start, send, owner } = fixture(false);
  fireEvent.click(start);
  send(5, true);
  send(6, false, true);
  let complete!: (name: string) => void;
  vi.mocked(saveTextExport).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  const button = screen.getByRole("button", { name: "Export alarm events" });
  fireEvent.click(button);
  expect(button).toBeDisabled();
  send(7, true, true);
  await act(async () => complete("alarm-events.json"));
  expect(button).toHaveAccessibleDescription(
    /Last save included 2 events through event #6.*snapshot: 1/,
  );
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toHaveAccessibleDescription(/through event #6/);
  vi.mocked(saveTextExport).mockResolvedValueOnce("alarm-events.json");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toHaveAccessibleDescription(/3 events through event #7/);
  expect(button).not.toHaveAccessibleDescription(/since that snapshot/);
  send(8, false, true);
  vi.mocked(saveTextExport).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  fireEvent.click(button);
  owner.abort();
  await act(async () => complete("alarm-events.json"));
  expect(button).toHaveAccessibleDescription(/through event #7/);
});

it("flags a changed tray receipt even when no new events arrive during save", async () => {
  const tray = pendingReply<BackgroundAlertResult>();
  const save = pendingReply<string>();
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(tray.promise);
  vi.mocked(saveTextExport).mockReturnValueOnce(save.promise);
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(1, true);
  send(2, false, true);
  const button = screen.getByRole("button", { name: "Export alarm events" });
  fireEvent.click(button);
  await act(async () => tray.resolve("permissionRequired"));
  await act(async () => save.resolve("alarm-events.json"));
  expect(JSON.parse(vi.mocked(saveTextExport).mock.lastCall![1])).toMatchObject(
    {
      events: [{ index: 1, trayNotification: "requesting" }, { index: 2 }],
    },
  );
  expect(button).toHaveAccessibleDescription(
    /notification status for frame 2 has changed/,
  );
  expect(button).not.toHaveAccessibleDescription(/New events/);
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toHaveAccessibleDescription(
    /notification status for frame 2 has changed/,
  );
  vi.mocked(saveTextExport).mockResolvedValueOnce("alarm-events.json");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(JSON.parse(vi.mocked(saveTextExport).mock.lastCall![1])).toMatchObject(
    {
      events: [
        {
          index: 1,
          trayNotification: "skipped",
          traySkipReason: "permissionRequired",
        },
        { index: 2 },
      ],
    },
  );
  expect(button).not.toHaveAccessibleDescription(/has changed/);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
});

it("distinguishes an expired pending receipt from new events lost between exports", async () => {
  const tray = pendingReply<BackgroundAlertResult>();
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(tray.promise);
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(5, true);
  const button = screen.getByRole("button", { name: "Export alarm events" });
  vi.mocked(saveTextExport).mockResolvedValueOnce("alarm-events.json");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).not.toHaveAccessibleDescription(
    /has changed|no longer available/,
  );
  send(6, false);
  expect(button).toHaveAccessibleDescription(/frame 6 is no longer available/);
  expect(button).not.toHaveAccessibleDescription(/expired before export/);
  await act(async () => tray.resolve("submitted"));
  send(9, true);
  expect(button).toHaveAccessibleDescription(
    /New events since that snapshot: 4.*3 expired before export/,
  );
  expect(button).not.toHaveAccessibleDescription(/has changed/);
  vi.mocked(saveTextExport).mockResolvedValueOnce("alarm-events.json");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).not.toHaveAccessibleDescription(
    /no longer available|expired before export/,
  );
  expect(button).toHaveAccessibleDescription(/omitted: 8/);
});

it("retains a stopped run independently of a pending live export and later edits", async () => {
  const { start, send, owner } = fixture(false);
  fireEvent.click(start);
  send(5, true);
  send(6, false, true);
  const button = screen.getByRole("button", { name: "Export alarm events" });
  const live = pendingReply<string>();
  vi.mocked(saveTextExport).mockReturnValueOnce(live.promise);
  fireEvent.click(button);
  send(7, true, true);
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(owner.signal.aborted).toBe(true);
  expect(screen.getByText(/High threshold 10 V/)).toBeVisible();
  expect(button).toBeEnabled();
  fireEvent.change(
    screen.getByRole("spinbutton", { name: "High threshold (V)" }),
    { target: { value: "42" } },
  );
  send(8, false, true);
  const saved = pendingReply<string>();
  vi.mocked(saveTextExport).mockReturnValueOnce(saved.promise);
  fireEvent.click(button);
  await act(async () => live.resolve("old.json"));
  expect(button).toBeDisabled();
  expect(button).not.toHaveAccessibleDescription(/Last save/);
  expect(JSON.parse(vi.mocked(saveTextExport).mock.lastCall![1])).toMatchObject(
    {
      field: "voltage",
      unit: "V",
      threshold: { high: 10 },
      total: 7,
      dropped: 4,
      events: [{ index: 5 }, { index: 6 }, { index: 7 }],
    },
  );
  await act(async () => saved.resolve("stopped.json"));
  expect(button).toHaveAccessibleDescription(/3 events through event #7/);
  fireEvent.click(screen.getByRole("button", { name: "Clear events" }));
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(button).not.toBeInTheDocument();
  expect(
    screen.getByRole("checkbox", { name: "Threshold alarm" }),
  ).toHaveFocus();
});

it("does not accept a late tray result or restore a cleared alarm export", async () => {
  const tray = pendingReply<BackgroundAlertResult>();
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(tray.promise);
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(1, true);
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await act(async () => tray.resolve("permissionRequired"));
  expect(
    screen.queryByRole("button", { name: en["desktop.testNotification"] }),
  ).toBeNull();
  expect(screen.getByText(en["workbench.alarm.unconfirmed"])).toBeVisible();
  const save = pendingReply<string>();
  vi.mocked(saveTextExport).mockReturnValueOnce(save.promise);
  fireEvent.click(screen.getByRole("button", { name: "Export alarm events" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear events" }));
  await act(async () => save.reject(new Error("stale failure")));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("region", { name: "Alarm events" })).toBeNull();
});

it("only acknowledges the browser download request", async () => {
  vi.mocked(isTauri).mockReturnValue(false);
  vi.mocked(saveTextExport).mockResolvedValueOnce("alarm-events.json");
  const { start, send } = fixture(false);
  fireEvent.click(start);
  send(1, true);
  send(2, false, true);
  const button = screen.getByRole("button", { name: "Export alarm events" });
  await act(async () => {
    fireEvent.click(button);
  });
  expect(button).toHaveAccessibleDescription(
    /Download requested for 2 events through event #2/,
  );
  expect(button).not.toHaveAccessibleDescription(/Last save/);
});

it("keeps a single permission check through alarm cooldown until a later submission succeeds", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(1);
  vi.mocked(presentBackgroundRuleAlert)
    .mockResolvedValueOnce("permissionRequired")
    .mockResolvedValueOnce("submitted");
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  await act(async () => send(1, true));
  const check = screen.getByRole("button", {
    name: en["desktop.testNotification"],
  });
  check.focus();
  await act(async () => send(2, false, true));
  await act(async () => send(3, true, true));
  expect(check).toHaveFocus();
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(5002);
  await act(async () => send(4, false, true));
  await act(async () => send(5, true, true));
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(2);
  expect(
    screen.queryByRole("button", { name: en["desktop.testNotification"] }),
  ).toBeNull();
  expect(
    screen.getByText(en["ruleTrigger.backgroundAlert.permissionRequired"]),
  ).toBeVisible();
});

it.each(["before", "after"])(
  "keeps the permission check when a reply arrives %s its alarm rolls out of history",
  async (timing) => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(1);
    const tray = pendingReply<BackgroundAlertResult>();
    vi.mocked(presentBackgroundRuleAlert)
      .mockReturnValueOnce(tray.promise)
      .mockResolvedValueOnce("submitted");
    const { start, send } = fixture(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Tray notification/ }),
    );
    fireEvent.click(start);
    send(1, true);
    const check = () =>
      screen.queryByRole("button", { name: en["desktop.testNotification"] });
    const permission = pendingReply<boolean>();
    if (timing === "before") {
      await act(async () => tray.resolve("permissionRequired"));
      vi.mocked(getDesktopStatus).mockResolvedValueOnce({
        autostartSupported: true,
        notificationSound: "Default",
        trayAvailable: true,
        secondaryOpen: false,
        runInBackground: true,
      });
      vi.mocked(sendSystemNotification).mockReturnValueOnce(permission.promise);
      const button = screen.getByRole("button", {
        name: en["desktop.testNotification"],
      });
      button.focus();
      await act(async () => {
        fireEvent.click(button);
      });
    }
    // 模拟下一批的 32 条变化，第一条已淘汰。
    for (let i = 2; i <= 33; i++) send(i, i % 2 === 1, i > 2, i < 33);
    if (timing === "after") {
      expect(check()).toBeNull();
      await act(async () => tray.resolve("permissionRequired"));
    }
    if (timing === "before") {
      const waiting = screen.getByRole("button", {
        name: en["desktop.notificationPending"],
      });
      expect(waiting).toHaveFocus();
      expect(waiting).toHaveAttribute("aria-busy", "true");
      expect(sendSystemNotification).toHaveBeenCalledTimes(1);
      expect(
        vi.mocked(sendSystemNotification).mock.calls[0]?.[2]?.signal?.aborted,
      ).toBe(false);
      await act(async () => permission.resolve(true));
      expect(check()).toHaveFocus();
    }
    expect(check()).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(32);
    expect(
      screen.queryByText(en["ruleTrigger.backgroundAlert.permissionRequired"]),
    ).toBeNull();
    expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(5002);
    send(34, false, false, true);
    await act(async () => send(35, true, true));
    expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(2);
    expect(check()).toBeNull();
  },
);

it("explains unsent tray alerts and preserves their reasons when a receipt arrives", async () => {
  vi.spyOn(performance, "now").mockReturnValue(1);
  let resolve!: (value: BackgroundAlertResult) => void;
  const reply = new Promise<BackgroundAlertResult>((done) => {
    resolve = done;
  });
  vi.mocked(presentBackgroundRuleAlert).mockReturnValueOnce(reply);
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  const { start, send } = fixture(true);
  fireEvent.click(start);
  send(1, true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  send(2, false, true, true);
  send(3, true, true, true);
  send(4, false, true, true);
  send(5, true, true);
  send(6, false, true);
  send(7, true, true);
  await act(async () => {
    resolve("submitted");
    await reply;
  });
  send(8, false, true);
  send(9, true, true);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent(en["workbench.alarm.cooldown"]);
  expect(rows[2]).toHaveTextContent(en["workbench.alarm.pending"]);
  expect(rows[4]).toHaveTextContent(
    en["ruleTrigger.backgroundAlert.submitted"],
  );
  expect(rows[6]).toHaveTextContent(en["workbench.alarm.coalesced"]);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Export alarm events" }),
    );
  });
  const report: {
    events: { trayNotification?: string; traySuppression?: string }[];
  } = JSON.parse(vi.mocked(saveTextExport).mock.lastCall![1]);
  expect(
    report.events.map(({ trayNotification, traySuppression }) => [
      trayNotification,
      traySuppression,
    ]),
  ).toEqual([
    [undefined, undefined],
    [undefined, undefined],
    [undefined, "coalesced"],
    [undefined, undefined],
    ["submitted", undefined],
    [undefined, undefined],
    [undefined, "pending"],
    [undefined, undefined],
    [undefined, "cooldown"],
  ]);
});

it.each([
  "backgroundDisabled",
  "windowVisible",
  "trayUnavailable",
  "permissionRequired",
] as const)(
  "explains a skipped notification and exports %s",
  async (reason) => {
    vi.mocked(presentBackgroundRuleAlert).mockResolvedValueOnce(reason);
    vi.mocked(saveTextExport).mockResolvedValueOnce(null);
    const { start, send } = fixture(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Tray notification/ }),
    );
    fireEvent.click(start);
    await act(async () => send(1, true));
    expect(screen.getByRole("listitem")).toHaveTextContent(
      en[`ruleTrigger.backgroundAlert.${reason}`],
    );
    expect(
      screen.queryAllByRole("button", { name: en["desktop.testNotification"] }),
    ).toHaveLength(reason === "permissionRequired" ? 1 : 0);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Export alarm events" }),
      );
    });
    expect(
      JSON.parse(vi.mocked(saveTextExport).mock.lastCall![1]),
    ).toMatchObject({
      events: [
        { index: 1, trayNotification: "skipped", traySkipReason: reason },
      ],
    });
  },
);

it("keeps separate tray outcomes on retained events and snapshots them in export order", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(1);
  vi.mocked(presentBackgroundRuleAlert)
    .mockResolvedValueOnce("submitted")
    .mockRejectedValueOnce(new Error("unavailable"));
  vi.mocked(saveTextExport).mockResolvedValueOnce(null);
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  await act(async () => send(1, true));
  send(2, false, true);
  clock.mockReturnValue(5001);
  await act(async () => send(3, true, true));
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent("System notification unavailable.");
  expect(rows[1]).not.toHaveTextContent("notification");
  expect(rows[2]).toHaveTextContent("System notification requested.");
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Export alarm events" }),
    );
  });
  const report = JSON.parse(vi.mocked(saveTextExport).mock.calls[0]![1]) as {
    events: { index: number; trayNotification?: string }[];
  };
  expect(
    report.events.map(({ index, trayNotification }) => [
      index,
      trayNotification,
    ]),
  ).toEqual([
    [1, "submitted"],
    [2, undefined],
    [3, "unavailable"],
  ]);
});

it("attaches the submission result to the triggering sample and limits repeat requests", async () => {
  vi.mocked(presentBackgroundRuleAlert).mockResolvedValue("submitted");
  const { start, send } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  send(1, true);
  expect(
    await screen.findByText("System notification requested."),
  ).toBeInTheDocument();
  send(2, false);
  send(3, true);
  expect(presentBackgroundRuleAlert).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("listitem")).toHaveTextContent("Frame 4");
  expect(
    screen.queryByText("System notification requested."),
  ).not.toBeInTheDocument();
});
