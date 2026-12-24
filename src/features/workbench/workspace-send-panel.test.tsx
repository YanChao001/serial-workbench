import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaults } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import { createDraftStore } from "./draft-store";
import {
  CheckedSendPanel,
  createSendAccess,
  WorkspaceDraftRegistration,
  WorkspaceSendPanel,
} from "./workspace-send-panel";
import {
  UnsavedWorkProvider,
  UnsavedWorkScope,
  useRequestLeave,
} from "@/providers/unsaved-work";
import { labels, operation, session } from "./test-fixtures";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function chooseEnding(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: labels.lineEnding }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name }), { key: "Enter" });
}

function customEndingDraft() {
  const drafts = createDraftStore({ first: "A" });
  const send = vi.fn().mockResolvedValue(operation());
  const preview = vi.fn();
  const current = session();
  const panel = (bytesBase64: string) => (
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <WorkspaceSendPanel
        drafts={drafts}
        draftKey="first"
        session={current}
        labels={labels}
        onSend={send}
        onPreviewChange={preview}
        terminalSettings={{
          ...defaults.settings.terminal,
          lineEnding: { kind: "custom", bytesBase64 },
        }}
        presentationLabels={{
          customLineEnding: "Custom",
          customLineEndingHex: "Custom ending (HEX)",
        }}
      />
    </I18nContext.Provider>
  );
  const view = render(panel("AP8K"));
  const update = (value: string) => view.rerender(panel(value));
  return { drafts, send, preview, update };
}

it("uses the latest global custom bytes after switching endings or restoring a command override", async () => {
  vi.useFakeTimers();
  const { drafts, send, preview, update } = customEndingDraft();
  function expectPreview(...suffix: number[]) {
    act(() => vi.advanceTimersByTime(150));
    expect(preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ bytes: Uint8Array.of(65, ...suffix) }),
    );
  }
  chooseEnding("LF");
  expectPreview(10);
  chooseEnding("Custom");
  expectPreview(0, 255, 10);
  chooseEnding("LF");
  update("DQo=");
  chooseEnding("Custom");
  expectPreview(13, 10);
  act(() =>
    drafts.useCommand("first", {
      summary: { id: "cmd", groupId: "group", name: "A", note: "" },
      body: "A",
      mode: "text",
      encoding: "utf-8",
      lineEnding: { kind: "custom", bytesBase64: "AA==" },
    }),
  );
  update("AP8K");
  expectPreview(0);
  fireEvent.click(
    screen.getByRole("button", { name: /Restore send line ending/ }),
  );
  expectPreview(0, 255, 10);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
  });
  expect(send.mock.calls[0]?.[0]).toEqual(Uint8Array.of(65, 0, 255, 10));
});

it.each(["", "0d A"])(
  "preserves an explicit custom draft %j across changes to the global ending",
  (customHex) => {
    const { drafts, update } = customEndingDraft();
    act(() => drafts.changeEnding("first", { kind: "custom", customHex }));
    chooseEnding("LF");
    update("DQo=");
    chooseEnding("Custom");
    const button = screen.getByRole("button", { name: labels.send });
    if (customHex) expect(button).toBeDisabled();
    else {
      expect(button).toBeEnabled();
      expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent(
        "1 B",
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(
      screen.getByRole("textbox", { name: "Custom ending (HEX)" }),
    ).toHaveValue(customHex);
  },
);

it("keeps manual endings with each remounted draft, including unfinished custom HEX", async () => {
  const drafts = createDraftStore({ first: "AT", second: "B" });
  const send = vi.fn().mockResolvedValue(operation());
  const panel = (key: string) => (
    <WorkspaceSendPanel
      key={key}
      drafts={drafts}
      draftKey={key}
      session={session()}
      labels={labels}
      presentationLabels={{
        customLineEnding: "Custom",
        customLineEndingHex: "Custom ending (HEX)",
      }}
      onSend={send}
    />
  );
  const view = render(panel("first"));
  chooseEnding("CRLF");
  const count = () => screen.getByLabelText(labels.draftByteCount);
  expect(count()).toHaveTextContent("4 B");
  view.rerender(panel("second"));
  expect(count()).toHaveTextContent("1 B");
  chooseEnding("Custom");
  const customInput = () => {
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    return screen.getByRole("textbox", { name: "Custom ending (HEX)" });
  };
  fireEvent.change(customInput(), { target: { value: "0d  A" } });
  expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
  view.rerender(panel("first"));
  expect(count()).toHaveTextContent("4 B");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
  });
  expect(send.mock.calls[0]?.[0]).toEqual(new Uint8Array([65, 84, 13, 10]));
  view.rerender(panel("second"));
  expect(customInput()).toHaveValue("0d  A");
  expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
  expect(drafts.isDirty()).toBe(false);
});

it("skips unchanged permission renders but immediately applies denial and invalidates old bytes", () => {
  vi.useFakeTimers();
  const drafts = createDraftStore({ first: "A" });
  const access = createSendAccess();
  const readLabel = vi.fn(() => labels.draftByteCount);
  const current = session();
  const publish: ((allowed: boolean) => void)[] = [];
  render(
    <CheckedSendPanel
      access={access}
      drafts={drafts}
      draftKey="first"
      session={current}
      target={{
        hostId: "host",
        kind: "session",
        id: current.sessionId,
        sessionId: current.sessionId,
        sessionEpoch: current.sessionEpoch,
      }}
      allowShortcut
      writeWaitMode="automatic"
      permissionAllowed
      watchActions={(inputs, listener) => {
        publish.push((allowed) =>
          listener(
            inputs.map((input) => ({
              input,
              result: {
                actionId: input.actionId,
                target: input.target,
                allowed,
              },
              error: null,
            })),
          ),
        );
        return () => {};
      }}
      labels={{
        ...labels,
        get draftByteCount() {
          return readLabel();
        },
      }}
      onSend={vi.fn()}
    />,
  );
  const button = screen.getByRole("button", { name: labels.send });
  expect(readLabel).toHaveBeenCalled();
  readLabel.mockClear();
  act(() => vi.advanceTimersByTime(150));
  expect(access.bytes()).toEqual(new Uint8Array([65]));
  act(() => publish[0]!(true));
  expect(readLabel).not.toHaveBeenCalled();
  act(() => publish[0]!(false));
  expect(button).toBeDisabled();
  expect(access.denied()).toBe(true);
  act(() => publish[0]!(true));
  expect(button).toBeEnabled();
  fireEvent.input(screen.getByRole("textbox", { name: labels.draft }), {
    target: { value: "B" },
  });
  expect(access.bytes()).toBeUndefined();
  act(() => publish[0]!(false));
  expect(access.denied()).toBe(false);
  act(() => vi.advanceTimersByTime(150));
  expect(access.bytes()).toEqual(new Uint8Array([66]));
  act(() => publish[1]!(false));
  expect(button).toBeDisabled();
  fireEvent.input(screen.getByRole("textbox", { name: labels.draft }), {
    target: { value: "C" },
  });
  expect(button).toBeDisabled();
  act(() => vi.advanceTimersByTime(150));
  act(() => publish[1]!(true));
  expect(button).toBeDisabled();
  act(() => publish[2]!(true));
  expect(button).toBeEnabled();
});

it("skips read-only checks and separates denied grants by target and epoch", () => {
  vi.useFakeTimers();
  const drafts = createDraftStore({ first: "PRIVATE" });
  const access = createSendAccess();
  const send = vi.fn();
  const observe = vi.fn();
  let deny = false;
  function panel(hostId: string, epoch: string, readOnly = false) {
    const current = { ...session(), sessionEpoch: epoch, readOnly };
    return (
      <CheckedSendPanel
        access={access}
        drafts={drafts}
        draftKey="first"
        session={current}
        target={{
          hostId,
          kind: "session",
          id: current.sessionId,
          sessionId: current.sessionId,
          sessionEpoch: current.sessionEpoch,
        }}
        allowShortcut
        writeWaitMode="automatic"
        permissionAllowed
        labels={labels}
        onSend={send}
        watchActions={(inputs, listener) => {
          observe(inputs);
          if (deny)
            listener(
              inputs.map((input) => ({
                input,
                result: {
                  actionId: input.actionId,
                  target: input.target,
                  allowed: false,
                },
                error: null,
              })),
            );
          return () => {};
        }}
      />
    );
  }
  const view = render(panel("a", "1", true));
  act(() => vi.advanceTimersByTime(300));
  expect(observe).not.toHaveBeenCalled();
  for (const [host, epoch] of [
    ["a", "1"],
    ["b", "1"],
    ["b", "2"],
  ] as const) {
    deny = false;
    view.rerender(panel(host, epoch));
    expect(access.denied()).toBe(false);
    deny = true;
    view.rerender(panel(host, epoch));
    expect(access.denied()).toBe(true);
    view.rerender(panel(host, epoch, true));
    expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
  }
  expect(send).not.toHaveBeenCalled();
});

it("encodes ASCII permission previews after the quiet interval and sends current edits immediately", async () => {
  vi.useFakeTimers();
  const encoded = vi.spyOn(TextEncoder.prototype, "encode");
  const drafts = createDraftStore({ first: "A" });
  const send = vi.fn().mockResolvedValue(operation());
  const observed = vi.fn();
  render(
    <WorkspaceSendPanel
      drafts={drafts}
      draftKey="first"
      session={session()}
      labels={labels}
      onSend={send}
      onPreviewChange={observed}
    />,
  );
  encoded.mockClear();
  const input = screen.getByRole("textbox", { name: labels.draft });
  fireEvent.input(input, { target: { value: "AT" } });
  fireEvent.input(input, { target: { value: "AT+GMR" } });
  expect(drafts.get("first")).toBe("AT+GMR");
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("6 B");
  expect(
    encoded.mock.calls.filter(([text]) => text === "AT" || text === "AT+GMR"),
  ).toHaveLength(0);
  act(() => vi.advanceTimersByTime(149));
  expect(observed).toHaveBeenLastCalledWith(null);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
  });
  const expected = new Uint8Array([65, 84, 43, 71, 77, 82]);
  expect(send.mock.calls[0]?.[0]).toEqual(expected);
  act(() => vi.advanceTimersByTime(1));
  expect(observed).toHaveBeenLastCalledWith(
    expect.objectContaining({ bytes: expected }),
  );
  expect(encoded.mock.calls.filter(([text]) => text === "AT+GMR")).toHaveLength(
    2,
  );
});

it("keeps workspace save controls in sync without rendering the workspace on the first edit", () => {
  const drafts = createDraftStore({ first: "", second: "keep" });
  let parentRenders = 0;
  function Workspace() {
    parentRenders++;
    return (
      <>
        <WorkspaceDraftRegistration
          drafts={drafts}
          label={labels.draft}
          save={vi.fn()}
        />
        <WorkspaceSendPanel
          onSaveDrafts={vi.fn()}
          drafts={drafts}
          draftKey="first"
          labels={labels}
          onSend={vi.fn()}
        />
      </>
    );
  }
  render(<Workspace />);
  const before = parentRenders;
  const save = screen.getByRole("button", { name: labels.saveDrafts });
  expect(save).toBeDisabled();
  const input = screen.getByRole("textbox", { name: labels.draft });
  const scrollTop = vi.spyOn(input, "scrollTop", "get");
  fireEvent.change(input, { target: { value: "0" } });
  expect(save).toBeEnabled();
  for (let count = 2; count <= 20; count++)
    fireEvent.change(input, { target: { value: "0".repeat(count) } });
  expect(input).toHaveValue("0".repeat(20));
  expect(scrollTop).not.toHaveBeenCalled();
  fireEvent.scroll(input);
  expect(scrollTop).toHaveBeenCalled();
  expect(drafts.get("first")).toBe("0".repeat(20));
  expect(drafts.get("second")).toBe("keep");
  act(() => drafts.discard());
  expect(save).toBeDisabled();
  act(() => drafts.change("second", "other"));
  expect(save).toBeEnabled();
  expect(input).toHaveValue("");
  expect(parentRenders).toBe(before);
});

it("keeps a newer edit registered when the previous draft finishes saving during leave", async () => {
  const drafts = createDraftStore({ first: "" });
  const saved: string[] = [];
  const done = vi.fn();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  async function save() {
    const snapshot = drafts.snapshot();
    saved.push(snapshot.first!);
    await drafts.trackSave(snapshot, pending);
  }
  function Leave() {
    const leave = useRequestLeave();
    return (
      <button onClick={() => void leave("workbench").then(done)}>Leave</button>
    );
  }
  render(
    <I18nContext.Provider value={{ language: "en", t: createTranslator(en) }}>
      <UnsavedWorkProvider>
        <Leave />
        <UnsavedWorkScope scope="workbench">
          <WorkspaceDraftRegistration
            drafts={drafts}
            label={labels.draft}
            save={save}
          />
        </UnsavedWorkScope>
      </UnsavedWorkProvider>
    </I18nContext.Provider>,
  );
  act(() => drafts.change("first", "original"));
  fireEvent.click(screen.getByRole("button", { name: "Leave" }));
  const confirm = await screen.findByRole("button", {
    name: "Save and continue",
  });
  fireEvent.click(confirm);
  expect(saved).toEqual(["original"]);
  act(() => drafts.change("first", "newer"));
  await act(async () => {
    release();
    await pending;
  });
  expect(drafts.isDirty()).toBe(true);
  expect(done).not.toHaveBeenCalled();
  expect(confirm).toBeEnabled();
  await act(async () => {
    fireEvent.click(confirm);
  });
  expect(saved).toEqual(["original", "newer"]);
  expect(drafts.isDirty()).toBe(false);
  expect(done).toHaveBeenCalledWith(true);
});

it("preserves native selection and composition while syncing external draft resets and view changes", () => {
  const drafts = createDraftStore({ first: "before", second: "other view" });
  const send = vi.fn();
  const props = { drafts, labels, onSend: send, session: session() };
  const view = render(<WorkspaceSendPanel {...props} draftKey="first" />);
  const input = screen.getByRole("textbox", { name: labels.draft });
  if (!(input instanceof HTMLTextAreaElement))
    throw new Error("Missing draft input");
  input.focus();
  input.setSelectionRange(1, 3);
  view.rerender(<WorkspaceSendPanel {...props} draftKey="first" />);
  expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);

  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "中文草稿" } });
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true, isComposing: true });
  expect(send).not.toHaveBeenCalled();
  expect(input).toHaveValue("中文草稿");
  expect(drafts.get("first")).toBe("中文草稿");
  fireEvent.compositionEnd(input, { data: "中文草稿" });

  act(() => drafts.discard());
  expect(input).toHaveValue("before");
  view.rerender(<WorkspaceSendPanel {...props} draftKey="second" />);
  expect(input).toHaveValue("other view");
  act(() => drafts.change("second", "externally replaced"));
  expect(input).toHaveValue("externally replaced");
});

it("coalesces permission previews and clears only the current local draft with focus restored", () => {
  vi.useFakeTimers();
  const drafts = createDraftStore({ first: "A", second: "keep" });
  const observed = vi.fn();
  render(
    <WorkspaceSendPanel
      drafts={drafts}
      draftKey="first"
      labels={labels}
      onSend={vi.fn()}
      onPreviewChange={observed}
    />,
  );
  const input = screen.getByRole("textbox", { name: labels.draft });
  for (const value of ["AB", "ABC", "latest"])
    fireEvent.change(input, { target: { value } });
  act(() => vi.advanceTimersByTime(149));
  expect(observed.mock.calls).toEqual([[null]]);
  act(() => vi.advanceTimersByTime(1));
  expect(observed).toHaveBeenLastCalledWith(
    expect.objectContaining({ bytes: new TextEncoder().encode("latest") }),
  );
  fireEvent.change(input, { target: { value: "pending" } });
  expect(observed).toHaveBeenLastCalledWith(null);
  fireEvent.click(screen.getByRole("button", { name: labels.clearDraft }));
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(
    screen.getByRole("button", { name: labels.clearDraft }),
  ).toBeDisabled();
  expect(drafts.snapshot()).toEqual({ first: "", second: "keep" });
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("0 B");
  act(() => vi.advanceTimersByTime(500));
  expect(observed.mock.calls.filter(([bytes]) => bytes !== null)).toHaveLength(
    1,
  );
  expect(observed).toHaveBeenCalledTimes(3);
  expect(observed).toHaveBeenLastCalledWith(null);
});

it("sends the current view immediately and cancels the previous view's pending preview", async () => {
  vi.useFakeTimers();
  const drafts = createDraftStore({ first: "A", second: "B" });
  const observed = vi.fn();
  const send = vi.fn().mockResolvedValue(operation());
  const props = {
    drafts,
    labels,
    onSend: send,
    onPreviewChange: observed,
    session: session(),
  };
  const view = render(
    <WorkspaceSendPanel key="first" {...props} draftKey="first" />,
  );
  fireEvent.change(screen.getByRole("textbox", { name: labels.draft }), {
    target: { value: "unsaved first" },
  });
  view.rerender(
    <WorkspaceSendPanel key="second" {...props} draftKey="second" />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
  });
  expect(send.mock.calls[0]?.[0]).toEqual(new TextEncoder().encode("B"));
  expect(drafts.get("first")).toBe("unsaved first");
  act(() => vi.advanceTimersByTime(150));
  expect(observed.mock.calls.filter(([bytes]) => bytes !== null)).toEqual([
    [expect.objectContaining({ bytes: new TextEncoder().encode("B") })],
  ]);
});
