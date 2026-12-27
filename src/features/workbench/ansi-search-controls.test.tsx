import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Terminal } from "@xterm/xterm";
import { afterEach, expect, it, vi } from "vitest";
import type { AnsiSearchResult } from "./ansi-search";
import { AnsiSearchControls } from "./ansi-search-controls";
import { requestAnsiSearch } from "./stream-search-client";
import { labels } from "./test-fixtures";

vi.mock("./stream-search-client", () => ({ requestAnsiSearch: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function terminal() {
  const subscribe = () => ({ dispose: vi.fn() });
  const line = {
    length: 3,
    translateToString: () => "abc",
    getCell: (i: number) => ({ getChars: () => "abc"[i], getWidth: () => 1 }),
  };
  return {
    cols: 3,
    buffer: {
      active: {
        length: 1,
        getLine: (row: number) => (row === 0 ? line : undefined),
      },
      onBufferChange: subscribe,
    },
    onWriteParsed: subscribe,
    onResize: subscribe,
    getSelectionPosition: vi.fn(),
    select: vi.fn(),
    scrollToLine: vi.fn(),
  } as unknown as Terminal;
}

function controls(current: Terminal) {
  return (
    <AnsiSearchControls
      terminal={current}
      isCurrent={(value) => value === current}
      labels={labels}
    />
  );
}

function startSearch() {
  const original = terminal();
  const view = render(controls(original));
  const toggle = screen.getByText(labels.ansiSearch, { selector: "summary" });
  fireEvent.click(toggle);
  const query = screen.getByRole("textbox", { name: labels.ansiSearch });
  const submit = screen.getByRole("button", { name: labels.ansiSearch });
  let finish!: (result: AnsiSearchResult) => void;
  const pending = new Promise<AnsiSearchResult>((resolve) => {
    finish = resolve;
  });
  vi.mocked(requestAnsiSearch).mockReturnValueOnce(pending);
  fireEvent.change(query, { target: { value: "a" } });
  fireEvent.click(submit);
  const signal = vi.mocked(requestAnsiSearch).mock.calls[0]![1];
  expect(signal.aborted).toBe(false);
  const finishLate = () =>
    act(async () => {
      finish({ matches: [{ line: 0, start: 0, end: 1 }] });
      await pending;
    });
  return { original, view, toggle, query, submit, signal, finishLate };
}

it("keeps a pending search on IME cancellation and retires it on commit", async () => {
  const { query, signal, finishLate, original } = startSearch();
  const edit = (value: string) =>
    fireEvent.change(query, { target: { value } });
  fireEvent.compositionStart(query);
  edit("azhong");
  expect(signal.aborted).toBe(false);
  edit("a");
  fireEvent.compositionEnd(query, { data: "" });
  expect(query).toHaveValue("a");
  expect(signal.aborted).toBe(false);
  fireEvent.compositionStart(query);
  edit("a中");
  expect(signal.aborted).toBe(false);
  fireEvent.compositionEnd(query, { data: "中" });
  expect(signal.aborted).toBe(true);
  await finishLate();
  expect(original.select).not.toHaveBeenCalled();
  expect(requestAnsiSearch).toHaveBeenCalledOnce();
});

it("does not replace the running search on a second submit", async () => {
  const { submit, signal, finishLate, original } = startSearch();
  expect(submit).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(submit);
  expect(signal.aborted).toBe(false);
  expect(requestAnsiSearch).toHaveBeenCalledOnce();
  await finishLate();
  expect(original.select).toHaveBeenCalledOnce();
  expect(submit).not.toHaveAttribute("aria-disabled");
});

it("rejects the full overlong query and ignores the previous reply", async () => {
  const { original, query, submit, signal, finishLate } = startSearch();
  const exact = "📟".repeat(512);
  fireEvent.change(query, { target: { value: exact + "!" } });
  expect(signal.aborted).toBe(true);
  expect(submit).toBeDisabled();
  fireEvent.keyDown(query, { key: "Enter" });
  await finishLate();
  expect(requestAnsiSearch).toHaveBeenCalledTimes(1);
  expect(original.select).not.toHaveBeenCalled();
  expect(query).toHaveAccessibleDescription(labels.ansiSearchTooLong);
  fireEvent.change(query, { target: { value: exact } });
  vi.mocked(requestAnsiSearch).mockResolvedValueOnce({ matches: [] });
  fireEvent.keyDown(query, { key: "Enter" });
  await screen.findByText(labels.noMatches);
  expect(vi.mocked(requestAnsiSearch).mock.calls[1]![0].query).toBe(exact);
});

it("keeps the new selection when an aborted query finishes late", async () => {
  const { original, query, submit, signal, finishLate } = startSearch();
  fireEvent.change(query, { target: { value: "b" } });
  expect(signal.aborted).toBe(true);
  vi.mocked(requestAnsiSearch).mockResolvedValueOnce({
    matches: [{ line: 0, start: 1, end: 2 }],
    truncated: true,
  });
  fireEvent.click(submit);
  await screen.findByText("1/1+");
  await finishLate();
  expect(screen.getByText("1/1+")).toBeInTheDocument();
  expect(original.select).toHaveBeenCalledExactlyOnceWith(1, 0, 1);
  expect(original.scrollToLine).toHaveBeenCalledTimes(1);
});

it("leaves composition alone and cancels on Escape before a late reply can scroll", async () => {
  const { original, query, toggle, signal, finishLate } = startSearch();
  for (const flags of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ]) {
    fireEvent.keyDown(query, { key: "Escape", ...flags });
    expect(signal.aborted).toBe(false);
  }
  fireEvent.keyDown(query, { key: "Enter" });
  expect(requestAnsiSearch).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(query, { key: "Escape" });
  expect(signal.aborted).toBe(true);
  expect(toggle).toHaveFocus();
  await finishLate();
  expect(original.scrollToLine).not.toHaveBeenCalled();
});

it("discards a late match from a replaced terminal", async () => {
  const { original, view, signal, finishLate } = startSearch();
  const replacement = terminal();
  view.rerender(controls(replacement));
  expect(signal.aborted).toBe(true);
  await finishLate();
  expect(original.select).not.toHaveBeenCalled();
  expect(replacement.select).not.toHaveBeenCalled();
  expect(screen.getByText(labels.ansiSearchChanged)).toBeInTheDocument();
});

it("does not restore results after closing the search panel", async () => {
  const { original, toggle, signal, finishLate } = startSearch();
  fireEvent.click(toggle);
  await waitFor(() => expect(signal.aborted).toBe(true));
  await finishLate();
  expect(original.select).not.toHaveBeenCalled();
  expect(screen.queryByText("1/1")).toBeNull();
  expect(screen.queryByText(labels.ansiSearchPending)).toBeNull();
});
