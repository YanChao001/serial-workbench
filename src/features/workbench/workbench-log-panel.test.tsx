import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  SettingsContext,
  type SettingsContextValue,
} from "@/providers/settings-context";
import { DEFAULT_SETTINGS } from "@/lib/settings-model";
import { I18nContext } from "@/providers/i18n-context";
import { createTranslator } from "@/i18n/translate";
import { en } from "@/i18n/en";
import { clearUserLog, getUserLog, recordUserLog } from "@/lib/user-log";
import { copyText } from "@/lib/clipboard";
import { WorkbenchLogPanel } from "./workbench-log-panel";
vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));
afterEach(() => {
  cleanup();
  clearUserLog();
});

it("keeps retry in the current module's log details after the transient notification is gone", async () => {
  recordUserLog(
    {
      module: "serial",
      level: "error",
      message: "Parameters were not saved",
      code: "STORAGE_UNAVAILABLE",
    },
    "serial-save",
  );
  const settings: SettingsContextValue = {
    settings: DEFAULT_SETTINGS,
    update: vi.fn(),
    reset: vi.fn(),
    persistence: "error",
    persistenceError: "STORAGE_UNAVAILABLE",
    persistenceScope: "serial",
    retrySave: vi.fn(),
  };
  const content = (current: SettingsContextValue) => (
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <SettingsContext value={current}>
        <WorkbenchLogPanel />
      </SettingsContext>
    </I18nContext>
  );
  const view = render(content(settings));
  fireEvent.click(screen.getByRole("button", { name: en["common.details"] }));
  const retry = await screen.findByRole("button", { name: en["common.retry"] });
  fireEvent.click(retry);
  expect(settings.retrySave).toHaveBeenCalledOnce();
  view.rerender(
    content({ ...settings, persistence: "saved", persistenceError: null }),
  );
  expect(screen.queryByRole("button", { name: en["common.retry"] })).toBeNull();
});

it("keeps hidden entries and newly arrived faults when clearing a filtered snapshot", async () => {
  const fault = {
    module: "serial",
    level: "error",
    message: "Port busy",
    code: "PORT_BUSY",
    context: "COM14",
  } as const;
  const other = {
    module: "settings",
    level: "warning",
    message: "Preferences unavailable",
  } as const;
  recordUserLog(fault);
  recordUserLog(other);
  render(
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <WorkbenchLogPanel />
    </I18nContext>,
  );
  const filter = screen.getByRole("combobox", { name: en["logs.module"] });
  fireEvent.keyDown(filter, { key: "ArrowDown" });
  const choice = await screen.findByRole("option", { name: "Serial port" });
  fireEvent.click(choice);
  await waitFor(() => expect(filter).toHaveFocus());
  expect(screen.queryByText(other.message)).toBeNull();
  const clear = screen.getByRole("button", { name: /Clear/ });
  fireEvent.click(clear);
  expect(getUserLog()).toHaveLength(2);
  const confirm = await screen.findByRole("button", { name: "Clear 1" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: en["common.cancel"] }),
    ).toHaveFocus(),
  );
  act(() => recordUserLog({ ...fault, context: "COM15" }));
  expect(confirm).toBeInTheDocument();
  fireEvent.click(confirm);
  expect(
    getUserLog().map(({ message, context }) => context ?? message),
  ).toEqual(["COM15", other.message]);
});

it("retains a repeated entry that changed during the clear confirmation", async () => {
  const fault = { module: "serial", level: "error", message: "Busy" } as const;
  recordUserLog(fault);
  render(
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <WorkbenchLogPanel />
    </I18nContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: en["logs.clear"] }));
  const confirm = await screen.findByRole("button", { name: "Clear 1" });
  act(() => recordUserLog(fault));
  fireEvent.click(confirm);
  expect(getUserLog()).toMatchObject([{ message: "Busy", count: 2 }]);
});

it("can retry a failed details copy without updating feedback for later occurrences", async () => {
  const entry = {
    module: "connection",
    level: "error",
    message: "Offline",
  } as const;
  recordUserLog(entry);
  render(
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <WorkbenchLogPanel />
    </I18nContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: en["common.details"] }));
  const copy = await screen.findByRole("button", { name: en["logs.copy"] });
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(copyText)
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockReturnValueOnce(pending);
  fireEvent.click(copy);
  await screen.findByText(en["workbench.copyFailed"]);
  fireEvent.click(copy);
  fireEvent.click(copy);
  expect(copyText).toHaveBeenCalledTimes(2);
  act(() => recordUserLog(entry));
  await act(async () => finish());
  expect(screen.queryByText(en["common.copied"])).toBeNull();
  expect(
    screen.getByRole("textbox", { name: en["logs.details"] }),
  ).toHaveProperty("value", expect.stringContaining("Occurrences: 2"));
});

it("keeps module, local time and repeated fault counts readable while codes stay in copyable details", async () => {
  const fault = {
    module: "serial",
    level: "error",
    message: "Cannot open port",
    code: "ACCESS_DENIED",
    context: "COM14",
  } as const;
  recordUserLog(fault, "first");
  recordUserLog(fault, "second");
  render(
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <WorkbenchLogPanel />
    </I18nContext>,
  );
  const log = screen.getByRole("log");
  expect(within(log).getByText("Serial port")).toBeVisible();
  expect(within(log).getByLabelText("Occurrences")).toHaveTextContent("×2");
  expect(log).not.toHaveTextContent("ACCESS_DENIED");
  fireEvent.click(
    within(log).getByRole("button", { name: en["common.details"] }),
  );
  const details = await screen.findByRole("textbox", { name: "Log details" });
  expect(details).toHaveProperty(
    "value",
    expect.stringContaining("Error code: ACCESS_DENIED"),
  );
  expect(details).toHaveProperty(
    "value",
    expect.stringContaining("Occurrences: 2"),
  );
  fireEvent.keyDown(details, { key: "Escape" });
  fireEvent.click(
    screen.getByRole("button", { name: "Clear this window’s log" }),
  );
  expect(getUserLog()).toHaveLength(1);
  const confirm = await screen.findByRole("button", { name: "Clear 1" });
  fireEvent.click(confirm);
  expect(getUserLog()).toHaveLength(0);
});
