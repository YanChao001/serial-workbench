import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { FirmwareReview } from "./firmware-review";

afterEach(cleanup);

it("requires a fresh Enter at both stages of firmware confirmation", async () => {
  const t = createTranslator(en);
  const start = vi.fn();
  const form = (end: number) => (
    <FirmwareReview
      t={t}
      filePicker={{
        file: {
          name: "test.bin",
          length: "4",
          mime: "application/octet-stream",
          reference: {
            kind: "file",
            hostId: "host",
            id: "image",
            revision: "1",
          },
        },
        picking: false,
        pickError: undefined,
        pick: vi.fn(),
        reset: vi.fn(),
      }}
      range={{ start: 0, end }}
      invalidRange="Invalid range"
      description="Test flash"
      start={start}
    />
  );
  const view = render(form(4096));
  const button = (name: string) => screen.getByRole("button", { name });
  function checkKeys(target: HTMLElement) {
    for (const input of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      for (const key of ["Enter", " "])
        expect(fireEvent.keyDown(target, { key, ...input })).toBe(false);
    }
    expect(fireEvent.keyDown(target, { key: "Enter" })).toBe(true);
  }
  const review = button(t("workbench.firmware.review"));
  checkKeys(review);
  fireEvent.click(review);
  await screen.findByRole("dialog");
  checkKeys(button(t("workbench.cancel")));
  checkKeys(button(t("workbench.firmware.start")));
  expect(start).not.toHaveBeenCalled();
  view.rerender(form(8192));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(form(4096));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(review).not.toBeInTheDocument();
  fireEvent.click(button(t("workbench.firmware.review")));
  await screen.findByRole("dialog");
  fireEvent.click(button(t("workbench.cancel")));
  expect(start).not.toHaveBeenCalled();
});
