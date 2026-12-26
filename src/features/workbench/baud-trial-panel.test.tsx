import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { runBaudTrial, type BaudTrialAccess } from "./baud-trial";
import { BaudTrialPanel } from "./baud-trial-panel";
import { validTrialRates } from "./baud-trial-rates";
import { session } from "./test-fixtures";

vi.mock("./baud-trial", () => ({ runBaudTrial: vi.fn() }));
const run = vi.mocked(runBaudTrial);
afterEach(() => {
  cleanup();
  run.mockReset();
});

function fixture() {
  const onApply = vi.fn();
  const onBusy = vi.fn();
  const view = (
    disabled = false,
    configurationRevision = "1",
    dirty = false,
  ) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <BaudTrialPanel
        access={{} as BaudTrialAccess}
        session={{ ...session(), configurationRevision }}
        target={{
          kind: "session",
          hostId: "host",
          sessionId: "session",
          id: "session",
          sessionEpoch: "1",
        }}
        disabled={disabled}
        dirty={dirty}
        onApply={onApply}
        onBusy={onBusy}
      />
    </I18nContext.Provider>
  );
  const rendered = render(view());
  function start() {
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: en["baudTrial.start"] }),
    );
  }
  return { view, ...rendered, start, onApply, onBusy };
}

it("validates bounded unique baud rates", () => {
  expect(validTrialRates(["1", "4000000"])).toBe(true);
  for (const values of [
    ["1"],
    ["1", "1"],
    ["0", "1"],
    ["01", "2"],
    ["2", "1.5"],
    ["1", "4000001"],
    Array.from({ length: 9 }, (_, i) => String(i + 1)),
  ])
    expect(validTrialRates(values)).toBe(false);
});

it("requires fresh confirmation after edits and only fills a matching revision on request", async () => {
  run.mockResolvedValue({
    status: "detected",
    baud: "9600",
    configurationRevision: "2",
  });
  const { start, onApply, rerender, view } = fixture();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "9600，115200" },
  });
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: en["baudTrial.start"] }),
  ).toBeDisabled();
  start();
  await screen.findByText(en["baudTrial.stale"]);
  expect(run.mock.calls[0]?.[3]).toEqual(["9600", "115200"]);
  expect(screen.queryByText(en["baudTrial.apply"])).toBeNull();
  rerender(view(true, "2"));
  expect(screen.getByText(en["baudTrial.apply"])).toBeDisabled();
  rerender(view(false, "2"));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(en["baudTrial.apply"]));
  expect(onApply).toHaveBeenCalledWith("9600");
  rerender(view(false, "3"));
  expect(screen.queryByText(en["baudTrial.apply"])).toBeNull();
});

it("does not revive consent when the user resets a pending configuration draft", () => {
  const { view, rerender } = fixture();
  const checkbox = screen.getByRole("checkbox");
  fireEvent.click(checkbox);
  expect(checkbox).toBeChecked();
  rerender(view(false, "1", true));
  expect(screen.getByText(en["baudTrial.draft"])).toBeInTheDocument();
  expect(checkbox).toBeDisabled();
  expect(checkbox).not.toBeChecked();
  rerender(view());
  expect(checkbox).toBeEnabled();
  expect(checkbox).not.toBeChecked();
  expect(screen.getByText(en["baudTrial.start"])).toBeDisabled();
  expect(run).not.toHaveBeenCalled();
});

it("keeps stop available while the session is busy and waits for restoration", async () => {
  let finish!: () => void;
  run.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            status: "detected",
            baud: "9600",
            configurationRevision: "1",
          });
      }),
  );
  const { start, onBusy, rerender, view } = fixture();
  start();
  rerender(view(true));
  fireEvent.click(screen.getByText(en["baudTrial.stop"]));
  expect(run.mock.calls[0]?.[4].aborted).toBe(true);
  expect(screen.getByText(en["baudTrial.stopping"])).toBeInTheDocument();
  expect(onBusy).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(screen.getByText(en["baudTrial.stopped"])).toBeInTheDocument();
  expect(screen.queryByText(en["baudTrial.apply"])).toBeNull();
  expect(onBusy).toHaveBeenLastCalledWith(false);
});

it("aborts an active trial when leaving the panel", () => {
  run.mockImplementation(() => new Promise(() => {}));
  const { start, unmount } = fixture();
  start();
  unmount();
  expect(run.mock.calls[0]?.[4].aborted).toBe(true);
});

it("warns when the original settings could not be confirmed", async () => {
  run.mockRejectedValue({ code: "BAUD_TRIAL_RESTORE_FAILED" });
  fixture().start();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    en["baudTrial.restoreFailed"],
  );
  expect(screen.queryByText(en["baudTrial.apply"])).toBeNull();
});
