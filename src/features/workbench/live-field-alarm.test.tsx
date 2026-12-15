import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { DEFAULT_SETTINGS } from "@/lib/settings-model";
import { SettingsContext } from "@/providers/settings-context";
import { presentBackgroundRuleAlert } from "@/lib/tauri";
import { useLiveFieldAlarm } from "./live-field-alarm";
import type { AlarmSnapshot } from "./live-field-chart-model";

vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  presentBackgroundRuleAlert: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function fixture(background: boolean) {
  const owner = new AbortController();
  let publish: ((snapshot: AlarmSnapshot) => void) | undefined;
  function Panel() {
    const [running, setRunning] = useState(false);
    const alarm = useLiveFieldAlarm(["voltage"], running, [
      { id: "voltage", unit: "V" },
    ]);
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
  fireEvent.change(screen.getByRole("spinbutton", { name: "High threshold" }), {
    target: { value: "10" },
  });
  expect(start).toBeEnabled();
  return {
    start,
    owner,
    setBackground: (enabled: boolean) => rerender(panel(enabled)),
    send(total: number, active: boolean) {
      act(() =>
        publish?.({
          active,
          total,
          events: [
            {
              index: total,
              active,
              value: active ? 12 : 7,
              eventStart: "2",
              eventEnd: "3",
              byteStart: "10",
              byteEnd: "12",
            },
          ],
        }),
      );
    },
  };
}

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
it("stops tray requests when background mode is disabled during monitoring", async () => {
  const { start, send, setBackground } = fixture(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Tray notification/ }));
  fireEvent.click(start);
  setBackground(false);
  vi.mocked(presentBackgroundRuleAlert).mockResolvedValueOnce(true);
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
  let resolve!: (value: boolean) => void;
  const reply = new Promise<boolean>((done) => {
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
    resolve(true);
    await reply;
  });
  expect(
    screen.queryByText("System notification requested."),
  ).not.toBeInTheDocument();
  send(4, false);
  expect(screen.getByRole("listitem")).toHaveTextContent("Frame 4");
});

it("attaches the submission result to the triggering sample and limits repeat requests", async () => {
  vi.mocked(presentBackgroundRuleAlert).mockResolvedValue(true);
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
