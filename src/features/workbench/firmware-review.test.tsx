import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { FirmwareReview } from "./firmware-review";
import * as native from "@/lib/tauri";
import { useFirmwareFile } from "./firmware-fields";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("discards a late selection if the workbench stays open after a leave request", async () => {
  const listeners = new Set<() => void>();
  let finish!: (file: native.SelectedFileResource) => void;
  const pending = new Promise<native.SelectedFileResource>((resolve) => {
    finish = resolve;
  });
  const current: native.SelectedFileResource = {
    name: "current.bin",
    mime: "application/octet-stream",
    length: "4",
    reference: { kind: "file", hostId: "host", id: "current", revision: "1" },
  };
  const choose = vi
    .spyOn(native, "chooseFileResource")
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(current);
  const { result } = renderHook(() => useFirmwareFile("1", "host"), {
    wrapper: ({ children }) => (
      <WorkbenchBeforeLeave.Provider value={listeners}>
        {children}
      </WorkbenchBeforeLeave.Provider>
    ),
  });
  let first!: Promise<void>;
  act(() => {
    first = result.current.pick();
  });
  expect(result.current.picking).toBe(true);
  act(() => listeners.forEach((stop) => stop()));
  expect(result.current.picking).toBe(false);
  expect(result.current.stopped).toBe(true);
  await act(() => result.current.pick());
  await act(async () => {
    finish({
      ...current,
      name: "obsolete.bin",
      reference: { ...current.reference, id: "old" },
    });
    await first;
  });
  expect(result.current.file).toEqual(current);
  expect(result.current.stopped).toBe(false);
  expect(choose).toHaveBeenCalledTimes(2);
});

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
        stopped: false,
        stopWaiting: vi.fn(),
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
