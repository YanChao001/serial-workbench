import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import { SessionInputSamples } from "./session-inputs";
import { controlLabels, target } from "./session-controls.test-fixtures";

afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
  vi.useRealTimers();
});

it("counts changes per input only between consecutive successful samples", async () => {
  vi.useFakeTimers();
  const first = {
    sessionId: target.sessionId!,
    sessionEpoch: target.sessionEpoch!,
    sampledAt: "2026-11-13T08:00:00Z",
    sampledMonoNs: "1",
    cts: false,
    dsr: true,
    ri: true,
    cd: false,
  };
  const second = { ...first, sampledMonoNs: "2", cts: true, dsr: false };
  const read = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ ...second, sampledMonoNs: "3" })
    .mockResolvedValueOnce({
      ...first,
      sampledMonoNs: "4",
      dsr: false,
      ri: false,
      cd: true,
    })
    .mockRejectedValueOnce({ code: "BACKEND_IO" })
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce({ ...first, sessionEpoch: "2" });
  const panel = (epoch: string) => (
    <SessionInputSamples
      target={{ ...target, sessionEpoch: epoch }}
      read={read}
      connected
      labels={controlLabels}
    />
  );
  const mounted = render(panel(first.sessionEpoch));
  const values = () =>
    within(screen.getByRole("row", { name: /^Changes/ }))
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
  const tick = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
  await act(async () => {});
  expect(values()).toEqual(["0", "0", "0", "0"]);
  await tick();
  expect(values()).toEqual(["1", "1", "0", "0"]);
  await tick();
  expect(values()).toEqual(["1", "1", "0", "0"]);
  await tick();
  expect(values()).toEqual(["2", "1", "1", "1"]);
  fireEvent.click(screen.getByRole("button", { name: controlLabels.details }));
  expect(screen.getByRole("textbox")).toBeVisible();
  await tick();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: controlLabels.details }),
  ).toBeDisabled();
  expect(values()).toEqual(["—", "—", "—", "—"]);
  await tick();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(values()).toEqual(["0", "0", "0", "0"]);
  await tick();
  expect(values()).toEqual(["1", "1", "0", "0"]);
  mounted.rerender(panel("2"));
  await act(async () => {});
  expect(values()).toEqual(["0", "0", "0", "0"]);
  expect(read).toHaveBeenCalledTimes(8);
});

it("shares one actual pending sample across rapid close and reopen cycles", async () => {
  let complete!: (
    value: import("@serial-workbench/contracts").SessionInputs,
  ) => void;
  const read = vi.fn(
    () =>
      new Promise<import("@serial-workbench/contracts").SessionInputs>(
        (resolve) => {
          complete = resolve;
        },
      ),
  );
  for (let index = 0; index < 15; index++) {
    const view = render(
      <SessionInputSamples
        target={target}
        read={read}
        connected
        labels={controlLabels}
      />,
    );
    await act(async () => {});
    view.unmount();
  }
  render(
    <SessionInputSamples
      target={target}
      read={read}
      connected
      labels={controlLabels}
    />,
  );
  expect(read).toHaveBeenCalledOnce();
  await act(async () => {
    complete({
      sessionId: target.sessionId!,
      sessionEpoch: target.sessionEpoch!,
      sampledAt: "2026-11-13T08:00:00Z",
      sampledMonoNs: "1",
      cts: true,
      dsr: false,
      ri: false,
      cd: true,
    });
  });
  expect(screen.getAllByRole("cell")[0]).toHaveAccessibleName(controlLabels.on);
});

it("reports repeated input sampling failures once through the notification and serial log without adding a layout row", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  clearUserLog();
  render(<Toaster />);
  const read = vi.fn().mockRejectedValue({
    code: "PERMISSION_DENIED",
    message: "private device path and secret",
  });
  const view = render(
    <SessionInputSamples
      target={target}
      read={read}
      connected
      labels={controlLabels}
    />,
  );
  await act(async () => {});
  expect(await screen.findByRole("alert")).toHaveTextContent(
    controlLabels.failure("PERMISSION_DENIED"),
  );
  expect(view.container.querySelector('[role="alert"]')).toBeNull();
  expect(screen.queryByText(/private device path/)).not.toBeInTheDocument();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(read).toHaveBeenCalledTimes(5);
  expect(getUserLog()).toEqual([
    expect.objectContaining({
      module: "serial",
      code: "PERMISSION_DENIED",
      count: 1,
    }),
  ]);
  expect(getUserLog()[0]?.message).not.toContain("secret");
});

it("keeps sampling time readable and reveals the exact timestamp and monotonic clock only on request", async () => {
  const sample = {
    sessionId: "session",
    sessionEpoch: "1",
    sampledAt: "2026-11-08T00:00:00Z",
    sampledMonoNs: "987654321",
    cts: true,
    dsr: false,
    ri: false,
    cd: true,
  };
  const read = vi.fn().mockResolvedValue(sample);
  render(
    <SessionInputSamples
      target={target}
      read={read}
      connected
      labels={controlLabels}
    />,
  );
  await act(async () => {});
  expect(screen.getByLabelText(controlLabels.sampledAt)).toHaveTextContent(
    new Date(sample.sampledAt).toLocaleTimeString(undefined, {
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
    }),
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.queryByText(sample.sampledMonoNs)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Refresh inputs" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: controlLabels.details }));
  expect(
    screen.getByRole("textbox", { name: controlLabels.inputSignals }),
  ).toHaveValue(JSON.stringify(sample, null, 2));
});
