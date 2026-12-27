import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { CommandsProvider } from "@/providers/commands";
import { toast } from "sonner";
import * as native from "@/lib/tauri";
import { DesktopSettings } from "./desktop-settings";
const update = vi.hoisted(() => vi.fn());
const preferences = vi.hoisted(() => ({ runInBackground: false }));
vi.mock("@/lib/tauri", () => ({
  isTauri: vi.fn(() => true),
  getDesktopStatus: vi.fn(),
  getAutostartEnabled: vi.fn(),
  setAutostartEnabled: vi.fn(),
  minimizeWindow: vi.fn(),
  closeWindow: vi.fn(),
  quitApp: vi.fn(),
  onWindowResized: vi.fn(async () => () => {}),
  isWindowMaximized: vi.fn(async () => false),
  isWindowFullscreen: vi.fn(async () => false),
  openOtherWindow: vi.fn(),
  recoverMainWindow: vi.fn(),
  sendSystemNotification: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ language: "en", t: createTranslator(en) }) };
});
vi.mock("@/providers/settings", () => ({
  useSettings: () => ({ settings: preferences, update }),
}));
vi.mock("@/components/settings-persistence", () => ({
  SettingsPersistence: () => null,
}));
vi.mock("sonner", () => ({
  toast: {
    dismiss: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));
function renderWindowControls() {
  return render(
    <MemoryRouter>
      <CommandsProvider>
        <DesktopSettings />
      </CommandsProvider>
    </MemoryRouter>,
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
describe("desktop controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(native.isTauri).mockReturnValue(true);
    preferences.runInBackground = false;
    vi.mocked(native.getDesktopStatus).mockResolvedValue({
      autostartSupported: true,
      notificationSound: "Default",
      trayAvailable: true,
      secondaryOpen: false,
      runInBackground: false,
    });
    vi.mocked(native.getAutostartEnabled).mockResolvedValue(false);
  });
  afterEach(cleanup);
  it("keeps native autostart state after failure and allows a successful retry", async () => {
    vi.mocked(native.setAutostartEnabled).mockRejectedValueOnce({
      code: "AUTOSTART_ERROR",
    });
    render(<DesktopSettings />);
    const toggle = screen.getByRole("switch", { name: "Launch at login" });
    await waitFor(() => expect(toggle).toBeEnabled());
    fireEvent.click(toggle);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toggle).toHaveAttribute("aria-checked", "false");
    vi.mocked(native.setAutostartEnabled).mockResolvedValueOnce(true);
    vi.mocked(native.getAutostartEnabled).mockResolvedValue(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(native.setAutostartEnabled).toHaveBeenCalledTimes(2);
  });
  it("keeps the tray available during a slow autostart read and uses the confirmed value", async () => {
    const read = deferred<boolean>();
    vi.mocked(native.getAutostartEnabled).mockReturnValueOnce(read.promise);
    vi.mocked(native.setAutostartEnabled).mockResolvedValueOnce(false);
    render(<DesktopSettings />);
    const launch = screen.getByRole("switch", { name: "Launch at login" });
    const tray = screen.getByRole("switch", {
      name: "Run in background after closing",
    });
    await waitFor(() => expect(tray).toBeEnabled());
    expect(launch).toBeDisabled();
    fireEvent.click(tray);
    expect(update).toHaveBeenCalledWith({ runInBackground: true });
    await act(async () => read.resolve(false));
    fireEvent.click(launch);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledOnce());
    expect(launch).not.toBeChecked();
    expect(native.getAutostartEnabled).toHaveBeenCalledOnce();
    expect(native.getDesktopStatus).toHaveBeenCalledOnce();
  });

  it("does not notify or refresh after leaving while an autostart change fails", async () => {
    const request = deferred<boolean>();
    vi.mocked(native.setAutostartEnabled).mockReturnValueOnce(request.promise);
    const view = render(<DesktopSettings />);
    const launch = screen.getByRole("switch", { name: "Launch at login" });
    await waitFor(() => expect(launch).toBeEnabled());
    fireEvent.click(launch);
    expect(native.setAutostartEnabled).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => request.reject({ code: "AUTOSTART_ERROR" }));
    expect(toast.error).not.toHaveBeenCalled();
    expect(native.getAutostartEnabled).toHaveBeenCalledOnce();
  });

  it("only requests a test notification on explicit action and permits retry after denial", async () => {
    const send = vi.mocked(native.sendSystemNotification);
    const result = deferred<boolean>();
    send.mockReturnValueOnce(result.promise).mockResolvedValueOnce(true);
    renderWindowControls();
    const button = screen.getByRole("button", {
      name: "Send test notification",
    });
    await waitFor(() =>
      expect(
        screen.getByRole("switch", { name: "Launch at login" }),
      ).toBeEnabled(),
    );
    expect(send).not.toHaveBeenCalled();
    button.focus();
    for (const key of ["Enter", " "]) {
      for (const mark of [
        { repeat: true },
        { isComposing: true },
        { keyCode: 229 },
      ])
        expect(fireEvent.keyDown(button, { key, ...mark })).toBe(false);
      expect(fireEvent.keyDown(button, { key })).toBe(true);
    }
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      "Serial Workbench",
      "This is a test notification.",
      { sound: "Default", signal: expect.any(AbortSignal) },
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Open other window" }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole("switch", { name: "Launch at login" }),
    ).toBeEnabled();
    await act(async () => result.resolve(false));
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("Allow notifications"),
      { id: "desktop-notification-test" },
    );
    expect(toast.info).not.toHaveBeenCalled();
    expect(button).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(button);
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        expect.stringContaining("Test notification requested"),
        { id: "desktop-notification-test" },
      ),
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(update).not.toHaveBeenCalled();
  });
  it("does not send if the desktop sound arrives after leaving settings", async () => {
    const pending =
      deferred<Awaited<ReturnType<typeof native.getDesktopStatus>>>();
    vi.mocked(native.getDesktopStatus).mockReturnValue(pending.promise);
    const view = render(<DesktopSettings />);
    fireEvent.click(
      screen.getByRole("button", { name: "Send test notification" }),
    );
    view.unmount();
    await act(async () =>
      pending.resolve({
        notificationSound: "NSUserNotificationDefaultSoundName",
        trayAvailable: true,
        secondaryOpen: false,
        autostartSupported: false,
        runInBackground: false,
      }),
    );
    expect(native.sendSystemNotification).not.toHaveBeenCalled();
  });
  it("reports a notification error but ignores the result of a retry after navigation", async () => {
    const result = deferred<boolean>();
    const send = vi.mocked(native.sendSystemNotification);
    send
      .mockRejectedValueOnce(new Error("private detail"))
      .mockReturnValueOnce(result.promise);
    const view = render(<DesktopSettings />);
    const button = screen.getByRole("button", {
      name: "Send test notification",
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(
        "Test notification failed. Check system notification settings and try again.",
        { id: "desktop-notification-test" },
      ),
    );
    fireEvent.click(button);
    expect(send).toHaveBeenCalledTimes(2);
    const signal = send.mock.calls[1]?.[2]?.signal;
    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => result.resolve(true));
    expect(toast.info).not.toHaveBeenCalled();
  });
  it("keeps recovery independent, reports failure once and retries without reloading preferences", async () => {
    const recovery = deferred<void>();
    vi.mocked(native.recoverMainWindow)
      .mockReturnValueOnce(recovery.promise)
      .mockResolvedValueOnce(undefined);
    renderWindowControls();
    const login = screen.getByRole("switch", { name: "Launch at login" });
    await waitFor(() => expect(login).toBeEnabled());
    const recover = screen.getByRole("button", {
      name: "Move main window to primary display",
    });
    recover.focus();
    fireEvent.click(recover);
    fireEvent.click(recover);
    expect(native.recoverMainWindow).toHaveBeenCalledOnce();
    expect(recover).toHaveFocus();
    expect(recover).toHaveAttribute("aria-busy", "true");
    expect(login).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Open other window" }),
    ).toBeEnabled();
    await act(async () =>
      recovery.reject({
        code: "WINDOW_ERROR",
        message: "private",
        retryable: true,
      }),
    );
    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith(
      "Could not move the main window to the primary display. Try again.",
      { id: "recover-main-window" },
    );
    expect(recover).toHaveAttribute("aria-busy", "false");
    await act(async () => {
      fireEvent.click(recover);
    });
    expect(native.recoverMainWindow).toHaveBeenCalledTimes(2);
    expect(toast.dismiss).toHaveBeenCalledWith("recover-main-window");
    expect(native.getDesktopStatus).toHaveBeenCalledOnce();
    expect(native.getAutostartEnabled).toHaveBeenCalledOnce();
  });
  it("deduplicates opening windows and suppresses late notifications after the command provider closes", async () => {
    const opening = deferred<void>();
    vi.mocked(native.openOtherWindow).mockReturnValueOnce(opening.promise);
    const view = renderWindowControls();
    const button = screen.getByRole("button", { name: "Open other window" });
    await waitFor(() => expect(button).toBeEnabled());
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(native.openOtherWindow).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => opening.reject(new Error("closed")));
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
  it("disables background and autostart choices that the native host cannot support", async () => {
    vi.mocked(native.getDesktopStatus).mockResolvedValue({
      autostartSupported: false,
      notificationSound: "Default",
      trayAvailable: false,
      secondaryOpen: false,
      runInBackground: false,
    });
    render(<DesktopSettings />);
    await waitFor(() => expect(native.getDesktopStatus).toHaveBeenCalled());
    expect(
      screen.getByRole("switch", { name: "Launch at login" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("switch", {
        name: "Run in background after closing",
      }),
    ).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
    expect(native.getAutostartEnabled).not.toHaveBeenCalled();
  });
  it("keeps a saved background choice reversible while the tray is unavailable", async () => {
    preferences.runInBackground = true;
    vi.mocked(native.getDesktopStatus).mockResolvedValue({
      autostartSupported: true,
      notificationSound: "Default",
      secondaryOpen: false,
      trayAvailable: false,
      runInBackground: true,
    });
    render(<DesktopSettings />);
    const toggle = screen.getByRole("switch", {
      name: "Run in background after closing",
    });
    await waitFor(() =>
      expect(toggle).toHaveAccessibleDescription(/system tray is unavailable/i),
    );
    expect(toggle).toBeChecked();
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(update).toHaveBeenCalledWith({ runInBackground: false });
  });
  it("does not expose inactive desktop controls or infer their value from browser storage", () => {
    vi.mocked(native.isTauri).mockReturnValue(false);
    preferences.runInBackground = true;
    render(<DesktopSettings />);
    expect(
      screen.getByText(/Your browser manages window size and position/),
    ).toBeVisible();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByText("Run in background after closing"));
    fireEvent.click(screen.getByText("Multiple windows"));
    expect(native.sendSystemNotification).not.toHaveBeenCalled();
    expect(native.getDesktopStatus).not.toHaveBeenCalled();
    expect(native.setAutostartEnabled).not.toHaveBeenCalled();
    expect(native.openOtherWindow).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
  it("updates the shared background preference when a tray is available", async () => {
    render(<DesktopSettings />);
    const background = screen.getByRole("switch", {
      name: "Run in background after closing",
    });
    await waitFor(() => expect(background).toBeEnabled());
    fireEvent.click(background);
    expect(update).toHaveBeenCalledWith({ runInBackground: true });
  });
});
