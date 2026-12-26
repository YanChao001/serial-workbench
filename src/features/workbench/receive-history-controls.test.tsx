import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { labels } from "./test-fixtures";
import { ReceiveHistoryControls } from "./receive-history-controls";

afterEach(cleanup);

it("identifies the affected layers before a byte limit change and clears the hints when usage disappears", async () => {
  const MiB = 1024 * 1024;
  const onChange = vi.fn();
  const sample = {
    records: 3,
    sourceEvents: 4,
    displayBytes: 2 * MiB,
    sourceBytes: 4 * MiB,
    evictedRecords: 0,
    evictedDisplayBytes: 0,
    evictedSourceEvents: 0,
    evictedSourceBytes: 0,
  };
  const renderOptions = (visible: boolean, peer = false) => (
    <ReceiveHistoryControls
      labels={labels}
      onChange={onChange}
      value={{ maxRecords: 1000, maxBytes: 8 * MiB }}
      otherUsage={peer ? [sample] : []}
      usage={visible ? sample : undefined}
    />
  );
  const { rerender } = render(renderOptions(true));
  fireEvent.keyDown(
    screen.getByRole("combobox", { name: labels.historyCapacity }),
    { key: "ArrowDown" },
  );
  const one = await screen.findByRole("option", { name: "1 MiB" });
  expect(one).toHaveAccessibleDescription(
    "This session: trim Display records / Source events",
  );
  expect(
    screen.getByRole("option", { name: "2 MiB" }),
  ).toHaveAccessibleDescription("This session: trim Source events");
  expect(
    screen.getByRole("option", { name: "4 MiB" }),
  ).toHaveAccessibleDescription("");
  expect(onChange).not.toHaveBeenCalled();
  rerender(renderOptions(false, true));
  for (const name of ["1 MiB", "2 MiB"]) {
    expect(screen.getByRole("option", { name })).toHaveAccessibleDescription(
      "Other sessions affected: 1",
    );
  }
  expect(
    screen.getByRole("option", { name: "4 MiB" }),
  ).toHaveAccessibleDescription("");
  rerender(renderOptions(false));
  expect(
    screen.getByRole("option", { name: "1 MiB" }),
  ).toHaveAccessibleDescription("");
  expect(screen.queryByText(/This session: trim/)).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: "1 MiB" }));
  expect(onChange).toHaveBeenCalledWith({ maxRecords: 1000, maxBytes: MiB });
});
