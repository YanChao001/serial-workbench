import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundSelection } from "@serial-workbench/contracts";
import type { MediaPort, SelectedMedia } from "@/lib/media";
import { CustomBackgroundPicker } from "./custom-background-picker";
import {
  browserClientStateStore,
  DEFAULT_CLIENT_STATE,
} from "@/lib/client-settings";

const state = vi.hoisted(() => ({
  settings: {
    background: { kind: "preset", value: "plain" } as BackgroundSelection,
  },
  update: vi.fn(),
  persistence: "saved",
  media: undefined as MediaPort | undefined,
}));
vi.mock("@/providers/settings", () => ({ useSettings: () => state }));
vi.mock("@/lib/tauri", () => ({ isTauri: () => false }));
vi.mock("@/providers/i18n", () => ({
  useI18n: () => ({
    t: (key: string, values?: { name?: string }) =>
      key + (values?.name ? `: ${values.name}` : ""),
  }),
}));
const chosen: SelectedMedia = {
  reference: { hostId: "host", kind: "file", id: "image", revision: "1" },
  name: "sky.webp",
  mime: "image/webp",
  length: "100",
};
beforeEach(() => {
  sessionStorage.clear();
  state.settings.background = {
    kind: "media",
    reference: chosen.reference,
    fit: "contain",
  };
  state.media = undefined;
  state.update.mockReset();
});
async function ready() {
  const button = screen.getByRole("button", {
    name: "settings.importBackground",
  });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}
function pendingSelection() {
  let finish!: (result: SelectedMedia) => void;
  const response = new Promise<SelectedMedia>((resolve) => {
    finish = resolve;
  });
  const choose = vi.fn<MediaPort["choose"]>(() => response);
  state.media = {
    choose,
    resolve: vi
      .fn<MediaPort["resolve"]>()
      .mockRejectedValue({ code: "MEDIA_NOT_FOUND" }),
  };
  return { choose, finish };
}
afterEach(cleanup);
describe("authorized media selection", () => {
  it("preserves existing media when the service is not connected", () => {
    render(<CustomBackgroundPicker />);
    expect(
      screen.getByRole("button", { name: "settings.importBackground" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "settings.mediaUnavailable",
    );
    expect(state.update).not.toHaveBeenCalled();
  });
  it("saves the authorized reference and retains fit without embedding media bytes", async () => {
    state.settings.background = {
      kind: "media",
      reference: { ...chosen.reference, id: "previous" },
      fit: "contain",
    };
    const choose = vi.fn(async () => chosen);
    state.media = {
      choose,
      resolve: vi
        .fn<MediaPort["resolve"]>()
        .mockRejectedValue({ code: "MEDIA_NOT_FOUND" }),
    };
    render(<CustomBackgroundPicker />);
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "settings.importBackground" }),
    );
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        background: {
          kind: "media",
          reference: chosen.reference,
          fit: "contain",
        },
      }),
    );
    expect(choose).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(browserClientStateStore().read().state.gallery).toEqual([
      { reference: chosen.reference, name: chosen.name },
    ]);
  });
  it("leaves selection untouched after chooser cancellation or error", async () => {
    const choose = vi
      .fn<MediaPort["choose"]>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce({ code: "FILE_DENIED" });
    state.media = {
      choose,
      resolve: vi
        .fn<MediaPort["resolve"]>()
        .mockRejectedValue({ code: "MEDIA_NOT_FOUND" }),
    };
    render(<CustomBackgroundPicker />);
    await ready();
    const button = screen.getByRole("button", {
      name: "settings.importBackground",
    });
    fireEvent.click(button);
    await waitFor(() =>
      expect(button).not.toHaveAttribute("aria-disabled", "true"),
    );
    fireEvent.click(button);
    await screen.findByRole("alert");
    expect(state.update).not.toHaveBeenCalled();
  });
  it("aborts and ignores late chooser results after unmount", async () => {
    const { choose, finish } = pendingSelection();
    const view = render(<CustomBackgroundPicker />);
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "settings.importBackground" }),
    );
    view.unmount();
    expect(choose.mock.calls[0]?.[0]?.aborted).toBe(true);
    await act(async () => finish(chosen));
    expect(state.update).not.toHaveBeenCalled();
  });
  it("keeps a later background choice even when the user returns to the initial value", async () => {
    const original = state.settings.background;
    const { choose, finish } = pendingSelection();
    const view = render(<CustomBackgroundPicker />);
    const button = await ready();
    button.focus();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(choose).toHaveBeenCalledOnce();
    expect(button).toHaveFocus();
    state.settings.background = { kind: "preset", value: "plain" };
    view.rerender(<CustomBackgroundPicker />);
    state.settings.background = original;
    view.rerender(<CustomBackgroundPicker />);
    await act(async () =>
      finish({
        ...chosen,
        reference: { ...chosen.reference, id: "late" },
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "settings.wallpaperKept",
    );
    expect(state.update).not.toHaveBeenCalled();
    expect(
      browserClientStateStore().read().state.gallery[0]?.reference.id,
    ).toBe("late");
  });
  it("does not mistake a recreated selection for a new user choice", async () => {
    const { finish } = pendingSelection();
    const view = render(<CustomBackgroundPicker />);
    fireEvent.click(await ready());
    state.settings.background = structuredClone(state.settings.background);
    view.rerender(<CustomBackgroundPicker />);
    await act(async () =>
      finish({
        ...chosen,
        reference: { ...chosen.reference, id: "new" },
      }),
    );
    expect(state.update).toHaveBeenCalledOnce();
    expect(state.update).toHaveBeenCalledWith({
      background: {
        kind: "media",
        reference: { ...chosen.reference, id: "new" },
        fit: "contain",
      },
    });
  });
  it("refreshes a concurrently filled gallery and prevents further picker grants", async () => {
    const { choose, finish } = pendingSelection();
    render(<CustomBackgroundPicker />);
    const button = await ready();
    fireEvent.click(button);
    const gallery = Array.from({ length: 24 }, (_, i) => ({
      reference: { ...chosen.reference, id: "file-" + i },
      name: "Card " + i,
    }));
    const store = browserClientStateStore();
    store.save({ ...DEFAULT_CLIENT_STATE, gallery }, "0");
    await act(async () => finish(chosen));
    await screen.findByText("settings.libraryFull");
    expect(screen.getAllByRole("listitem")).toHaveLength(24);
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(choose).toHaveBeenCalledOnce();
    expect(store.read().state.gallery).toEqual(gallery);
    expect(state.update).not.toHaveBeenCalled();
  });
  it("changes fit on the same reference", () => {
    render(<CustomBackgroundPicker />);
    fireEvent.click(
      screen.getByRole("radio", { name: "settings.backgroundCover" }),
    );
    expect(state.update).toHaveBeenCalledWith({
      background: { kind: "media", reference: chosen.reference, fit: "cover" },
    });
  });
  it("allows choosing after the Host media port changes and ignores the retired chooser", async () => {
    const { finish } = pendingSelection();
    const view = render(<CustomBackgroundPicker />);
    await ready();
    fireEvent.click(
      screen.getByRole("button", { name: "settings.importBackground" }),
    );
    const next = vi.fn<MediaPort["choose"]>().mockResolvedValue(null);
    state.media = {
      choose: next,
      resolve: vi
        .fn<MediaPort["resolve"]>()
        .mockRejectedValue({ code: "MEDIA_NOT_FOUND" }),
    };
    view.rerender(<CustomBackgroundPicker />);
    const button = screen.getByRole("button", {
      name: "settings.importBackground",
    });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(next).toHaveBeenCalledOnce());
    await act(async () => finish(chosen));
    expect(state.update).not.toHaveBeenCalled();
  });
  it("restores gallery entries and renames/removes only client metadata", async () => {
    browserClientStateStore().save(
      {
        ...DEFAULT_CLIENT_STATE,
        gallery: [{ reference: chosen.reference, name: "Cloud" }],
        drafts: { view: "unsent" },
      },
      "0",
    );
    state.media = {
      choose: vi.fn(),
      resolve: vi.fn(async () => ({
        url: "blob:image",
        mime: "image/webp",
        name: "image",
        dispose: vi.fn(),
      })),
    };
    render(<CustomBackgroundPicker />);
    await screen.findByRole("button", {
      name: "settings.chooseWallpaper: Cloud",
    });
    const rename = screen.getByRole("button", {
      name: "settings.renameWallpaper: Cloud",
    });
    rename.focus();
    fireEvent.click(rename);
    fireEvent.change(
      screen.getByRole("textbox", { name: "settings.wallpaperName" }),
      { target: { value: "Renamed" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    await screen.findByRole("button", {
      name: "settings.chooseWallpaper: Renamed",
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "settings.renameWallpaper: Renamed",
        }),
      ).toHaveFocus(),
    );
    const remove = screen.getByRole("button", {
      name: "settings.deleteWallpaper: Renamed",
    });
    remove.focus();
    fireEvent.click(remove);
    expect(screen.getByRole("button", { name: "common.cancel" })).toHaveFocus();
    expect(browserClientStateStore().read().state.gallery).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "settings.removeWallpaper" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: "settings.chooseWallpaper: Renamed",
        }),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "settings.importBackground" }),
      ).toHaveFocus(),
    );
    expect(browserClientStateStore().read().state).toMatchObject({
      gallery: [],
      drafts: { view: "unsent" },
    });
    expect(state.update).not.toHaveBeenCalled();
  });
  it("protects a rename during composition and reloads an externally changed entry without overwriting it", async () => {
    const store = browserClientStateStore();
    const entry = { name: "Before", reference: chosen.reference };
    store.save({ ...DEFAULT_CLIENT_STATE, gallery: [entry] }, "0");
    render(<CustomBackgroundPicker />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "settings.renameWallpaper: Before",
      }),
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Draft" } });
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(
      false,
    );
    fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
    expect(input).toHaveValue("Draft");
    const newer = { ...entry, name: "Other" };
    store.save({ ...DEFAULT_CLIENT_STATE, gallery: [newer] }, "1");
    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "settings.wallpaperChanged",
    );
    expect(input).toHaveValue("Draft");
    expect(store.read().state.gallery).toEqual([newer]);
    fireEvent.click(
      screen.getByRole("button", { name: "settings.reloadGallery" }),
    );
    await screen.findByRole("button", {
      name: "settings.renameWallpaper: Other",
    });
    expect(state.update).not.toHaveBeenCalled();
  });
  it("keeps corrupt gallery bytes and disables import until a successful retry", async () => {
    const store = browserClientStateStore();
    store.save(
      {
        ...DEFAULT_CLIENT_STATE,
        gallery: [{ reference: chosen.reference, name: "Cloud" }],
      },
      "0",
    );
    const key = sessionStorage.key(0)!;
    const original = sessionStorage.getItem(key)!;
    sessionStorage.setItem(key, original.slice(0, -2));
    state.media = {
      choose: vi.fn(),
      resolve: vi
        .fn<MediaPort["resolve"]>()
        .mockRejectedValue({ code: "MEDIA_NOT_FOUND" }),
    };
    render(<CustomBackgroundPicker />);
    await screen.findByRole("alert");
    expect(
      screen.getByRole("button", { name: "settings.importBackground" }),
    ).toBeDisabled();
    expect(sessionStorage.getItem(key)).toBe(original.slice(0, -2));
    sessionStorage.setItem(key, original);
    fireEvent.click(screen.getByRole("button", { name: "common.retry" }));
    await ready();
  });
});
