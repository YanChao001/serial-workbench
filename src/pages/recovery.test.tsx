import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { copyText } from "@/lib/clipboard";
import { enRecovery } from "@/i18n/en-recovery";
import * as native from "@/lib/tauri";
import Recovery from "./recovery";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  recoveryStatus: vi.fn(),
  stageRecovery: vi.fn(),
  relaunchApp: vi.fn(),
  getDiagnosticsReport: vi.fn(),
}));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return {
    useI18n: () => ({ language: "en", t: createTranslator(en) }),
  };
});

let status: native.RecoveryStatus;
function Destination() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output>
        {pathname}
        {search}
      </output>
      <button onClick={() => navigate(-1)}>Back</button>
    </>
  );
}
const report: Awaited<ReturnType<typeof native.getDiagnosticsReport>> = {
  formatVersion: "0.1",
  collectedAt: "2026-11-23T00:00:00.000Z",
  appVersion: "1.0.0",
  tauriVersion: "2",
  architecture: "x86_64",
  platform: "windows",
  windowLabel: "main",
  settingsRevision: "4",
  configuration: null,
  desktop: {
    notificationSound: "Default",
    trayAvailable: true,
    secondaryOpen: false,
    autostartSupported: true,
    runInBackground: false,
  },
  autostartEnabled: false,
  updaterConfigured: false,
  recentLogs: "[local path]",
};

describe("isolated settings recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    status = {
      active: true,
      reason: "Cannot open original settings",
      pending: false,
      archiveId: null,
    };
    vi.mocked(native.recoveryStatus).mockImplementation(async () => ({
      ...status,
    }));
    vi.mocked(native.stageRecovery).mockImplementation(async () => {
      status = { ...status, pending: true };
      return { ...status };
    });
  });
  afterEach(cleanup);

  it("schedules settings replacement only after confirmation and waits for an explicit restart", async () => {
    render(<Recovery />);
    const schedule = await screen.findByRole("button", {
      name: enRecovery["recovery.schedule"],
    });
    expect(schedule).toBeEnabled();
    fireEvent.click(schedule);
    const dialog = screen.getByRole("dialog");
    expect(native.stageRecovery).not.toHaveBeenCalled();
    expect(dialog).toHaveAccessibleDescription(
      enRecovery["recovery.confirmWithSettings"],
    );
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: enRecovery["recovery.confirm"],
      }),
    );
    await waitFor(() =>
      expect(native.stageRecovery).toHaveBeenCalledExactlyOnceWith(),
    );
    const restart = await screen.findByRole("button", {
      name: enRecovery["recovery.restart"],
    });
    expect(native.relaunchApp).not.toHaveBeenCalled();
    await waitFor(() => expect(restart).toHaveFocus());
    fireEvent.click(restart);
    await waitFor(() => expect(native.relaunchApp).toHaveBeenCalledOnce());
  });

  it("keeps originals unchanged when the confirmation is cancelled", async () => {
    render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.schedule"],
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(native.stageRecovery).not.toHaveBeenCalled();
  });

  it("keeps a failed replacement confirmation open and preserves the original failure evidence", async () => {
    status = { ...status, archiveId: "recovery-archive-originals" };
    vi.mocked(native.stageRecovery).mockRejectedValueOnce({
      code: "STORAGE_IO",
    });
    render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.schedule"],
      }),
    );
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", {
      name: enRecovery["recovery.confirm"],
    });
    fireEvent.click(confirm);
    expect(await within(dialog).findByRole("alert")).toBeVisible();
    expect(toast.error).not.toHaveBeenCalled();
    expect(confirm).toBeEnabled();
    expect(screen.getByText("Cannot open original settings")).toBeVisible();
    expect(screen.getByText(/recovery-archive-originals/)).toBeVisible();
  });

  it("deduplicates a pending replacement and ignores its result after navigation", async () => {
    let finish!: (value: native.RecoveryStatus) => void;
    vi.mocked(native.stageRecovery).mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    const mounted = render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.schedule"],
      }),
    );
    const confirm = within(screen.getByRole("dialog")).getByRole("button", {
      name: enRecovery["recovery.confirm"],
    });
    act(() => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(native.stageRecovery).toHaveBeenCalledOnce();
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirm);
    expect(native.stageRecovery).toHaveBeenCalledOnce();
    mounted.unmount();
    await act(async () => finish({ ...status, pending: true }));
    expect(toast.error).not.toHaveBeenCalled();
    expect(native.recoveryStatus).toHaveBeenCalledOnce();
  });

  it("keeps the originals and a fresh schedule action if the retry fails after close", async () => {
    status = { ...status, archiveId: "archive-before-retry" };
    let fail!: () => void;
    vi.mocked(native.stageRecovery)
      .mockRejectedValueOnce({ code: "STORAGE_IO" })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = () => reject({ code: "STORAGE_IO" });
          }),
      );
    const original = render(<Recovery />);
    const schedule = { name: enRecovery["recovery.schedule"] };
    fireEvent.click(await screen.findByRole("button", schedule));
    const dialog = within(screen.getByRole("dialog"));
    const action = dialog.getByRole("button", {
      name: enRecovery["recovery.confirm"],
    });
    fireEvent.click(action);
    expect(await dialog.findByRole("alert")).toBeVisible();
    fireEvent.click(action);
    expect(action).toHaveAttribute("aria-disabled", "true");
    original.unmount();
    await act(async () => fail());
    render(<Recovery />);
    expect(await screen.findByRole("button", schedule)).toBeEnabled();
    expect(screen.getByText(/archive-before-retry/)).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: enRecovery["recovery.restart"] }),
    ).toBeNull();
    expect(native.stageRecovery).toHaveBeenCalledTimes(2);
    expect(native.relaunchApp).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reads back a recovery scheduled in another window without writing again", async () => {
    render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.schedule"],
      }),
    );
    status = { ...status, pending: true };
    vi.mocked(native.stageRecovery).mockRejectedValueOnce({
      code: "STORAGE_CORRUPT",
    });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: enRecovery["recovery.confirm"],
      }),
    );
    const restart = await screen.findByRole("button", {
      name: enRecovery["recovery.restart"],
    });
    await waitFor(() => expect(restart).toHaveFocus());
    expect(native.stageRecovery).toHaveBeenCalledOnce();
    expect(native.recoveryStatus).toHaveBeenCalledTimes(2);
    expect(native.relaunchApp).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the staging error and retry if the status readback also fails", async () => {
    render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.schedule"],
      }),
    );
    vi.mocked(native.stageRecovery).mockRejectedValueOnce({
      code: "STORAGE_CORRUPT",
      message: "Originals retained",
    });
    vi.mocked(native.recoveryStatus).mockRejectedValueOnce({
      code: "STORAGE_IO",
    });
    const dialog = within(screen.getByRole("dialog"));
    const action = dialog.getByRole("button", {
      name: enRecovery["recovery.confirm"],
    });
    fireEvent.click(action);
    expect(await dialog.findByRole("alert")).toBeVisible();
    expect(action).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByText("Originals retained")).toBeVisible();
    expect(native.stageRecovery).toHaveBeenCalledOnce();
    expect(native.relaunchApp).not.toHaveBeenCalled();
  });

  it("leaves the clipboard alone if the report arrives after navigation", async () => {
    let finish!: (value: typeof report) => void;
    vi.mocked(native.getDiagnosticsReport).mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      }),
    );
    const mounted = render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.diagnostics"],
      }),
    );
    expect(native.getDiagnosticsReport).toHaveBeenCalledOnce();
    mounted.unmount();
    await act(async () => finish(report));
    expect(copyText).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("retains retry when the initial recovery status cannot be loaded", async () => {
    vi.mocked(native.recoveryStatus).mockRejectedValueOnce({
      code: "STORAGE_IO",
    });
    render(<Recovery />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(toast.error).not.toHaveBeenCalled();
    fireEvent.click(retry);
    expect(
      await screen.findByText("Cannot open original settings"),
    ).toBeVisible();
  });

  it("copies the bounded diagnostic report with success feedback", async () => {
    vi.mocked(native.getDiagnosticsReport).mockResolvedValueOnce(report);
    vi.mocked(copyText).mockResolvedValueOnce();
    render(<Recovery />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: enRecovery["recovery.diagnostics"],
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(enRecovery["recovery.copied"]),
    );
    expect(copyText).toHaveBeenCalledWith(JSON.stringify(report, null, 2));
  });

  it("replaces a healthy legacy recovery link while preserving other query parameters", async () => {
    status = { ...status, active: false, reason: null };
    render(
      <MemoryRouter
        initialEntries={["/settings", "/recovery?keep=1&section=old"]}
      >
        <Routes>
          <Route path="/recovery" element={<Recovery />} />
          <Route path="/settings" element={<Destination />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(
      await screen.findByText("/settings?keep=1&section=recovery"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("/settings")).toBeInTheDocument();
  });
});
