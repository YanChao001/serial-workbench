import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { DashboardView } from "./dashboard-view";
import type { LiveChartPreview } from "./live-field-chart-model";

afterEach(cleanup);

it("matches the cursor and traces by field ID when the reader changes channels", () => {
  const trace = (id: string) => ({
    id,
    validCount: 1,
    selectedCount: 1,
    minimum: 0,
    maximum: 1,
    path: "M0 0L1 1",
  });
  const preview: LiveChartPreview = {
    start: 0,
    end: 1,
    oldest: 0,
    total: 1,
    missingFrameSlots: 0n,
    decodeFailures: 0,
    checksumFailures: 0,
    traces: [trace("current"), trace("voltage")],
    sample: {
      index: 0,
      values: [0, 42],
      byteStart: "0",
      byteEnd: "2",
      eventStart: "1",
      eventEnd: "2",
    },
  };
  const view = (data: LiveChartPreview) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <DashboardView
        pages={[
          {
            name: "Power",
            widgets: [
              { field: "voltage", kind: "trend", slot: 0 },
              { field: "current", kind: "value", slot: 15 },
            ],
          },
          { name: "Empty", widgets: [] },
          { name: "Power", widgets: [] },
        ]}
        channels={[
          { id: "voltage", unit: "V" },
          { id: "current", unit: "A" },
        ]}
        reading={String}
        preview={data}
      />
    </I18nContext.Provider>
  );
  const { rerender } = render(view(preview));
  expect(screen.getByLabelText("voltage (V)")).toHaveTextContent("42");
  expect(screen.getByLabelText("current (A)")).toHaveTextContent("0");
  rerender(
    view({
      ...preview,
      traces: [trace("current")],
      sample: { ...preview.sample!, values: [NaN] },
    }),
  );
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.getByLabelText("voltage (V)")).toHaveTextContent("—");
  expect(screen.getByLabelText("current (A)")).toHaveTextContent("—");
  expect(screen.getByRole("button", { name: "1 · Power" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "3 · Power" }));
  expect(screen.getByText(en["workbench.dashboard.liveEmpty"])).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Empty" }));
  expect(screen.getByText(en["workbench.dashboard.liveEmpty"])).toBeVisible();
  expect(screen.queryByLabelText("voltage (V)")).not.toBeInTheDocument();
});
