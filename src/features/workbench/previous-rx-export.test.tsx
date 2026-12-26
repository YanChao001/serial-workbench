import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { saveTextExport } from "@/lib/tauri";
import { PreviousRxExport } from "./previous-rx-export";
import { rx, txItem } from "./test-fixtures";

vi.mock("@/lib/tauri", () => ({
  isTauri: () => true,
  saveTextExport: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function panel(items = [rx("QQ==", "0", "1")]) {
  return (
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <PreviousRxExport items={items} sessionEpoch="1" trimmed />
    </I18nContext>
  );
}
const trigger = () =>
  screen.getByRole("button", { name: "Export previous RX" });

it("clears the previous receipt during a retry and after cancellation", async () => {
  let cancel!: () => void;
  const wait = new Promise<null>((resolve) => {
    cancel = () => resolve(null);
  });
  vi.mocked(saveTextExport)
    .mockResolvedValueOnce("file")
    .mockReturnValueOnce(wait);
  render(panel());
  const button = trigger();
  expect(fireEvent.keyDown(button, { key: "Enter", isComposing: true })).toBe(
    false,
  );
  fireEvent.click(button);
  await screen.findByText("Saved");
  fireEvent.click(button);
  fireEvent.click(button);
  expect(saveTextExport).toHaveBeenCalledTimes(2);
  expect(button).toHaveAttribute("aria-busy", "true");
  expect.soft(screen.queryByText("Saved")).toBeNull();
  await act(async () => cancel());
  expect(screen.queryByText("Saved")).toBeNull();
  expect(button).not.toHaveAttribute("aria-disabled");
  expect(button).not.toHaveAttribute("aria-busy");
});

it("does not carry a failed part into the next export", async () => {
  const bytes = btoa("x".repeat(65536));
  const rows = Array.from({ length: 100 }, (_, n) =>
    rx(bytes, String(n * 65536), String((n + 1) * 65536), String(n + 1)),
  );
  vi.mocked(saveTextExport)
    .mockRejectedValueOnce(new Error("failed"))
    .mockResolvedValueOnce("file");
  render(panel(rows));
  fireEvent.click(trigger());
  await screen.findByRole("alert");
  const parts = screen.getByRole("combobox", { name: "Export part" });
  fireEvent.keyDown(parts, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "Part 2 of 2" }));
  await waitFor(() => expect(parts).toHaveFocus());
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(trigger());
  await screen.findByText("Saved");
  const call = vi.mocked(saveTextExport).mock.calls[1]!;
  expect(call[0]).toBe("previous-rx-2-of-2.json");
  expect(JSON.parse(call[1])).toMatchObject({
    part: 2,
    parts: 2,
    sessionEpoch: "1",
    trimmed: true,
  });
});

it("keeps the epoch visible for TX-only history", () => {
  render(panel([txItem("tx")]));
  expect(screen.getByText(/Session epoch 1.*no RX/i)).toBeVisible();
  expect(screen.queryByRole("button")).toBeNull();
});
