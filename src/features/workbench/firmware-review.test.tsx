import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostContextValue } from "@/providers/host-context";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { FirmwareReview } from "./firmware-review";
import * as native from "@/lib/tauri";
import { useFirmwareFile } from "./firmware-fields";
import { WorkbenchBeforeLeave } from "./workbench-dialog-exit";

const fileMetadata = vi.fn<HostContextValue["fileMetadata"]>();
vi.mock("@/providers/host-context", () => ({
  useHost: () => ({ fileMetadata }),
}));
const digest = "0123456789abcdef".repeat(4);
const current: native.SelectedFileResource = {
  name: "current.bin",
  mime: "application/octet-stream",
  length: "4",
  reference: { kind: "file", hostId: "host", id: "current", revision: "1" },
};
const metadata = {
  fileRef: current.reference,
  purpose: "read_file" as const,
  length: current.length,
  fingerprint: digest,
};
afterEach(() => {
  fileMetadata.mockReset();
  cleanup();
  vi.restoreAllMocks();
});

it("discards a late selection if the workbench stays open after a leave request", async () => {
  const listeners = new Set<() => void>();
  let finish!: (file: native.SelectedFileResource) => void;
  const pending = new Promise<native.SelectedFileResource>((resolve) => {
    finish = resolve;
  });
  fileMetadata.mockResolvedValueOnce(metadata);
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
  expect(result.current.file).toEqual({ ...current, fingerprint: digest });
  expect(fileMetadata).toHaveBeenCalledTimes(1);
  expect(result.current.stopped).toBe(false);
  expect(choose).toHaveBeenCalledTimes(2);
});

it("ignores a stopped digest after the user picks a same-name replacement", async () => {
  const replacement = {
    ...current,
    reference: { ...current.reference, id: "replacement" },
  };
  vi.spyOn(native, "chooseFileResource")
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce(replacement);
  let finish!: (value: typeof metadata) => void;
  fileMetadata
    .mockImplementationOnce(
      () =>
        new Promise<typeof metadata>((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({
      ...metadata,
      fileRef: replacement.reference,
      fingerprint: "b".repeat(64),
    });
  const { result } = renderHook(() => useFirmwareFile("1", "host"));
  let pending!: Promise<void>;
  await act(async () => {
    pending = result.current.pick();
  });
  expect(result.current.picking).toBe(true);
  const signal = fileMetadata.mock.calls[0]![1]!;
  act(() => result.current.stopWaiting());
  expect(signal.aborted).toBe(true);
  await act(() => result.current.pick());
  await act(async () => {
    finish(metadata);
    await pending;
  });
  expect(result.current.file).toEqual({
    ...replacement,
    fingerprint: "b".repeat(64),
  });
  expect(result.current.picking).toBe(false);
});

it.each([{ length: "5" }, { purpose: "capture_source" as const }])(
  "drops an old image when the new file metadata does not match %o",
  async (change) => {
    vi.spyOn(native, "chooseFileResource").mockResolvedValue(current);
    fileMetadata
      .mockResolvedValueOnce(metadata)
      .mockResolvedValueOnce({ ...metadata, ...change });
    const { result } = renderHook(() => useFirmwareFile("1", "host"));
    await act(() => result.current.pick());
    expect(result.current.file?.fingerprint).toBe(digest);
    await act(() => result.current.pick());
    expect(result.current.file).toBeUndefined();
    expect(result.current.pickError).toBe("SOURCE_CHANGED");
  },
);

it("requires a fresh Enter at both stages of firmware confirmation", async () => {
  const t = createTranslator(en);
  const start = vi.fn();
  const form = (end: number, fingerprint = digest, id = "image") => (
    <FirmwareReview
      t={t}
      filePicker={{
        file: {
          name: "test.bin",
          fingerprint,
          length: "4",
          mime: "application/octet-stream",
          reference: {
            kind: "file",
            hostId: "host",
            id,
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
  expect(screen.getByText(digest)).not.toBeVisible();
  fireEvent.click(screen.getByText(t("workbench.firmware.checkFile")));
  expect(screen.getByText(digest)).toBeVisible();
  for (const updated of [
    form(4096, digest, "replacement"),
    form(4096, "b".repeat(64)),
  ]) {
    const stale = button(t("workbench.firmware.start"));
    view.rerender(updated);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(stale);
    expect(start).not.toHaveBeenCalled();
    view.rerender(form(4096));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button(t("workbench.firmware.review")));
    await screen.findByRole("dialog");
  }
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
