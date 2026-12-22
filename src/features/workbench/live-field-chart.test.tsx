import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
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
  render(
    <LiveFieldChart
      connection={{} as HostConnection}
      source={{
        anchor: { frame, framing: { width: 1 } },
        target: { ...identity, kind: "session", id: identity.sessionId },
        items: [{ kind: "source", event }],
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
  return { event, reveal };
}

it("invalidates a pending reveal only when the paused frame expires", () => {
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
  function preview(oldest: number) {
    const current = view();
    const next = chart.preview({
      ...current,
      cursor:
        current.cursor === undefined
          ? undefined
          : Math.max(current.cursor, oldest),
    });
    act(() => publish({ ...next, oldest, start: oldest }, current.version));
  }
  preview(0);
  const reading = () => screen.getByLabelText("value", { selector: "output" });
  expect(reading()).toHaveTextContent("2");
  fireEvent.change(screen.getByRole("slider"), { target: { value: "0" } });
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
  expect(screen.getByRole("slider")).toHaveValue("1");
  expect(screen.getByText(warning)).toBeVisible();
  expect(check?.()).toBe(false);
  fireEvent.click(screen.getByText(en["workbench.fieldChart.liveResume"]));
  preview(1);
  expect(screen.queryByText(warning)).not.toBeInTheDocument();
});

it("keeps the last valid alarms exportable on a source boundary but clears them on reader failure", async () => {
  const { event } = openChart();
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
      expect(screen.getByText(en["workbench.alarm.stopped"])).toBeVisible();
    }
  }
});
