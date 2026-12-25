import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SettingsPersistence,
  SettingsPersistenceRetry,
} from "./settings-persistence";
import { toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";

const state = vi.hoisted(() => ({
  persistence: "saved",
  retrySave: vi.fn(),
  persistenceError: null as string | null,
  persistenceScope: undefined as
    "connection" | "shared" | "client" | "serial" | "effects" | undefined,
}));
vi.mock("@/providers/settings", () => ({ useSettings: () => state }));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({
  toast: { custom: vi.fn(), dismiss: vi.fn() },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  clearUserLog();
  state.persistence = "saved";
  state.persistenceError = null;
  state.persistenceScope = undefined;
});

describe("设置保存反馈", () => {
  it("成功后保持安静，保存中仅向辅助技术提供状态", () => {
    state.persistence = "saved";
    const { container, rerender } = render(<SettingsPersistence />);
    expect(container).toBeEmptyDOMElement();
    state.persistence = "saving";
    rerender(<SettingsPersistence />);
    expect(screen.getByRole("status")).toHaveClass("sr-only");
    expect(screen.queryByText("settings.persistenceSaved")).toBeNull();
  });
  it("全局保存失败仅弹出一次限时通知，日志保留错误，恢复后撤回提示且不占页面布局", () => {
    state.persistence = "error";
    state.persistenceError = "STORAGE_UNAVAILABLE";
    const { container, rerender } = render(<SettingsPersistence compact />);
    expect(container).toBeEmptyDOMElement();
    expect(toast.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        id: expect.any(String),
        duration: 5000,
      }),
    );
    rerender(<SettingsPersistence compact />);
    expect(toast.custom).toHaveBeenCalledOnce();
    expect(getUserLog()).toMatchObject([
      { module: "settings", code: "STORAGE_UNAVAILABLE", count: 1 },
    ]);
    const notice = vi.mocked(toast.custom).mock.calls[0]?.[0];
    if (!notice) throw new Error("Missing persistence notice");
    const rendered = render(<>{notice("notice")}</>);
    expect(
      screen.getByRole("alert").closest(".app-notification"),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rendered.unmount();
    state.persistence = "saved";
    rerender(<SettingsPersistence compact />);
    expect(toast.dismiss).toHaveBeenCalledWith(expect.any(String));
  });
  it("连接错误由工作台统一通知，设置组件不重复弹出或记录", () => {
    state.persistence = "error";
    state.persistenceError = "HOST_UNAVAILABLE";
    state.persistenceScope = "connection";
    const { container } = render(<SettingsPersistence compact />);
    expect(container).toBeEmptyDOMElement();
    expect(toast.custom).not.toHaveBeenCalled();
    expect(getUserLog()).toHaveLength(0);
  });
  it("页面保留重试说明，不重复播报或撤销全局故障", () => {
    state.persistence = "error";
    state.persistenceError = "STORAGE_UNAVAILABLE";
    const view = render(
      <>
        <SettingsPersistence />
        <SettingsPersistenceRetry />
      </>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "common.retry" }),
    ).toHaveAttribute("aria-description", "settings.persistenceError");
    expect(toast.custom).not.toHaveBeenCalled();
    view.unmount();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });
  it.each([
    { move: true, future: false },
    { move: false, future: true },
    { move: true, future: true },
  ])(
    "重试只承接仍在原按钮上的焦点（移开 $move，未来格式 $future）",
    async ({ move, future }) => {
      const user = userEvent.setup();
      state.persistence = "error";
      state.retrySave.mockImplementationOnce(() => {
        state.persistence = "saving";
      });
      const recovered = vi.fn();
      const toolbar = () => (
        <>
          <SettingsPersistenceRetry onRecovered={recovered} />
          <input aria-label="Other" />
        </>
      );
      const view = render(toolbar());
      const retry = screen.getByRole("button", { name: "common.retry" });
      await user.click(retry);
      expect(retry).toHaveFocus();
      expect(retry).toHaveAttribute("aria-disabled", "true");
      await user.keyboard("{Enter}");
      expect(state.retrySave).toHaveBeenCalledOnce();
      if (move) await user.tab();
      state.persistence = future ? "error" : "saved";
      state.persistenceError = future ? "FUTURE_FORMAT" : null;
      view.rerender(toolbar());
      const target = move
        ? screen.getByRole("textbox")
        : screen.getByRole("button", { name: "settings.persistenceFuture" });
      expect(target).toHaveFocus();
      expect(recovered).not.toHaveBeenCalled();
      expect(retry).not.toBeInTheDocument();
    },
  );
  it("未来版本拒写仍有紧凑说明，不提供覆盖或普通重试入口", () => {
    state.persistence = "error";
    state.persistenceError = "FUTURE_FORMAT";
    render(
      <>
        <SettingsPersistence />
        <SettingsPersistenceRetry />
      </>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "settings.persistenceFuture" }),
    ).toBeEnabled();
    expect(screen.queryByRole("button", { name: "common.retry" })).toBeNull();
  });
  it("全局未来格式故障只浮层通知，保留日志且不增加工作台行高", () => {
    state.persistence = "error";
    state.persistenceError = "FUTURE_FORMAT";
    const view = render(<SettingsPersistence compact />);
    expect(view.container).toBeEmptyDOMElement();
    expect(toast.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ duration: 5000 }),
    );
    expect(vi.mocked(toast.custom).mock.calls[0]?.[1]).not.toHaveProperty(
      "action",
    );
    view.rerender(<SettingsPersistence compact />);
    expect(toast.custom).toHaveBeenCalledOnce();
    expect(getUserLog()).toMatchObject([
      { module: "settings", code: "FUTURE_FORMAT" },
    ]);
  });
});
