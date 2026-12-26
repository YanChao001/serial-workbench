import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { copyText } from "@/lib/clipboard";
import {
  getDiagnosticsReport,
  recoveryStatus,
  saveDiagnosticsJson,
  type DiagnosticsReport,
} from "@/lib/tauri";
import Diagnostics from "./diagnostics";
import { RouteErrorBoundary } from "@/components/route-error-boundary";

const language = vi.hoisted(() => ({ value: "en" }));
vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  getDiagnosticsReport: vi.fn(),
  recoveryStatus: vi.fn(),
  saveDiagnosticsJson: vi.fn(),
}));
vi.mock("@/lib/clipboard", () => ({ copyText: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  const { zhCN } = await import("@/i18n/zh-CN");
  return {
    useI18n: () => ({
      language: language.value,
      t: createTranslator(language.value === "en" ? en : zhCN),
    }),
  };
});
const report: DiagnosticsReport = {
  formatVersion: "0.1",
  collectedAt: "2026-11-23T00:00:00.000Z",
  appVersion: "1.0.0",
  tauriVersion: "2",
  architecture: "x86_64",
  platform: "windows",
  windowLabel: "main",
  settingsRevision: "4",
  configuration: {
    language: "en",
    networkMode: "system",
    runInBackground: false,
  },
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
function view(path = "/diagnostics") {
  return render(<Diagnostics />, {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    ),
  });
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

describe("diagnostics actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    language.value = "en";
    vi.mocked(getDiagnosticsReport).mockResolvedValue(report);
    vi.mocked(recoveryStatus).mockResolvedValue({
      active: false,
      reason: null,
      pending: false,
      archiveId: null,
    });
  });
  afterEach(cleanup);
  it("saves the displayed sanitized report and treats cancellation as idle", async () => {
    const save = deferred<boolean>();
    vi.mocked(saveDiagnosticsJson).mockReturnValueOnce(save.promise);
    view();
    const button = screen.getByRole("button", {
      name: "Save diagnostics JSON",
    });
    await waitFor(() => expect(button).toBeEnabled());
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(saveDiagnosticsJson).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(report, null, 2),
    );
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("button", { name: "Refresh diagnostics" }),
    ).toHaveAttribute("aria-disabled", "true");
    await act(async () => save.resolve(false));
    expect(button).toHaveAttribute("aria-disabled", "false");
    expect(toast.success).not.toHaveBeenCalled();
    vi.mocked(saveDiagnosticsJson).mockResolvedValueOnce(true);
    await act(async () => fireEvent.click(button));
    expect(toast.success).toHaveBeenCalledWith("Diagnostics saved");
  });
  it("keeps the loaded report, recovery status and the open report when navigating to the current page again", async () => {
    render(
      <MemoryRouter initialEntries={["/diagnostics"]}>
        <Link to="/diagnostics">Diagnostics navigation</Link>
        <RouteErrorBoundary>
          <Diagnostics />
        </RouteErrorBoundary>
      </MemoryRouter>,
    );
    const copy = screen.getByRole("button", { name: "Copy diagnostics" });
    await waitFor(() => expect(copy).toBeEnabled());
    const recovery = await screen.findByRole("heading", {
      name: "Startup recovery is not needed.",
    });
    const navigation = screen.getByRole("link", {
      name: "Diagnostics navigation",
    });
    fireEvent.click(screen.getByRole("button", { name: "Report and logs" }));
    const reportDialog = screen.getByRole("dialog", {
      name: "Report and logs",
    });
    for (let click = 0; click < 3; click++) {
      fireEvent.click(navigation);
      expect(screen.getByRole("dialog", { name: "Report and logs" })).toBe(
        reportDialog,
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBe(copy);
    expect(copy).toBeEnabled();
    expect(
      screen.getByRole("heading", { name: "Startup recovery is not needed." }),
    ).toBe(recovery);
    expect(getDiagnosticsReport).toHaveBeenCalledOnce();
    expect(recoveryStatus).toHaveBeenCalledOnce();
  });
  it("deduplicates copying and reports failures in the currently selected language before retrying", async () => {
    const copy = deferred<void>();
    vi.mocked(copyText).mockReturnValueOnce(copy.promise);
    const mounted = view();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Copy diagnostics" }),
      ).toBeEnabled(),
    );
    const button = screen.getByRole("button", { name: "Copy diagnostics" });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(copyText).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify(report, null, 2),
    );
    language.value = "zh";
    mounted.rerender(<Diagnostics />);
    await act(async () => copy.reject(new Error("clipboard denied")));
    expect(toast.error).toHaveBeenCalledWith("操作失败：clipboard denied");
    expect(toast.success).not.toHaveBeenCalled();
    vi.mocked(copyText).mockResolvedValueOnce();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "复制诊断" })),
    );
    expect(toast.success).toHaveBeenCalledWith("诊断信息已复制");
  });
  it("retries a failed diagnostics request before allowing a copy", async () => {
    vi.mocked(getDiagnosticsReport).mockRejectedValueOnce({
      code: "STORAGE_IO",
    });
    view();
    await screen.findByRole("alert");
    expect(
      screen.getByRole("button", { name: "Copy diagnostics" }),
    ).toBeDisabled();
    const retry = screen.getByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Refresh diagnostics" }),
      ).toHaveFocus(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Copy diagnostics" }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole("button", { name: "Copy diagnostics" }),
    ).toBeEnabled();
  });
  it("shows an empty log separately from an unavailable log", async () => {
    vi.mocked(getDiagnosticsReport).mockResolvedValueOnce({
      ...report,
      recentLogs: "",
    });
    view();
    expect(await screen.findByText("No entries")).toBeVisible();
    expect(screen.getByText("Revision 4")).toBeVisible();
    expect(screen.queryByText("Unavailable")).not.toBeInTheDocument();
  });

  it("suppresses notifications when a pending copy finishes after navigation", async () => {
    const copy = deferred<void>();
    vi.mocked(copyText).mockReturnValueOnce(copy.promise);
    const mounted = view();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Copy diagnostics" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    mounted.unmount();
    await act(async () => copy.reject(new Error("closed")));
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("keeps the inspected snapshot stable until refresh finishes", async () => {
    const pending = deferred<DiagnosticsReport>();
    view();
    const details = screen.getByRole("button", { name: "Report and logs" });
    await waitFor(() => expect(details).toBeEnabled());
    vi.mocked(getDiagnosticsReport).mockReturnValueOnce(pending.promise);
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh diagnostics" }),
    );
    fireEvent.click(details);
    expect(screen.queryByTestId("diagnostics-report")).not.toBeInTheDocument();
    await act(async () =>
      pending.resolve({
        ...report,
        collectedAt: "2026-12-12T01:02:03.789Z",
        recentLogs: null,
        settingsRevision: null,
        configuration: null,
      }),
    );
    expect(screen.getByText(/2026-12-12/)).toHaveAttribute(
      "datetime",
      "2026-12-12T01:02:03.789Z",
    );
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.getByText("Not included")).toBeVisible();
    fireEvent.click(details);
    expect(screen.getByTestId("diagnostics-report")).toHaveTextContent(
      '"recentLogs": null',
    );
  });

  it("blocks repeat and composition on report controls but accepts a fresh press", async () => {
    view();
    const save = screen.getByRole("button", { name: "Save diagnostics JSON" });
    await waitFor(() => expect(save).toBeEnabled());
    expect(fireEvent.keyDown(save, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(save, { key: "Enter", isComposing: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(save, { key: "Enter", keyCode: 229 })).toBe(false);
    expect(fireEvent.keyDown(save, { key: "Enter" })).toBe(true);
  });

  it("preserves the loaded report and identifies it after a failed refresh", async () => {
    view();
    const reportButton = screen.getByRole("button", {
      name: "Report and logs",
    });
    await waitFor(() => expect(reportButton).toBeEnabled());
    expect(screen.queryByTestId("diagnostics-report")).not.toBeInTheDocument();
    vi.mocked(getDiagnosticsReport).mockRejectedValueOnce({
      code: "STORAGE_IO",
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh diagnostics" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Refresh failed. Showing the previous report.",
    );
    expect(
      screen.getByRole("button", { name: "Copy diagnostics" }),
    ).toBeEnabled();
    fireEvent.click(reportButton);
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Refresh failed. Showing the previous report.",
    );
    expect(screen.getByTestId("diagnostics-report")).toHaveTextContent(
      '"settingsRevision": "4"',
    );
  });

  it("keeps inactive startup recovery compact and focuses the recovery section for legacy links", async () => {
    view("/diagnostics?section=recovery");
    expect(
      await screen.findByRole("heading", {
        name: "Startup recovery is not needed.",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Import backup file" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Startup recovery" }),
    ).toHaveFocus();
    expect(
      screen.queryByRole("dialog", { name: "Report and logs" }),
    ).not.toBeInTheDocument();
  });
});
