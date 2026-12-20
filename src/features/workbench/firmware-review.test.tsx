import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { FirmwareReview } from "./firmware-review";

afterEach(cleanup);

it("requires a fresh Enter at both stages of firmware confirmation", async () => {
  const t = createTranslator(en);
  const start = vi.fn();
  render(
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
      range={{ start: 0, end: 4096 }}
      invalidRange="Invalid range"
      description="Test flash"
      start={start}
    />,
  );
  const button = (name: string) => screen.getByRole("button", { name });
  function checkKeys(target: HTMLElement) {
    for (const input of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      expect(fireEvent.keyDown(target, { key: "Enter", ...input })).toBe(false);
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
  fireEvent.click(button(t("workbench.cancel")));
  expect(start).not.toHaveBeenCalled();
});
