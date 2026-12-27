import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import type { HostConnection } from "@/lib/host-client";
import { LiveFieldChart } from "./live-field-chart";
import { createLiveChart } from "./live-field-chart-model";
import { readLiveChart } from "./live-field-chart-reader";
import type { ChartSourceReveal } from "./stream-chart-selection";

vi.mock("./live-field-chart-reader", () => ({ readLiveChart: vi.fn() }));
vi.mock("@/providers/i18n", async () => {
  const { createTranslator } = await import("@/i18n/translate");
  const { en } = await import("@/i18n/en");
  return { useI18n: () => ({ t: createTranslator(en), language: "en" }) };
});

afterEach(cleanup);

function openChart() {
  const identity = { hostId: "host", sessionId: "serial", sessionEpoch: "1" };
  const event = {
    ...identity,
    instanceEpoch: "1",
    configurationRevision: "1",
    kind: "rx",
    eventSeq: "1",
    time: {
      clockId: "clock",
      sourceMonoNs: "1",
      receivedWallTime: "2026-12-01T00:00:00Z",
      precision: { source: "host_read", resolutionNs: "1", syncMethod: "none" },
    },
    payload: { byteStart: "0", byteEnd: "2", bytesBase64: "AQI=" },
  } as const;
  const frame = {
    hex: "01",
    byteStart: "0",
    byteEnd: "1",
    eventStart: "1",
    eventEnd: "2",
  };
  const reveal = vi.fn<ChartSourceReveal>();
  const items = [{ kind: "source", event } as const];
  render(
    <LiveFieldChart
      connection={{} as HostConnection}
      source={{
        anchor: { frame, framing: { width: 1 } },
        target: { ...identity, kind: "session", id: identity.sessionId },
        items,
      }}
      onRevealSource={reveal}
      pages={[
        {
          name: "Values",
          widgets: [{ field: "value", kind: "value", slot: 1 }],
        },
        {
          name: "History",
          widgets: [{ field: "value", kind: "trend", slot: 11 }],
        },
      ]}
      format="json"
      definition={JSON.stringify({
        version: "1",
        byteLength: 1,
        fields: [
          {
            id: "value",
            kind: "integer",
            byteOffset: 0,
            width: 1,
            order: "big",
          },
        ],
      })}
    />,
  );
  fireEvent.click(screen.getByText(en["workbench.fieldChart.liveTitle"]));
  return { event, reveal, items };
}

function startChart() {
  vi.mocked(readLiveChart).mockImplementationOnce(
    (_connection, _target, _first, _input, signal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      }),
  );
  const { event, reveal } = openChart();
  fireEvent.click(screen.getByText(en["workbench.fieldChart.liveStart"]));
  const [, , , input, , view, , publish] =
    vi.mocked(readLiveChart).mock.lastCall!;
  const chart = createLiveChart(input);
  chart.push([event]);
  // 在预览交接处模拟淘汰，只保留两个可定位的原始字节。
  function preview(oldest = 0, current = view()) {
    const next = chart.preview({
      ...current,
      cursor:
        current.cursor === undefined
          ? undefined
          : Math.max(current.cursor, oldest),
    });
    act(() => publish({ ...next, oldest, start: oldest }, current.version));
  }
  preview();
  function append() {
    chart.push([
      {
        ...event,
        eventSeq: "2",
        time: { ...event.time, sourceMonoNs: "2" },
        payload: { byteStart: "2", byteEnd: "4", bytesBase64: "AwQ=" },
      },
    ]);
  }
  return { chart, view, reveal, preview, append };
}

it("explains an empty channel selection before sampling", () => {
  openChart();
  const channel = screen.getByRole("checkbox", { name: "value" });
  fireEvent.click(channel);
  const start = screen.getByRole("button", {
    name: en["workbench.fieldChart.liveStart"],
  });
  expect(start).toBeDisabled();
  expect(start).toHaveAccessibleDescription(/Select at least one channel/);
  fireEvent.click(channel);
  expect(start).not.toBeInTheDocument();
  const ready = screen.getByRole("button", {
    name: en["workbench.fieldChart.liveStart"],
  });
  expect(ready).not.toHaveAttribute("aria-describedby");
  expect(ready).toBeEnabled();
});

it("invalidates a pending reveal only when the paused frame expires", () => {
  const { chart, view, reveal, preview } = startChart();
  const reading = () => screen.getByLabelText("value", { selector: "output" });
  expect(reading()).toHaveTextContent("2");
  fireEvent.keyDown(screen.getByRole("slider"), { key: "Home" });
  preview(0);
  expect(reading()).toHaveTextContent("1");
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(reading()).toHaveTextContent("1");
  expect(
    screen
      .getByRole("img", { name: "Trend for value" })
      .querySelector("path")
      ?.getAttribute("d"),
  ).toBe(chart.preview(view()).traces[0]?.path);
  expect(readLiveChart).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByText(en["workbench.fieldChart.showReceiveBytes"]),
  );
  const check = reveal.mock.calls[0]?.[1];
  expect(check?.()).toBe(true);
  preview(0);
  expect(check?.()).toBe(true);
  const warning = en["workbench.fieldChart.liveWindowExpired"];
  expect(screen.queryByText(warning)).not.toBeInTheDocument();
  preview(1);
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByText(warning)).toBeVisible();
  expect(check?.()).toBe(false);
  fireEvent.click(screen.getByText(en["workbench.fieldChart.liveResume"]));
  preview(1);
  expect(screen.queryByText(warning)).not.toBeInTheDocument();
});

it("keeps the last valid alarms exportable on a source boundary but clears them on reader failure", async () => {
  const { event, items } = openChart();
  fireEvent.click(screen.getByText(en["workbench.alarm.enable"]));
  fireEvent.change(screen.getByLabelText(en["workbench.alarm.high"]), {
    target: { value: "1" },
  });
  const start = () =>
    fireEvent.click(screen.getByText(en["workbench.fieldChart.liveStart"]));
  for (const fail of [false, true]) {
    vi.mocked(readLiveChart).mockImplementationOnce(
      async (
        _connection,
        _target,
        _first,
        input,
        _owner,
        _view,
        _changes,
        _publish,
        onAlarm,
      ) => {
        const { alarm } = createLiveChart(input).push([event], 0n);
        if (!alarm || !onAlarm) throw new Error("Expected a monitored value");
        onAlarm(alarm);
        if (fail) throw new Error("Reader failed");
      },
    );
    await act(async () => {
      start();
    });
    const exportButton = screen.queryByRole("button", {
      name: en["workbench.alarm.export"],
    });
    if (fail) {
      expect(exportButton).not.toBeInTheDocument();
      expect(
        screen.queryByText(en["workbench.alarm.stopped"]),
      ).not.toBeInTheDocument();
    } else {
      expect(exportButton).toBeEnabled();
      // A rolling receive buffer can evict the anchor while the stopped chart stays open.
      items.length = 0;
      const calls = vi.mocked(readLiveChart).mock.calls.length;
      start();
      expect(readLiveChart).toHaveBeenCalledTimes(calls);
      expect(
        screen.getByText(en["workbench.fieldChart.liveNotice.source"]),
      ).toBeVisible();
      expect(exportButton).toBeEnabled();
      items.push({ kind: "source", event });
      expect(screen.getByText(en["workbench.alarm.stopped"])).toBeVisible();
    }
  }
});

it("holds the focused reading across new samples and resumes only without a selection", () => {
  const { view, preview, append } = startChart();
  const cursor = screen.getByRole("slider");
  expect(cursor).toHaveAccessibleName("Frame cursor");
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 2 · value 2");
  const beforeFocus = view();
  act(() => cursor.focus());
  const held = view();
  append();
  preview(0, beforeFocus);
  preview();
  expect(screen.getByText("4 retained / 4 sampled")).toHaveAttribute(
    "aria-live",
    "off",
  );
  expect(cursor).toHaveFocus();
  expect(cursor).toHaveAttribute("aria-valuenow", "1");
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 2 · value 2");
  act(() => cursor.blur());
  preview();
  preview(0, held);
  expect(cursor).toHaveAttribute("aria-valuenow", "3");
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 4 · value 4");
  act(() => cursor.focus());
  fireEvent.keyDown(cursor, { key: "ArrowLeft" });
  act(() => cursor.blur());
  preview();
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 3 · value 3");
  expect(screen.getByText(en["workbench.fieldChart.liveResume"])).toBeEnabled();
});

it.each(["slider", "source"])(
  "keeps the held %s frame while another window is active",
  (control) => {
    const { view, append, preview } = startChart();
    const cursor = screen.getByRole("slider");
    const target =
      control === "slider"
        ? cursor
        : screen.getByText(en["workbench.fieldChart.showReceiveBytes"]);
    act(() => target.focus());
    // 切窗发出 focusout，但文档仍保留原控件。真正移焦后才能恢复跟随。
    fireEvent.focusOut(target);
    expect(target).toHaveFocus();
    append();
    preview();
    expect(view().cursor).toBe(1);
    expect(cursor).toHaveAttribute("aria-valuetext", "Frame 2 · value 2");
    act(() => target.blur());
    preview();
    expect(cursor).toHaveAttribute("aria-valuetext", "Frame 4 · value 4");
  },
);

it("restores Linux slider focus without losing the held frame or stealing new focus", async () => {
  const active = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const agent = vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Linux");
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  try {
    const { append, preview, view } = startChart();
    const cursor = screen.getByRole("slider");
    const source = screen.getByText(
      en["workbench.fieldChart.showReceiveBytes"],
    );
    act(() => cursor.focus());
    const focus = vi.fn();
    cursor.addEventListener("focus", focus);
    function foreground(value: boolean) {
      active.mockReturnValue(value);
      fireEvent(window, new Event(value ? "focus" : "blur"));
    }
    foreground(false);
    append();
    preview();
    foreground(true);
    await act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    expect(focus).toHaveBeenCalledOnce();
    expect(cursor).toHaveFocus();
    expect(view().cursor).toBe(1);
    foreground(false);
    foreground(true);
    act(() => source.focus());
    await act(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    expect(source).toHaveFocus();
    expect(focus).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    agent.mockRestore();
    active.mockRestore();
  }
});

it("moves focus to the expiration notice once and lets Tab return to a retained point", async () => {
  const user = userEvent.setup();
  const { preview, append } = startChart();
  const cursor = screen.getByRole("slider");
  act(() => cursor.focus());
  append();
  preview(1);
  expect(cursor).toHaveFocus();
  preview(2);
  const warning = screen.getByText(
    en["workbench.fieldChart.liveWindowExpired"],
  );
  expect(warning).toHaveFocus();
  expect(screen.getByText(en["workbench.fieldChart.liveResume"])).toBeEnabled();
  preview(3);
  expect(warning).toHaveFocus();
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 4 · value 4");
  await user.tab();
  preview(3);
  expect(cursor).toHaveFocus();
  expect(warning).not.toBeInTheDocument();
});

it("keeps the frame under review when tabbing to its bytes, including across a confirmation", async () => {
  const user = userEvent.setup();
  const { preview, append, reveal } = startChart();
  const cursor = screen.getByRole("slider");
  act(() => cursor.focus());
  append();
  preview();
  await user.tab();
  const button = screen.getByText(en["workbench.fieldChart.showReceiveBytes"]);
  expect(button).toHaveFocus();
  preview();
  expect(cursor).toHaveAttribute("aria-valuenow", "1");
  await user.keyboard("{Enter}");
  expect(reveal).toHaveBeenCalledOnce();
  const [selection, valid] = reveal.mock.calls[0]!;
  expect(selection.hex).toBe("02");
  expect(selection.range.start.offset).toBe(1n);
  expect(selection.range.end.offset).toBe(2n);
  act(() => button.blur());
  preview();
  expect(cursor).toHaveAttribute("aria-valuenow", "3");
  expect(valid?.()).toBe(true);
  fireEvent.keyDown(cursor, { key: "Home" });
  expect(valid?.()).toBe(false);
});

it("jumps only on explicit confirmation and waits for the exact frame before focusing", () => {
  const { view, preview, append } = startChart();
  const input = screen.getByLabelText("Frame number");
  const cursor = screen.getByRole("slider");
  act(() => input.focus());
  const before = view();
  fireEvent.change(input, { target: { value: "1" } });
  for (const options of [
    { keyCode: 229 },
    { isComposing: true },
    { repeat: true },
    { ctrlKey: true },
  ])
    fireEvent.keyDown(input, { key: "Enter", ...options });
  expect(view()).toBe(before);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(input).toHaveFocus();
  expect(input).toHaveValue("");
  expect(view().cursor).toBe(0);
  preview(0, before);
  expect(input).toHaveFocus();
  preview();
  expect(cursor).toHaveFocus();
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 1 · value 1");

  act(() => input.focus());
  fireEvent.change(input, { target: { value: "2" } });
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.change(input, { target: { value: "1" } });
  preview();
  expect(input).toHaveFocus();
  expect(input).toHaveValue("1");
  append();
  preview(2);
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Jump" })).toBeDisabled();
  expect(input).toHaveAccessibleDescription("Enter a frame from 3 to 4.");
});

it("holds the frame when the receive button gets focus directly during following", async () => {
  const { append, preview, reveal } = startChart();
  const button = screen.getByText(en["workbench.fieldChart.showReceiveBytes"]);
  act(() => button.focus());
  append();
  preview();
  await userEvent.setup().keyboard("{Enter}");
  expect(reveal).toHaveBeenCalledOnce();
  expect(reveal.mock.calls[0]![0].hex).toBe("02");
  act(() => button.blur());
  preview();
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "3");
});

it("can reveal the focused frame before the worker updates, but rejects a pending manual move", async () => {
  const user = userEvent.setup();
  const { reveal } = startChart();
  const cursor = screen.getByRole("slider");
  const button = screen.getByText(en["workbench.fieldChart.showReceiveBytes"]);
  act(() => cursor.focus());
  await user.click(button);
  expect(reveal).toHaveBeenCalledOnce();
  expect(reveal.mock.calls[0]![0].hex).toBe("02");
  fireEvent.keyDown(cursor, { key: "Home" });
  await user.click(button);
  expect(reveal).toHaveBeenCalledOnce();
});

it("coalesces keyboard movement without exposing a stale frame or losing repeated steps", () => {
  const { view, preview, append } = startChart();
  append();
  preview();
  const cursor = screen.getByRole("slider");
  act(() => cursor.focus());
  const key = (key: string, repeat = false) =>
    fireEvent.keyDown(cursor, { key, repeat });
  expect(key("Home")).toBe(false);
  const first = view();
  expect(first.cursor).toBe(0);
  expect(key("ArrowRight")).toBe(false);
  expect(key("ArrowRight", true)).toBe(false);
  expect(view().cursor).toBe(2);
  preview(0, first);
  expect(cursor).toHaveAttribute("aria-valuenow", "3");
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 4 · value 4");
  preview();
  expect(cursor).toHaveAttribute("aria-valuenow", "2");
  expect(cursor).toHaveAttribute("aria-valuetext", "Frame 3 · value 3");
  key("End");
  const last = view();
  expect(last.cursor).toBe(3);
  key("ArrowUp");
  expect(view()).toBe(last);
  key("ArrowDown");
  key("ArrowLeft");
  expect(view().cursor).toBe(1);
  expect(key("Tab")).toBe(true);
  expect(fireEvent.keyDown(cursor, { key: "Home", keyCode: 229 })).toBe(true);
  expect(view().cursor).toBe(1);
});
