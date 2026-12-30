import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { defaults, TX_MAX_BYTES } from "@serial-workbench/contracts";
import type { Operation } from "@serial-workbench/contracts";
import type { LineEnding } from "@serial-workbench/contracts";
import { encodeSend, formatHex } from "@serial-workbench/host-client";
import { Toaster, toast } from "sonner";
import { clearUserLog, getUserLog } from "@/lib/user-log";
import { SendPanel, type SendPanelProps } from "./send-panel";
import { createViewSend } from "./view-send";
import * as remap from "./character-remap";
import type { SendPreprocessQuery } from "./send-preprocess";
import { labels, operation, session } from "./test-fixtures";
import type { TextSendPreview } from "@/lib/text-encoding";

function readPreview(observe: (bytes: Uint8Array | null) => void) {
  return (preview: TextSendPreview | null) =>
    observe(preview?.readBytes() ?? null);
}

it("validates mixed input live and sends the applied HEX draft with one line ending", async () => {
  const user = userEvent.setup();
  const send = vi.fn().mockResolvedValue(operation());
  const observed = vi.fn();
  const current = session();
  function Editor() {
    const [draft, setDraft] = useState("41 4");
    return (
      <SendPanel
        draft={draft}
        onDraftChange={setDraft}
        labels={labels}
        session={current}
        onSend={send}
        onPreviewChange={readPreview(observed)}
        terminalSettings={{
          ...defaults.settings.terminal,
          lineEnding: { kind: "lf" },
        }}
      />
    );
  }
  render(<Editor />);

  await user.click(screen.getByRole("button", { name: labels.mixedSendInput }));
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: labels.mixedSendInput,
  });
  const apply = screen.getByRole("button", { name: labels.mixedSendUseHex });
  expect(apply).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Invalid mixed input at character 4" }),
  );
  expect(input.selectionStart).toBe(3);
  expect(input.selectionEnd).toBe(4);
  fireEvent.change(input, { target: { value: String.raw`41 "B" \x00` } });
  expect(screen.getByText("41 42 00")).toBeVisible();
  await user.click(apply);

  expect(
    await screen.findByRole("textbox", { name: labels.draft }),
  ).toHaveValue("41 42 00");
  expect(send).not.toHaveBeenCalled();
  const bytes = Uint8Array.of(0x41, 0x42, 0, 10);
  expect(observed).toHaveBeenLastCalledWith(bytes);
  await user.click(screen.getByRole("button", { name: labels.send }));
  expect(send).toHaveBeenCalledWith(bytes, expect.any(AbortSignal));
});

afterEach(() => {
  cleanup();
  toast.dismiss();
  clearUserLog();
});

it("opens at the final bytes and pages without transmitting or changing the draft", async () => {
  const user = userEvent.setup();
  const send = vi.fn();
  const change = vi.fn();
  render(
    <SendPanel
      session={session()}
      draft={"A".repeat(64) + "B"}
      onDraftChange={change}
      labels={labels}
      onSend={send}
      terminalSettings={{
        ...defaults.settings.terminal,
        lineEnding: { kind: "crlf" },
      }}
    />,
  );
  expect(screen.queryByLabelText(labels.finalBytes)).toBeNull();
  await user.click(screen.getByRole("button", { name: labels.sendChecksum }));
  const last = screen.getByRole("button", { name: labels.nextPage });
  const first = screen.getByRole("button", { name: labels.previousPage });
  expect(screen.getByLabelText(labels.finalBytes)).toHaveTextContent(
    /^42 0D 0A$/,
  );
  expect(screen.getByText("[64, 67) / 67")).toBeVisible();
  expect(last).toBeDisabled();
  await user.click(first);
  expect(screen.getByText("[0, 64) / 67")).toBeVisible();
  expect(first).toBeDisabled();
  expect(screen.getByLabelText(labels.finalBytes).textContent).toBe(
    Array(64).fill("41").join(" "),
  );
  await user.click(last);
  expect(screen.getByLabelText(labels.finalBytes)).toHaveTextContent(
    /^42 0D 0A$/,
  );
  expect(send).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it("previews the checksum of the selected encoded bytes and sends that exact snapshot", async () => {
  const user = userEvent.setup();
  const send = vi.fn().mockResolvedValue(operation());
  const observed = vi.fn();
  const props = {
    draft: "ABC",
    draftOwnerKey: "first-view",
    encoding: "utf-16le" as const,
    onDraftChange: vi.fn(),
    labels,
    onSend: send,
    onPreviewChange: readPreview(observed),
    terminalSettings: {
      ...defaults.settings.terminal,
      lineEnding: { kind: "crlf" } as const,
    },
  };
  const current = session();
  const view = render(<SendPanel {...props} session={current} />);
  const checksumButton = screen.getByRole("button", {
    name: labels.sendChecksum,
  });
  await user.click(checksumButton);
  await user.click(
    screen.getByRole("combobox", { name: labels.checksumAlgorithm }),
  );
  await user.click(screen.getByRole("option", { name: "Sum-8" }));
  const start = screen.getByRole("textbox", { name: labels.checksumStart });
  const end = screen.getByRole("textbox", { name: labels.checksumEnd });
  fireEvent.change(start, { target: { value: "2" } });
  fireEvent.change(end, { target: { value: "4" } });
  expect(screen.getByText("[2, 4)")).toBeVisible();
  expect(screen.getByLabelText(labels.checksumBytes)).toHaveTextContent("42");
  const body = Uint8Array.of(0x41, 0, 0x42, 0, 0x43, 0, 0x0d, 0, 0x0a, 0);
  expect(observed).toHaveBeenLastCalledWith(Uint8Array.of(...body, 0x42));
  expect(screen.getByLabelText(labels.finalBytes)).toHaveTextContent(
    /^41 00 42 00 43 00 0D 00 0A 00 42$/,
  );

  fireEvent.change(end, { target: { value: "10" } });
  expect(screen.queryByLabelText(labels.finalBytes)).toBeNull();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(observed).toHaveBeenLastCalledWith(null);
  expect(send).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("checkbox", { name: labels.checksumIncludeEnding }),
  );
  expect(screen.getByLabelText(labels.checksumBytes)).toHaveTextContent("9C");
  expect(observed).toHaveBeenLastCalledWith(Uint8Array.of(...body, 0x9c));
  expect(screen.getByLabelText(labels.finalBytes)).toHaveTextContent(
    /^41 00 42 00 43 00 0D 00 0A 00 9C$/,
  );

  await user.keyboard("{Escape}");
  expect(checksumButton).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]?.[0]).toEqual(Uint8Array.of(...body, 0x9c));
  view.rerender(
    <SendPanel {...props} session={{ ...current, sessionEpoch: "2" }} />,
  );
  expect(observed).toHaveBeenLastCalledWith(body);
  view.rerender(<SendPanel {...props} session={current} />);
  expect(observed).toHaveBeenLastCalledWith(body);
});

it("keeps preprocessing per view and requires a new preview after the session changes", async () => {
  const user = userEvent.setup();
  const send = vi.fn().mockResolvedValue(operation());
  const observe = vi.fn();
  let finish!: (value: unknown) => void;
  const query = vi
    .fn<SendPreprocessQuery>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ output: "Qw==" })
    .mockResolvedValueOnce({ output: "RA==" });
  const props = {
    labels,
    onDraftChange: vi.fn(),
    onSend: send,
    session: session(),
    draftOwnerKey: "first-view",
    preprocessDraftOwners: ["first-view", "second-view"],
    preprocessScope: "connection-1",
    preprocessQuery: query,
    onPreviewChange: readPreview(observe),
    terminalSettings: {
      ...defaults.settings.terminal,
      lineEnding: { kind: "lf" as const },
    },
  };
  const view = render(<SendPanel {...props} draft="old" />);
  view.rerender(<SendPanel {...props} draft="A" />);
  expect(observe).toHaveBeenLastCalledWith(Uint8Array.of(0x41, 0x0a));
  expect(query).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: labels.preprocess.title }),
  );
  const editor = screen.getByRole("textbox", {
    name: labels.preprocess.definition,
  });
  const definition =
    '[{"kind":"query","actionId":"test.transform","input":"source","output":"output"}]';
  fireEvent.change(editor, { target: { value: definition } });
  await user.click(
    screen.getByRole("switch", { name: labels.preprocess.enabled }),
  );
  const generate = screen.getByRole("button", {
    name: labels.preprocess.preview,
  });
  const submit = screen.getByRole("button", { name: labels.send });
  await user.click(generate);
  expect(query).toHaveBeenCalledWith(
    "test.transform",
    { source: "QQ==" },
    expect.any(AbortSignal),
  );
  expect(submit).toBeDisabled();
  expect(observe).toHaveBeenLastCalledWith(null);

  view.rerender(<SendPanel {...props} draft="B" />);
  expect(query.mock.calls[0]?.[2].aborted).toBe(true);
  await act(async () => finish({ output: "QQ==" }));
  expect(submit).toBeDisabled();
  expect(observe).toHaveBeenLastCalledWith(null);
  expect(send).not.toHaveBeenCalled();

  await user.click(generate);
  expect(query).toHaveBeenLastCalledWith(
    "test.transform",
    { source: "Qg==" },
    expect.any(AbortSignal),
  );
  expect(
    await screen.findByRole("region", { name: labels.preprocess.final(2) }),
  ).toHaveTextContent("43 0A");

  const reconnected = {
    ...props,
    draft: "B",
    preprocessScope: "connection-2",
    session: { ...props.session, sessionEpoch: "2", revision: "3" },
  };
  view.rerender(<SendPanel {...reconnected} />);
  expect(submit).toBeDisabled();
  expect(observe).toHaveBeenLastCalledWith(null);
  expect(editor).toHaveValue(definition);
  expect(
    screen.getByRole("switch", { name: labels.preprocess.enabled }),
  ).toBeChecked();

  view.rerender(
    <SendPanel
      {...reconnected}
      draft="C"
      draftOwnerKey="second-view"
      session={session("second")}
    />,
  );
  expect(submit).toBeEnabled();
  view.rerender(<SendPanel {...reconnected} />);
  expect(submit).toBeDisabled();
  expect(observe).toHaveBeenLastCalledWith(null);
  await user.click(
    screen.getByRole("button", { name: labels.preprocess.title }),
  );
  expect(
    screen.getByRole("textbox", { name: labels.preprocess.definition }),
  ).toHaveValue(definition);
  await user.click(
    screen.getByRole("button", { name: labels.preprocess.preview }),
  );
  expect(
    await screen.findByRole("region", { name: labels.preprocess.final(2) }),
  ).toHaveTextContent("44 0A");
  await user.keyboard("{Escape}");
  await user.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith(
    Uint8Array.of(0x44, 0x0a),
    expect.any(AbortSignal),
    undefined,
    "3",
  );
});

it("sends a 16.50 KB draft exactly and retains its editable content", async () => {
  const draft = "1234567890".repeat(1650);
  const send = vi.fn().mockResolvedValue(operation());
  render(
    <SendPanel
      session={session()}
      draft={draft}
      onDraftChange={vi.fn()}
      labels={labels}
      onSend={send}
    />,
  );
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent(
    "16.50 KB",
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(new TextEncoder().encode(draft));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    draft,
  );
});

it("includes line endings in the shared TX limit, keeps the byte count and never submits an oversized preview", async () => {
  const send = vi.fn().mockResolvedValue(operation()),
    observed = vi.fn();
  const draft = "A".repeat(TX_MAX_BYTES - 2);
  const props = {
    session: session(),
    onDraftChange: vi.fn(),
    labels,
    onSend: send,
    onPreviewChange: readPreview(observed),
    terminalSettings: {
      ...defaults.settings.terminal,
      lineEnding: { kind: "crlf" } as const,
    },
  };
  const view = render(
    <>
      <Toaster />
      <SendPanel {...props} draft={draft} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  const bytes = send.mock.calls[0]![0] as Uint8Array;
  expect(bytes.length).toBe(TX_MAX_BYTES);
  expect([...bytes.slice(-2)]).toEqual([13, 10]);
  view.rerender(
    <>
      <Toaster />
      <SendPanel {...props} draft={draft + "B"} />
    </>,
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    draft + "B",
  );
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent(
    "131.07 KB",
  );
  expect(observed).toHaveBeenLastCalledWith(null);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Use Send file for larger content",
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).toHaveBeenCalledOnce();
});

it("keeps an unconnected draft editable without offering a transfer that requires a session", () => {
  const transfer = vi.fn();
  render(
    <SendPanel
      session={undefined}
      labels={labels}
      draft="AT"
      onDraftChange={vi.fn()}
      onSend={vi.fn()}
      onOpenTransfer={transfer}
      transferLabel="Advanced transfer"
    />,
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toBeEnabled();
  const button = screen.getByRole("button", { name: "Advanced transfer" });
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(transfer).not.toHaveBeenCalled();
});

it("expands escapes without sending and appends the selected suffix once on send", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  function Consumer() {
    const [draft, setDraft] = useState("AT\\r\\xFF");
    return (
      <SendPanel
        session={session()}
        draft={draft}
        onDraftChange={setDraft}
        terminalSettings={{
          ...defaults.settings.terminal,
          lineEnding: { kind: "lf" },
        }}
        labels={labels}
        onSend={send}
      />
    );
  }
  render(<Consumer />);
  fireEvent.click(
    screen.getByRole("button", { name: labels.expandSendEscapes }),
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
    "41 54 0D FF",
  );
  expect(screen.getByRole("radio", { name: "HEX" })).toBeChecked();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(
    Uint8Array.of(0x41, 0x54, 0x0d, 0xff, 0x0a),
  );
});

it.each([
  {
    issue: "incomplete escape",
    original: "中\\xF",
    start: 1,
    message: labels.invalidSendEscape,
  },
  {
    issue: "oversized expansion",
    original: "A".repeat(21_845) + "\\r",
    start: 21_845,
    message: labels.escapedDraftTooLong,
  },
])(
  "selects the $issue and describes it without a toast until edited",
  ({ original, start, message }) => {
    const change = vi.fn();
    render(
      <SendPanel
        draft={original}
        onDraftChange={change}
        labels={labels}
        onSend={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: labels.expandSendEscapes }),
    );
    const input = screen.getByRole("textbox", { name: "Send input" });
    expect(input).toHaveValue(original);
    expect(input).toHaveProperty("selectionStart", start);
    expect(input).toHaveProperty("selectionEnd", original.length);
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(message);
    expect(change).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "OK" } });
    expect(change).toHaveBeenCalledWith("OK");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    expect(input).not.toHaveAttribute("aria-describedby");
  },
);

it("keeps the toolbar stable while the invalid HEX selection moves", () => {
  const readMode = vi.fn(() => labels.sendMode);
  const props: SendPanelProps = {
    session: session(),
    labels: {
      ...labels,
      get sendMode() {
        return readMode();
      },
    },
    mode: "hex",
    draft: "G",
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
  };
  const view = render(<SendPanel {...props} />);
  expect(readMode).toHaveBeenCalled();
  readMode.mockClear();
  for (const draft of ["G1", "G12", "AA 😃 80"])
    view.rerender(<SendPanel {...props} draft={draft} />);
  expect(readMode).not.toHaveBeenCalled();
  const input = screen.getByRole("textbox", { name: labels.draft });
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(input).toHaveProperty("selectionStart", 3);
  expect(input).toHaveProperty("selectionEnd", 5);
  expect(props.onSend).not.toHaveBeenCalled();
});

it("counts normalized draft lines across edits, including trailing blank lines", () => {
  const props = {
    session: session(),
    labels,
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
  };
  const view = render(<SendPanel {...props} draft={"A\r\nB\r"} />);
  const lines = () =>
    view.container.querySelector(".workbench-source-lines")?.textContent;
  expect(lines()).toBe("1\n2\n3");
  view.rerender(<SendPanel {...props} draft={"changed\n\n"} />);
  expect(lines()).toBe("1\n2\n3");
  view.rerender(<SendPanel {...props} draft="" />);
  expect(lines()).toBe("1");
});

it("shows the exact invalid HEX position and selects it without queuing a send", () => {
  const send = vi.fn();
  const draft = "AA 😃 80";
  render(
    <SendPanel
      session={session()}
      draft={draft}
      onDraftChange={vi.fn()}
      mode="hex"
      labels={labels}
      onSend={send}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).toHaveAccessibleDescription(
    "Invalid HEX in the draft at character 4.",
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(input).toHaveProperty("selectionStart", 3);
  expect(input).toHaveProperty("selectionEnd", 5);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { draft: "你好，串口", ending: { kind: "none" } as LineEnding },
  { draft: "AT+GMR", ending: { kind: "crlf" } as LineEnding },
  { draft: "", ending: { kind: "none" } as LineEnding },
  { draft: "A\nB\r\n", ending: { kind: "crlf" } as LineEnding },
  {
    draft: "é🙂",
    ending: { kind: "custom", bytesBase64: "AP8K" } as LineEnding,
  },
])(
  "converts a text draft to UTF-8 HEX and back without changing its transmitted bytes ($draft)",
  ({ draft, ending }) => {
    const send = vi.fn(),
      observed = vi.fn();
    function Consumer() {
      const [value, setValue] = useState(draft);
      const [mode, setMode] = useState<"text" | "hex">("text");
      return (
        <SendPanel
          session={session()}
          draft={value}
          onDraftChange={setValue}
          mode={mode}
          onSendModeChange={setMode}
          terminalSettings={{
            ...defaults.settings.terminal,
            lineEnding: ending,
          }}
          labels={labels}
          onSend={send}
          onPreviewChange={readPreview(observed)}
        />
      );
    }
    render(<Consumer />);
    const expected = encodeSend(draft, "text", ending);
    expect(observed).toHaveBeenLastCalledWith(expected);
    fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      formatHex(new TextEncoder().encode(draft)),
    );
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveAttribute(
      "data-focus-announcement",
      "Send input, HEX",
    );
    expect(observed).toHaveBeenLastCalledWith(expected);
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      draft.replace(/\r\n/g, "\n"),
    );
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveAttribute(
      "data-focus-announcement",
      "Send input, Text",
    );
    expect(observed).toHaveBeenLastCalledWith(expected);
    expect(send).not.toHaveBeenCalled();
  },
);

it("rejects only the replayed IME commit when a system shortcut closes the candidate", async () => {
  const current = session();
  const send = vi.fn().mockResolvedValue(operation());
  function Editor() {
    const [draft, setDraft] = useState("AT\r\n!");
    return (
      <SendPanel
        draft={draft}
        onDraftChange={setDraft}
        session={current}
        labels={labels}
        onSend={send}
      />
    );
  }
  render(<Editor />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: labels.draft,
  });
  input.focus();
  input.setSelectionRange(3, 3);
  const insertion = {
    data: "ni",
    isComposing: true,
    inputType: "insertFromComposition",
  };
  function insert(data = "ni") {
    return fireEvent(
      input,
      new InputEvent("beforeinput", {
        ...insertion,
        data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }
  function commit(value: string) {
    fireEvent.compositionStart(input);
    expect(insert()).toBe(true);
    fireEvent.input(input, {
      ...insertion,
      target: {
        value,
        selectionStart: value.length - 1,
        selectionEnd: value.length - 1,
      },
    });
    fireEvent.compositionEnd(input, { data: "ni" });
  }
  // WebKitGTK 在提交后补送时间戳早于 compositionend 的原按键。
  function replay() {
    const key = new KeyboardEvent("keydown", {
      key: "Unidentified",
      bubbles: true,
    });
    Object.defineProperty(key, "timeStamp", { value: 1 });
    fireEvent(input, key);
  }
  commit("AT\nni!");
  replay();
  expect(insert()).toBe(false);
  fireEvent.compositionEnd(input, { data: "ni" });
  expect(input).toHaveValue("AT\nni!");
  expect([input.selectionStart, input.selectionEnd]).toEqual([5, 5]);
  replay();
  commit("AT\nnini!");
  replay();
  expect(insert("你")).toBe(true);
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(
    new TextEncoder().encode("AT\r\nnini!"),
  );
});

it("keeps IME confirmation out of multiline draft editing and sending", () => {
  const send = vi.fn();
  render(
    <SendPanel
      session={session()}
      draft="AT+保留"
      onDraftChange={vi.fn()}
      labels={labels}
      onSend={send}
    />,
  );
  const input = screen.getByRole("textbox", { name: labels.draft });
  const enter = { key: "Enter" };
  const lineBreak = (isComposing: boolean) =>
    fireEvent(
      input,
      new InputEvent("beforeinput", {
        inputType: "insertLineBreak",
        isComposing,
        bubbles: true,
        cancelable: true,
      }),
    );
  for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
    fireEvent.compositionStart(input);
    expect(lineBreak(true)).toBe(true);
    expect(lineBreak(false)).toBe(false);
    expect(fireEvent.keyDown(input, enter)).toBe(false);
    expect(fireEvent.keyDown(input, { ...enter, ctrlKey: true, ...ime })).toBe(
      true,
    );
    fireEvent.compositionEnd(input);
    expect(lineBreak(false)).toBe(true);
    expect(fireEvent.keyDown(input, { ...enter, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(input, enter)).toBe(true);
    // jsdom 不会像浏览器一样自动在换行后派发 input。
    fireEvent.input(input, { inputType: "insertLineBreak" });
    expect(fireEvent.keyDown(input, { ...enter, repeat: true })).toBe(true);
    fireEvent.compositionStart(input);
    fireEvent.compositionEnd(input);
    expect(fireEvent.keyDown(input, { ...enter, repeat: true })).toBe(false);
  }
  expect(send).not.toHaveBeenCalled();
});

it("preserves converted CRLF when editing and submitting a multiline draft", async () => {
  const user = userEvent.setup();
  const send = vi.fn().mockResolvedValue(operation());
  const current = session();
  function Editor() {
    const [draft, setDraft] = useState("41 0D 0A 42");
    return (
      <SendPanel
        draft={draft}
        onDraftChange={setDraft}
        session={current}
        labels={labels}
        onSend={send}
        terminalSettings={{
          ...defaults.settings.terminal,
          sendMode: "hex",
          lineEnding: { kind: "crlf" },
        }}
      />
    );
  }
  render(<Editor />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: labels.draft,
  });
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  expect(input).toHaveValue("A\nB");
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  await user.keyboard("C");
  await user.paste("\n\nD");
  expect(input).toHaveValue("A\nBC\n\nD");
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent(
    "10 B",
  );
  for (const extra of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
  ])
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true, ...extra });
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(
    new TextEncoder().encode("A\r\nBC\n\nD\r\n"),
  );
});

it("undoes joining CR and LF without changing focus, selection or sending", async () => {
  const user = userEvent.setup();
  const send = vi.fn();
  const observed = vi.fn();
  const current = session();
  const original = "A\rX\nB";
  function Editor() {
    const [draft, setDraft] = useState(original);
    return (
      <SendPanel
        draft={draft}
        onDraftChange={setDraft}
        session={current}
        labels={labels}
        onSend={send}
        onPreviewChange={readPreview(observed)}
      />
    );
  }
  render(<Editor />);
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: labels.draft,
  });
  input.focus();
  input.setSelectionRange(2, 3, "backward");
  await user.keyboard("{Delete}");
  expect(input).toHaveValue("A\nB");
  const joined = new TextEncoder().encode("A\r\nB");
  expect(observed).toHaveBeenLastCalledWith(joined);
  await user.keyboard("{Control>}z{/Control}");
  expect(input).toHaveValue("A\nX\nB");
  expect(input).toHaveFocus();
  expect(input.selectionStart).toBe(2);
  expect(input.selectionEnd).toBe(3);
  expect(input.selectionDirection).toBe("backward");
  expect(observed).toHaveBeenLastCalledWith(new TextEncoder().encode(original));
  await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(input).toHaveValue("A\nB");
  expect(input).toHaveFocus();
  expect(observed).toHaveBeenLastCalledWith(joined);
  await user.keyboard("{Enter}");
  expect(input).toHaveValue("A\n\nB");
  expect(observed).toHaveBeenLastCalledWith(
    new TextEncoder().encode("A\r\n\nB"),
  );
  expect(send).not.toHaveBeenCalled();
});

it.each(["0Z", "A", "FF", "C3 28", "E2 82"])(
  "retains invalid or non-UTF-8 HEX %s and its mode when text conversion fails",
  async (draft) => {
    const changed = vi.fn(),
      modeChanged = vi.fn(),
      send = vi.fn();
    render(<Toaster />);
    const view = render(
      <SendPanel
        session={session()}
        draft={draft}
        initialMode="hex"
        onDraftChange={changed}
        onSendModeChange={modeChanged}
        labels={labels}
        onSend={send}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect(screen.getByRole("radio", { name: "HEX" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      draft,
    );
    expect(changed).not.toHaveBeenCalled();
    expect(modeChanged).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    expect(getUserLog()).toEqual([
      expect.objectContaining({ module: "serial", level: "error", count: 1 }),
    ]);
    expect(getUserLog()[0]?.message).toBe(
      draft === "0Z" || draft === "A" ? labels.invalidHex : labels.invalidUtf8,
    );
  },
);

it.each([
  { draft: "41 e4bda0 00\n0A", text: "A你\u0000\n" },
  { draft: "efbbbfE4BDA0", text: "\uFEFF你" },
  { draft: " \n\t", text: "" },
])(
  "decodes a valid existing HEX draft without losing its exact UTF-8 bytes ($draft)",
  ({ draft, text }) => {
    const send = vi.fn(),
      observed = vi.fn();
    function Consumer() {
      const [value, setValue] = useState(draft);
      const [mode, setMode] = useState<"text" | "hex">("hex");
      return (
        <SendPanel
          session={session()}
          draft={value}
          onDraftChange={setValue}
          mode={mode}
          onSendModeChange={setMode}
          labels={labels}
          onSend={send}
          onPreviewChange={readPreview(observed)}
        />
      );
    }
    render(<Consumer />);
    const expected = encodeSend(draft, "hex", { kind: "none" });
    fireEvent.click(screen.getByRole("radio", { name: "Text" }));
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      text,
    );
    expect(observed).toHaveBeenLastCalledWith(expected);
    fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue(
      formatHex(expected),
    );
    expect(observed).toHaveBeenLastCalledWith(expected);
    expect(send).not.toHaveBeenCalled();
  },
);

it("converts an edited draft during an admitted send without modifying the captured TX bytes or restoring an old draft", async () => {
  let finish!: (value: Operation) => void;
  const send = vi.fn(
    (_bytes: Uint8Array) =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  function Consumer() {
    const [value, setValue] = useState("你好");
    const [mode, setMode] = useState<"text" | "hex">("text");
    return (
      <SendPanel
        session={session()}
        draft={value}
        onDraftChange={setValue}
        mode={mode}
        onSendModeChange={setMode}
        labels={labels}
        onSend={send}
      />
    );
  }
  render(<Consumer />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const sent = send.mock.calls[0]?.[0];
  expect(sent).toEqual(new TextEncoder().encode("你好"));
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "B" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("42");
  expect(send).toHaveBeenCalledOnce();
  expect(sent).toEqual(new TextEncoder().encode("你好"));
  await act(async () => finish(operation()));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("42");
});
async function openReceipt() {
  const trigger = screen.getByRole("button", { name: "Receipt" });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  return screen.findByRole("status", { name: "Receipt" });
}
it.each([
  {
    byteCount: 14,
    draft: "AT+GMR\r\n123456",
  },
  {
    byteCount: 21,
    draft: "AT+GMR\r\n1234567890123",
  },
])(
  "shows a passive in-frame byte count without a preview control for $byteCount bytes",
  async ({ draft, byteCount }) => {
    const user = userEvent.setup();
    render(
      <SendPanel
        session={session()}
        draft={draft}
        onDraftChange={vi.fn()}
        labels={labels}
        onSend={vi.fn()}
        onSendFile={vi.fn()}
      />,
    );
    const count = screen.getByLabelText(labels.draftByteCount);
    expect(count).toHaveTextContent(`${byteCount} B`);
    expect(count).not.toHaveAttribute("tabindex");
    expect(count.tagName).toBe("SPAN");
    expect(
      screen.queryByRole("button", { name: /preview/i }),
    ).not.toBeInTheDocument();
    screen.getByRole("button", { name: "Send file" }).focus();
    await user.tab();
    expect(
      screen.getByRole("button", { name: labels.clearDraft }),
    ).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("textbox", { name: "Send input" })).toHaveFocus();
  },
);
it("ignores a late send receipt after the same session moves to a new epoch", async () => {
  let finish!: (value: Operation) => void;
  const send = vi.fn<
    (bytes: Uint8Array, signal?: AbortSignal) => Promise<Operation>
  >(
    () =>
      new Promise<Operation>((resolve) => {
        finish = resolve;
      }),
  );
  const props = { draft: "AT", onDraftChange: vi.fn(), labels, onSend: send };
  const view = render(<SendPanel {...props} session={session()} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const signal = send.mock.calls[0]![1] as AbortSignal;
  view.rerender(
    <SendPanel {...props} session={{ ...session(), sessionEpoch: "2" }} />,
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(signal.aborted).toBe(true);
  await act(async () => finish(operation("old-epoch")));
  expect(
    screen.queryByRole("status", { name: "Receipt" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("old-epoch")).not.toBeInTheDocument();
});

it("clears an existing receipt when the session epoch changes in place", async () => {
  const accepted = operation("old-receipt");
  const props = {
    draft: "AT",
    onDraftChange: vi.fn(),
    labels,
    onSend: vi.fn().mockResolvedValue(accepted),
    operations: [accepted],
  };
  const view = render(<SendPanel {...props} session={session()} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await openReceipt()).toHaveTextContent("old-receipt");
  view.rerender(
    <SendPanel {...props} session={{ ...session(), sessionEpoch: "2" }} />,
  );
  expect(
    screen.queryByRole("status", { name: "Receipt" }),
  ).not.toBeInTheDocument();
});

it("does not let an old session failure settle a new session's pending send", async () => {
  let failOld!: (reason: Error) => void;
  let finishNew!: (value: Operation) => void;
  const send = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Operation>((_resolve, reject) => {
          failOld = reject;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<Operation>((resolve) => {
          finishNew = resolve;
        }),
    );
  const props = { draft: "AT", onDraftChange: vi.fn(), labels, onSend: send };
  const view = render(<SendPanel {...props} session={session()} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  view.rerender(<SendPanel {...props} session={session("new-session")} />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).toHaveBeenCalledTimes(2);
  await act(async () => failOld(new Error("old session failure")));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  const pending = screen.getByRole("button", { name: "Sending" });
  expect(pending).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(pending);
  expect(send).toHaveBeenCalledTimes(2);
  await act(async () => finishNew(operation("new-receipt", "new-session")));
  expect(await openReceipt()).toHaveTextContent("new-receipt");
});
it("applies shared terminal typography to the editable send body", () => {
  const props = {
    draft: "AT",
    onDraftChange: vi.fn(),
    labels,
    onSend: vi.fn(),
  };
  const view = render(<SendPanel {...props} />);
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).toHaveStyle({
    fontFamily: "var(--font-mono)",
    fontSize: `${defaults.terminalTypography.fontSize}px`,
    lineHeight: String(defaults.terminalTypography.lineHeightPercent / 100),
    fontVariantLigatures: defaults.terminalTypography.ligatures
      ? "normal"
      : "none",
  });
  view.rerender(
    <SendPanel
      {...props}
      terminalSettings={{
        ...defaults.settings.terminal,
        typography: {
          fontFamily: "Consolas",
          fontSize: 19,
          lineHeightPercent: 180,
          ligatures: true,
        },
      }}
    />,
  );
  expect(input).toHaveStyle({
    fontFamily: "Consolas",
    fontSize: "19px",
    lineHeight: "1.8",
    fontVariantLigatures: "normal",
  });
});

it("blocks ordinary sends and the shortcut when permission is denied while retaining an editable draft", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  const props = {
    session: session(),
    draft: "AT",
    onDraftChange: vi.fn(),
    labels,
    onSend: send,
  };
  const view = render(<SendPanel {...props} permissionAllowed={false} />);
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).toBeEnabled();
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText(labels.sendNotAllowed)).toBeInTheDocument();
  view.rerender(<SendPanel {...props} draft="" permissionAllowed={false} />);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.queryByText(labels.sendNotAllowed)).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Send" }),
  ).toHaveAccessibleDescription(labels.emptyDraft);
  view.rerender(<SendPanel {...props} permissionAllowed />);
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
});

it("notifies the final bytes across conversion, line ending and custom HEX changes, and clears them on unmount", () => {
  const preview = vi.fn();
  const props = {
    session: session(),
    draft: "41",
    onDraftChange: vi.fn(),
    labels,
    onSend: vi.fn(),
    onPreviewChange: readPreview(preview),
    presentationLabels: {
      customLineEnding: "Custom",
      customLineEndingHex: "Custom ending (HEX)",
    },
  };
  function Consumer() {
    const [draft, setDraft] = useState(props.draft);
    return <SendPanel {...props} draft={draft} onDraftChange={setDraft} />;
  }
  const view = render(<Consumer />);
  expect(preview).toHaveBeenLastCalledWith(new Uint8Array([52, 49]));
  fireEvent.click(screen.getByRole("radio", { name: "HEX" }));
  expect(preview).toHaveBeenLastCalledWith(new Uint8Array([52, 49]));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Line ending" }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "CRLF" }), {
    key: "Enter",
  });
  expect(preview).toHaveBeenLastCalledWith(new Uint8Array([52, 49, 13, 10]));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Line ending" }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "Custom" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  const suffix = screen.getByRole("textbox", { name: "Custom ending (HEX)" });
  fireEvent.change(suffix, { target: { value: "00 FF" } });
  expect(preview).toHaveBeenLastCalledWith(new Uint8Array([52, 49, 0, 255]));
  fireEvent.change(suffix, { target: { value: "0Z" } });
  expect(preview).toHaveBeenLastCalledWith(null);
  fireEvent.change(suffix, { target: { value: "0A" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "0Z" },
  });
  expect(preview).toHaveBeenLastCalledWith(null);
  fireEvent.change(screen.getByRole("textbox", { name: "Send input" }), {
    target: { value: "42" },
  });
  expect(preview).toHaveBeenLastCalledWith(new Uint8Array([66, 10]));
  view.unmount();
  expect(preview).toHaveBeenLastCalledWith(null);
});

it("keeps preview notifications stable with StrictMode, inline callbacks and freshly allocated settings", () => {
  function Consumer() {
    const [bytes, setBytes] = useState<Uint8Array | null>(null);
    return (
      <>
        <output aria-label="Observed bytes">
          {bytes ? Array.from(bytes).join(",") : "none"}
        </output>
        <SendPanel
          draft="A"
          labels={labels}
          onDraftChange={vi.fn()}
          onSend={vi.fn()}
          terminalSettings={{
            ...defaults.settings.terminal,
            lineEnding: { kind: "crlf" },
          }}
          onPreviewChange={(next) => setBytes(next?.readBytes() ?? null)}
        />
      </>
    );
  }
  const view = render(
    <StrictMode>
      <Consumer />
    </StrictMode>,
  );
  expect(screen.getByLabelText("Observed bytes")).toHaveTextContent("65,13,10");
  view.unmount();
});

it("isolates preview observers from the exact bytes sent to the Host", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  render(
    <SendPanel
      session={session()}
      draft="AT"
      labels={labels}
      onDraftChange={vi.fn()}
      onSend={send}
      onPreviewChange={(preview) => {
        if (preview) preview.readBytes()[0] = 0;
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(new Uint8Array([65, 84]));
});
it("uses shared send defaults and allows a local mode choice without a controlled mode", () => {
  function Consumer() {
    const [draft, setDraft] = useState("41");
    return (
      <SendPanel
        session={session()}
        draft={draft}
        onDraftChange={setDraft}
        labels={labels}
        onSend={vi.fn()}
        terminalSettings={{
          receiveMode: "text",
          sendMode: "hex",
          lineEnding: { kind: "crlf" },
        }}
      />
    );
  }
  render(<Consumer />);
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("3 B");
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("A");
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("3 B");
});
it("sends one explicit line with the chosen ending and retires Enter on session change", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  const current = session();
  const panel = (epoch: string, allowed = true) => (
    <SendPanel
      session={{ ...current, sessionEpoch: epoch }}
      draft="AT"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
      permissionAllowed={allowed}
      terminalSettings={{
        ...defaults.settings.terminal,
        lineEnding: { kind: "crlf" },
      }}
    />
  );
  const { rerender } = render(panel("1", false));
  const input = screen.getByRole("textbox", { name: labels.draft });
  const line = screen.getByRole("radio", { name: labels.lineInput });
  const shortcuts = () => input.getAttribute("aria-keyshortcuts")?.split(" ");
  expect(shortcuts()).toContain("Control+Enter");
  expect(shortcuts()).not.toContain("Enter");
  fireEvent.click(line);
  expect(line).toBeChecked();
  expect(shortcuts()).toEqual(
    expect.arrayContaining(["Enter", "Control+Enter"]),
  );
  expect(screen.queryByTitle(labels.lineHint)).toBeNull();
  fireEvent.keyDown(input, { key: "Enter" });
  rerender(panel("1"));
  expect(screen.getByTitle(labels.lineHint)).toBeVisible();
  for (const extra of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
    { altKey: true },
    { shiftKey: true },
  ])
    fireEvent.keyDown(input, { key: "Enter", ...extra });
  expect(send).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0]![0]).toEqual(Uint8Array.of(65, 84, 13, 10));
  rerender(panel("2"));
  expect(line).not.toBeChecked();
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
  rerender(panel("1"));
  expect(line).not.toBeChecked();
  expect(send).toHaveBeenCalledOnce();
});

it("advertises only the active macOS draft send shortcut", async () => {
  const agent = vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X)");
  try {
    const send = vi.fn().mockResolvedValue(operation());
    render(
      <SendPanel
        session={session()}
        draft="AT"
        onDraftChange={vi.fn()}
        labels={labels}
        onSend={send}
      />,
    );
    const input = screen.getByRole("textbox", { name: labels.draft });
    const keys = input.getAttribute("aria-keyshortcuts")?.split(" ");
    expect(keys).toContain("Meta+Enter");
    expect(keys).not.toContain("Control+Enter");
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
  } finally {
    agent.mockRestore();
  }
});

it("requires opting into Enter again after loading another command", () => {
  const send = vi.fn();
  const current = session();
  const panel = (application: symbol) => (
    <SendPanel
      session={current}
      draft="AT"
      command={{ application, mode: "text", encoding: "utf-8" }}
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />
  );
  const { rerender } = render(panel(Symbol()));
  const line = screen.getByRole("radio", { name: labels.lineInput });
  fireEvent.click(line);
  expect(line).toBeChecked();
  rerender(panel(Symbol()));
  expect(line).not.toBeChecked();
  fireEvent.keyDown(screen.getByRole("textbox", { name: labels.draft }), {
    key: "Enter",
  });
  expect(send).not.toHaveBeenCalled();
});

it("blocks a bare CRLF when line remapping removes the entire body", () => {
  const observed = vi.fn();
  const send = vi.fn().mockResolvedValue(operation());
  const panel = (draft: string) => (
    <SendPanel
      session={session()}
      draft={draft}
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
      onPreviewChange={readPreview(observed)}
      terminalSettings={{
        ...defaults.settings.terminal,
        lineEnding: { kind: "crlf" },
      }}
      sendRemap={{
        newline: "keep",
        backspace: "apply",
        letterCase: "keep",
        replacements: [{ source: "X", replacement: "" }],
      }}
    />
  );
  const { rerender } = render(panel("PING"));
  fireEvent.click(screen.getByRole("radio", { name: labels.lineInput }));
  for (const draft of ["X", "A\b"]) {
    rerender(panel(draft));
    const input = screen.getByRole("textbox", { name: labels.draft });
    const button = screen.getByRole("button", { name: labels.send });
    expect(input).toHaveValue(draft);
    expect(button).toBeDisabled();
    expect(observed).toHaveBeenLastCalledWith(null);
    fireEvent.click(button);
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  }
  expect(send).not.toHaveBeenCalled();
  rerender(panel("PX"));
  expect(observed).toHaveBeenLastCalledWith(Uint8Array.of(80, 13, 10));
  expect(screen.getByRole("button", { name: labels.send })).toBeEnabled();
});

it("blocks pasted rows and empty line previews without losing the text or sending a bare suffix", () => {
  const observed = vi.fn();
  const send = vi.fn();
  const panel = (draft: string) => (
    <SendPanel
      session={session()}
      draft={draft}
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
      onPreviewChange={readPreview(observed)}
      terminalSettings={{
        ...defaults.settings.terminal,
        lineEnding: { kind: "lf" },
      }}
    />
  );
  const { rerender } = render(panel("AT"));
  fireEvent.click(screen.getByRole("radio", { name: labels.lineInput }));
  for (const draft of ["A\rB", "A\nB", "A\r\nB", ""]) {
    rerender(panel(draft));
    const input = screen.getByRole("textbox", { name: labels.draft });
    expect(input).toHaveValue(draft ? "A\nB" : "");
    expect(screen.getByRole("button", { name: labels.send })).toBeDisabled();
    expect(observed).toHaveBeenLastCalledWith(null);
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  }
  expect(send).not.toHaveBeenCalled();
  rerender(panel("A\r\nB"));
  fireEvent.click(screen.getByRole("radio", { name: labels.text }));
  expect(observed).toHaveBeenLastCalledWith(Uint8Array.of(65, 13, 10, 66, 10));
});

it("sends with the primary Enter shortcut while rejecting IME, repeats and extra modifiers", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  render(
    <SendPanel
      session={session()}
      draft="AT"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Send input" });
  for (const extra of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
    { shiftKey: true },
    { altKey: true },
  ]) {
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true, ...extra });
  }
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(Array.from(send.mock.calls[0]![0] as Uint8Array)).toEqual([65, 84]);
});

it("keeps disconnected drafts editable and explains why sending is disabled", () => {
  const change = vi.fn();
  render(
    <SendPanel
      draft="AT"
      onDraftChange={change}
      labels={labels}
      onSend={vi.fn()}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).toBeEnabled();
  fireEvent.change(input, { target: { value: "AT+GMR" } });
  expect(change).toHaveBeenCalledWith("AT+GMR");
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByText("Disconnected")).toBeInTheDocument();
});
it("reports both converted draft and mode to a controlled owner without reinterpreting its bytes", () => {
  const changed = vi.fn();
  const draftChanged = vi.fn();
  const view = render(
    <SendPanel
      session={session()}
      labels={labels}
      draft="41"
      onDraftChange={draftChanged}
      onSend={vi.fn()}
      mode="hex"
      onSendModeChange={changed}
    />,
  );
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("1 B");
  fireEvent.click(screen.getByRole("radio", { name: "Text" }));
  expect(changed).toHaveBeenCalledWith("text");
  expect(draftChanged).toHaveBeenCalledWith("A");
  view.rerender(
    <SendPanel
      session={session()}
      labels={labels}
      draft="A"
      onDraftChange={() => {}}
      onSend={vi.fn()}
      mode="text"
    />,
  );
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("1 B");
});
it("previews and sends the same custom HEX suffix and blocks invalid suffix bytes", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  render(
    <SendPanel
      session={session()}
      labels={labels}
      draft="A"
      onDraftChange={() => {}}
      onSend={send}
      presentationLabels={{
        customLineEnding: "Custom",
        customLineEndingHex: "Custom ending (HEX)",
      }}
    />,
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Line ending" }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "Custom" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  const suffix = screen.getByRole("textbox", { name: "Custom ending (HEX)" });
  fireEvent.change(suffix, { target: { value: "00 FF 0A" } });
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("4 B");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(Array.from(send.mock.calls[0]![0] as Uint8Array)).toEqual([
    65, 0, 255, 10,
  ]);
  if (!screen.queryByRole("textbox", { name: "Custom ending (HEX)" }))
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  fireEvent.change(
    screen.getByRole("textbox", { name: "Custom ending (HEX)" }),
    {
      target: { value: "0Z" },
    },
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(send).toHaveBeenCalledOnce();
});
it.each([
  [{ readOnly: true }, labels.readOnly],
  [{ txGate: "configuration_pending" }, labels.configurationPending],
  [
    { txGate: "control_unknown", controlState: "unknown" },
    labels.controlUnknown,
  ],
] as const)(
  "blocks direct text and file sends during %s while retaining the draft and transfer details",
  (change, reason) => {
    const props = {
      session: session(),
      labels,
      draft: "AT",
      onDraftChange: vi.fn(),
      onSend: vi.fn(),
      onSendFile: vi.fn(),
      onOpenTransfer: vi.fn(),
      transferLabel: "Transfer details",
    };
    const view = render(
      <SendPanel {...props} session={{ ...props.session, ...change }} />,
    );
    const draft = screen.getByRole("textbox", { name: labels.draft });
    expect(draft).not.toHaveAttribute("readonly");
    fireEvent.keyDown(draft, { key: "Enter", ctrlKey: true });
    for (const name of [labels.send, labels.sendFile]) {
      const action = screen.getByRole("button", { name });
      expect(action).toBeDisabled();
      expect(action).toHaveAccessibleDescription(reason);
      fireEvent.click(action);
    }
    fireEvent.click(screen.getByRole("button", { name: props.transferLabel }));
    expect(props.onOpenTransfer).toHaveBeenCalledOnce();
    view.rerender(<SendPanel {...props} />);
    expect(screen.getByRole("button", { name: labels.sendFile })).toBeEnabled();
    expect(screen.getByRole("button", { name: labels.send })).toBeEnabled();
    expect(props.onSendFile).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
  },
);

it("does not submit a pending mapping when the TX gate closes before admission", async () => {
  let finish!: () => void;
  const digest = vi
    .spyOn(remap, "characterRemapTransform")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              id: "terminal.character-remap",
              version: "1",
              configurationDigest: "0".repeat(64),
            });
        }),
    );
  const props: SendPanelProps = {
    session: session(),
    labels,
    draft: "AT",
    onDraftChange: vi.fn(),
    onSend: vi.fn().mockResolvedValue(operation()),
    sendRemap: {
      newline: "keep",
      backspace: "keep",
      letterCase: "lower",
      replacements: [],
    },
  };
  try {
    const view = render(<SendPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
    expect(digest).toHaveBeenCalledOnce();
    view.rerender(
      <SendPanel
        {...props}
        session={{ ...session(), txGate: "configuration_pending" }}
      />,
    );
    view.rerender(<SendPanel {...props} />);
    await act(async () => finish());
    expect(props.onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: labels.send })).toBeEnabled();
  } finally {
    digest.mockRestore();
  }
});
it("updates the receipt from the shared Host operation after admission", async () => {
  const accepted = { ...operation(), state: "queued" as const };
  const send = vi.fn().mockResolvedValue(accepted);
  const view = render(
    <SendPanel
      session={session()}
      draft="Hi"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const receipt = await openReceipt();
  expect(receipt).toHaveTextContent(labels.queued);
  expect(receipt).not.toHaveTextContent(labels.succeeded);
  view.rerender(
    <SendPanel
      session={session()}
      draft="Hi"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
      operations={[{ ...accepted, state: "succeeded", revision: "2" }]}
    />,
  );
  expect(screen.getByRole("status", { name: "Receipt" })).toHaveTextContent(
    labels.succeeded,
  );
});

it.each([
  {
    outcome: "partial",
    bytesBase64: "DQo=",
    byteEnd: "9007199254740995",
    acceptedRanges: [{ start: "0", end: "1" }],
    unknownRanges: [],
    expected: [
      "Requested bytes: [9007199254740993, 9007199254740995)",
      "Bytes accepted by backend: [9007199254740993, 9007199254740994)",
      "Bytes not accepted by backend: [9007199254740994, 9007199254740995)",
    ],
  },
  {
    outcome: "unknown",
    bytesBase64: "AQIDBAU=",
    byteEnd: "9007199254740998",
    acceptedRanges: [
      { start: "3", end: "4" },
      { start: "0", end: "1" },
    ],
    unknownRanges: [{ start: "2", end: "3" }],
    expected: [
      "Requested bytes: [9007199254740993, 9007199254740998)",
      "Bytes accepted by backend: [9007199254740996, 9007199254740997)",
      "Bytes accepted by backend: [9007199254740993, 9007199254740994)",
      "Bytes with unknown outcome: [9007199254740995, 9007199254740996)",
      "Bytes not accepted by backend: [9007199254740994, 9007199254740995)",
      "Bytes not accepted by backend: [9007199254740997, 9007199254740998)",
    ],
  },
] as const)(
  "keeps $outcome write results and exact TX stream ranges visible",
  async ({
    outcome,
    bytesBase64,
    byteEnd,
    acceptedRanges,
    unknownRanges,
    expected,
  }) => {
    const initial: Operation = { ...operation(), state: "queued" };
    const send = vi.fn().mockResolvedValue(initial);
    const props = {
      session: session(),
      draft: "original",
      onDraftChange: vi.fn(),
      labels,
      onSend: send,
    };
    const view = render(<SendPanel {...props} />);
    fireEvent.click(screen.getByRole("button", { name: labels.send }));
    const receipt = await openReceipt();
    expect(receipt).toHaveTextContent(labels.queued);
    const settled: Operation = {
      ...initial,
      revision: "2",
      state: outcome === "unknown" ? "unknown" : "succeeded",
      result: {
        kind: "tx",
        value: {
          operationId: initial.operationId,
          sessionId: props.session.sessionId,
          sessionEpoch: props.session.sessionEpoch,
          bytesBase64,
          byteStart: "9007199254740993",
          byteEnd,
          acceptedRanges: [...acceptedRanges],
          unknownRanges: [...unknownRanges],
          peerAcknowledged: false,
          outcome,
        },
      },
    };
    view.rerender(<SendPanel {...props} operations={[settled]} />);
    expect(receipt).toHaveTextContent(labels[outcome]);
    expect(receipt).not.toHaveTextContent(labels.succeeded);
    view.rerender(<SendPanel {...props} operations={[]} />);
    expect(receipt).toHaveTextContent(labels[outcome]);
    for (const text of expected) expect(receipt).toHaveTextContent(text);
    expect(receipt).toHaveTextContent(labels.peerUnconfirmed);
    expect(screen.getByRole("textbox", { name: labels.draft })).toHaveValue(
      "original",
    );
    expect(send).toHaveBeenCalledOnce();
  },
);

it("uses the exact preview bytes for sending CRLF and preserves the draft", async () => {
  const send = vi.fn().mockResolvedValue(operation());
  render(
    <SendPanel
      session={session()}
      draft="Hi"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />,
  );
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Line ending" }), {
    key: "Enter",
  });
  fireEvent.keyDown(screen.getByRole("option", { name: "CRLF" }), {
    key: "Enter",
  });
  expect(screen.getByLabelText(labels.draftByteCount)).toHaveTextContent("4 B");
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(Array.from(send.mock.calls[0]![0] as Uint8Array)).toEqual([
    72, 105, 13, 10,
  ]);
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveValue("Hi");
});
it("never invokes send for invalid HEX or read-only sessions", () => {
  const send = vi.fn();
  const view = render(
    <SendPanel
      session={session()}
      draft="0Z"
      initialMode="hex"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />,
  );
  expect(screen.getByRole("textbox", { name: "Send input" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  view.rerender(
    <SendPanel
      session={{ ...session(), readOnly: true }}
      draft="41"
      onDraftChange={() => {}}
      labels={labels}
      onSend={send}
    />,
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
});

it("keeps local drafts editable when the source send gate is read-only", () => {
  const change = vi.fn(),
    send = vi.fn();
  render(
    <SendPanel
      readOnly
      labels={labels}
      draft="AT"
      onDraftChange={change}
      onSend={send}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Send input" });
  expect(input).not.toHaveAttribute("readonly");
  fireEvent.change(input, { target: { value: "AT+GMR" } });
  expect(change).toHaveBeenCalledWith("AT+GMR");
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByText("Read only")).toBeInTheDocument();
});

it("keeps caption actions keyboard reachable without admitting a readonly send", async () => {
  const action = vi.fn(),
    send = vi.fn(),
    user = userEvent.setup();
  render(
    <SendPanel
      readOnly
      draft="AT"
      draftCaption="Unconnected draft"
      draftActions={<button onClick={action}>Save drafts</button>}
      labels={labels}
      onDraftChange={vi.fn()}
      onSend={send}
    />,
  );
  const button = screen.getByRole("button", { name: "Save drafts" });
  expect(button).toBeVisible();
  button.focus();
  await user.keyboard("{Enter}");
  expect(action).toHaveBeenCalledOnce();
  expect(
    screen.getByRole("textbox", { name: "Send input" }),
  ).toHaveAccessibleDescription("Unconnected draft");
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(send).not.toHaveBeenCalled();
});

function holdSendFixture() {
  const current = session();
  const target = {
    hostId: "host",
    kind: "session" as const,
    id: current.sessionId,
    sessionId: current.sessionId,
    sessionEpoch: current.sessionEpoch,
  };
  const full: Operation = {
    ...operation(),
    actionId: "session.tx",
    target,
    result: {
      kind: "tx",
      value: {
        operationId: "operation",
        sessionId: current.sessionId,
        sessionEpoch: current.sessionEpoch,
        outcome: "accepted",
        bytesBase64: "QVQ=",
        byteStart: "0",
        byteEnd: "2",
        acceptedRanges: [{ start: "0", end: "2" }],
        unknownRanges: [],
        peerAcknowledged: false,
      },
    },
  };
  const send = vi
    .fn<SendPanelProps["onSend"]>()
    .mockResolvedValue({ ...full, state: "queued", result: undefined });
  const wait = vi
    .fn<NonNullable<SendPanelProps["waitForSend"]>>()
    .mockResolvedValue(full);
  return {
    full,
    send,
    wait,
    props: {
      session: current,
      labels,
      draft: "AT",
      onDraftChange: vi.fn(),
      onSend: send,
      holdSend: { scope: "view", target },
      waitForSend: wait,
    },
  };
}

it.each([true, false])(
  "guards send button activation but accepts a direct assistive click (hold enabled: %s)",
  async (canHold) => {
    vi.useFakeTimers();
    try {
      const { props, send } = holdSendFixture();
      render(
        <SendPanel
          {...props}
          holdSend={canHold ? props.holdSend : undefined}
        />,
      );
      const button = screen.getByRole("button", { name: labels.send });
      act(() => button.focus());
      expect(button).toHaveFocus();
      for (const key of ["Enter", " "]) {
        for (const extra of [
          { shiftKey: true },
          { ctrlKey: true },
          { altKey: true },
          { metaKey: true },
          { isComposing: true },
          { keyCode: 229 },
          { repeat: true },
        ]) {
          // jsdom 不会自动合成按钮点击，需同时核对浏览器默认激活已被阻止。
          expect(fireEvent.keyDown(button, { key, ...extra })).toBe(false);
          await act(() => vi.advanceTimersByTimeAsync(400));
          fireEvent.keyUp(button, { key });
          expect(send).not.toHaveBeenCalled();
        }
      }
      await act(async () => {
        fireEvent.click(button, { detail: 0 });
      });
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0]![0]).toEqual(Uint8Array.of(0x41, 0x54));
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  },
);

it("tracks manual RTS across a delay change without ever repeating", async () => {
  vi.useFakeTimers();
  try {
    const { props, send } = holdSendFixture();
    const panel = (beforeMs: string) => (
      <SendPanel
        {...props}
        turnaround={{
          enabled: true,
          params: { txRts: true, beforeMs, afterMs: "0" },
        }}
      />
    );
    const view = render(panel("0"));
    const button = screen.getByRole("button", { name: labels.send });
    fireEvent.keyDown(button, { key: " " });
    await act(async () => vi.advanceTimersByTimeAsync(950));
    expect(send).not.toHaveBeenCalled();
    view.rerender(panel("7"));
    fireEvent.keyUp(button, { key: " " });
    expect(send).not.toHaveBeenCalled();
    fireEvent.keyDown(button, { key: " " });
    await act(async () => vi.advanceTimersByTimeAsync(950));
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.keyUp(button, { key: " " });
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[4]).toEqual({
      txRts: true,
      beforeMs: "7",
      afterMs: "0",
    });
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("reports unconfirmed direction even if all bytes reached the driver", async () => {
  const { full, wait, props, send } = holdSendFixture();
  if (full.result?.kind !== "tx") throw new Error("Expected TX receipt");
  wait.mockResolvedValue({
    ...full,
    state: "unknown",
    result: {
      kind: "tx",
      value: {
        ...full.result.value,
        backendError: {
          code: "CONTROL_UNKNOWN",
          message: "RTS not confirmed",
          retryable: false,
        },
      },
    },
  });
  render(
    <SendPanel
      {...props}
      turnaround={{
        enabled: true,
        params: { txRts: true, beforeMs: "0", afterMs: "0" },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: labels.send }));
  const receipt = await openReceipt();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    labels.controlUnknown,
  );
  expect(receipt).toHaveTextContent(labels.unknown);
  expect(receipt).toHaveTextContent(labels.accepted);
  fireEvent.click(screen.getByRole("button", { name: labels.receipt }));
  let refuse!: () => void;
  send.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      refuse = () => reject(new Error("refused"));
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: labels.send }));
  const previous = await openReceipt();
  expect(previous).toHaveTextContent(labels.previousReceipt);
  expect(previous).toHaveAttribute("aria-live", "off");
  expect(
    screen.getByText(`${labels.previousReceipt}: ${labels.unknown}`),
  ).toHaveAttribute("role", "status");
  expect(previous).toHaveTextContent(labels.controlUnknown);
  await act(async () => refuse());
  expect(previous).toHaveTextContent(labels.controlUnknown);
  expect(previous).toHaveTextContent(labels.accepted);
  expect(previous).not.toHaveTextContent(labels.transferUnknownHint);
  expect(getUserLog()).toContainEqual(
    expect.objectContaining({ message: `${labels.send}: ${labels.failed}` }),
  );
  expect(send).toHaveBeenCalledTimes(2);
  expect(wait).toHaveBeenCalledOnce();
});

it("repeats only after complete Host settlement and stops on a partial write", async () => {
  vi.useFakeTimers();
  try {
    const { full, send, wait, props } = holdSendFixture();
    let finish!: (result: Operation) => void;
    const pending = new Promise<Operation>((resolve) => {
      finish = resolve;
    });
    const result = full.result;
    if (result?.kind !== "tx") throw new Error("Expected a TX receipt");
    wait.mockReturnValueOnce(pending).mockResolvedValueOnce({
      ...full,
      result: {
        kind: "tx",
        value: {
          ...result.value,
          outcome: "partial",
          acceptedRanges: [{ start: "0", end: "1" }],
        },
      },
    });
    render(<SendPanel {...props} />);
    const hold = screen.getByRole("button", { name: labels.send });

    fireEvent.keyDown(hold, { key: " " });
    await act(() => vi.advanceTimersByTimeAsync(349));
    expect(send).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(send).toHaveBeenCalledExactlyOnceWith(
      Uint8Array.of(0x41, 0x54),
      expect.any(AbortSignal),
      undefined,
      props.session.revision,
    );
    expect(wait).toHaveBeenCalledOnce();
    fireEvent.keyDown(hold, { key: " ", repeat: true });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(send).toHaveBeenCalledOnce();

    await act(async () => finish(full));
    await act(() => vi.advanceTimersByTimeAsync(179));
    expect(send).toHaveBeenCalledOnce();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(send).toHaveBeenCalledTimes(2);
    expect(hold).not.toHaveAttribute("aria-busy");
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(send).toHaveBeenCalledTimes(2);
    fireEvent.keyUp(hold, { key: " " });
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("does not restore a revoked receipt when an outstanding wait settles", async () => {
  const { full, wait, props, send } = holdSendFixture();
  let finish!: (value: Operation) => void;
  wait.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  let revoke!: () => void;
  const tracker = createViewSend("view", (_id, listener) => {
    revoke = () => listener(undefined);
    return () => {};
  });
  render(<SendPanel {...props} viewSend={tracker} />);
  fireEvent.click(screen.getByRole("button", { name: labels.send }));
  await waitFor(() => expect(wait).toHaveBeenCalledOnce());
  await openReceipt();
  act(() => revoke());
  expect(
    screen.queryByRole("status", { name: labels.receipt }),
  ).not.toBeInTheDocument();
  await act(async () => finish(full));
  expect(screen.getByRole("button", { name: labels.receipt })).toBeDisabled();
  expect(tracker.snapshot().receipt).toBeUndefined();
  expect(tracker.snapshot().pending).toBeUndefined();
  expect(send).toHaveBeenCalledOnce();
  act(() => tracker.update({ receipt: operation("replacement") }));
  expect(
    screen.queryByRole("status", { name: labels.receipt }),
  ).not.toBeInTheDocument();
  expect(await openReceipt()).toHaveTextContent("replacement");
});

it("identifies the previous receipt during a new submission and after refusal", async () => {
  const { full, props, send } = holdSendFixture();
  const tracker = createViewSend("view");
  const view = render(
    <SendPanel {...props} viewSend={tracker} deviceName="port A" />,
  );
  const button = screen.getByRole("button", { name: labels.send });
  fireEvent.click(button);
  await waitFor(() => expect(tracker.snapshot().receipt).toEqual(full));
  view.rerender(
    <SendPanel {...props} viewSend={tracker} deviceName="port B" />,
  );
  let refuse!: () => void;
  send.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      refuse = () => reject(new Error("refused"));
    }),
  );
  fireEvent.click(button);
  const receipt = await openReceipt();
  expect(receipt).toHaveTextContent("Previous receipt");
  expect(receipt).toHaveTextContent("port A");
  expect(receipt).not.toHaveTextContent("port B");
  await act(async () => refuse());
  expect(tracker.snapshot().error).toBeDefined();
  expect(receipt).toHaveTextContent("Previous receipt");
  expect(receipt).toHaveTextContent("port A");
  expect(send).toHaveBeenCalledTimes(2);
});

it("keeps a late terminal receipt after a failed wait and shared history eviction", async () => {
  const { full, wait, props, send } = holdSendFixture();
  wait.mockRejectedValue(new Error("status unavailable"));
  const view = render(<SendPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: labels.send }));
  await waitFor(() =>
    expect(getUserLog()).toContainEqual(
      expect.objectContaining({ message: labels.sendWaitFailed }),
    ),
  );
  const receipt = await openReceipt();
  expect(receipt).toHaveTextContent(labels.unknown);
  expect(receipt).not.toHaveTextContent(labels.queued);
  expect(receipt).toHaveTextContent(labels.transferUnknownHint);
  const terminal = { ...full, revision: "3" };
  view.rerender(<SendPanel {...props} operations={[terminal]} />);
  expect(receipt).toHaveTextContent(labels.succeeded);
  expect(receipt).not.toHaveTextContent(labels.transferUnknownHint);
  view.rerender(<SendPanel {...props} operations={[]} />);
  expect(receipt).toHaveTextContent(labels.succeeded);
  expect(screen.queryByText(labels.sendWaitFailed)).not.toBeInTheDocument();
  expect(send).toHaveBeenCalledOnce();
});

it("stops held sends when a stale success predates admission", async () => {
  vi.useFakeTimers();
  try {
    const { full, send, wait, props } = holdSendFixture();
    send.mockResolvedValue({
      ...full,
      state: "queued",
      result: undefined,
      revision: "9007199254740993",
    });
    wait.mockResolvedValue({ ...full, revision: "9007199254740992" });
    render(<SendPanel {...props} />);
    const hold = screen.getByRole("button", { name: labels.send });
    fireEvent.keyDown(hold, { key: " " });
    await act(() => vi.advanceTimersByTimeAsync(950));
    expect(send).toHaveBeenCalledOnce();
    expect(hold).not.toHaveAttribute("aria-busy");
    expect(getUserLog()).toEqual([
      expect.objectContaining({ message: labels.sendWaitFailed }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: labels.receipt }));
    expect(
      screen.getByRole("status", { name: labels.receipt }),
    ).toHaveTextContent(labels.transferUnknownHint);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it("stops repeating and keeps the admitted receipt when status cannot be read", async () => {
  vi.useFakeTimers();
  try {
    const { send, wait, props } = holdSendFixture();
    wait.mockRejectedValue(new Error("Status read failed"));
    render(<SendPanel {...props} />);
    const hold = screen.getByRole("button", { name: labels.send });

    fireEvent.keyDown(hold, { key: " " });
    await act(() => vi.advanceTimersByTimeAsync(950));

    expect(send).toHaveBeenCalledOnce();
    expect(hold).not.toHaveAttribute("aria-busy");
    expect(getUserLog()).toEqual([
      expect.objectContaining({ message: labels.sendWaitFailed }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: labels.receipt }));
    expect(
      screen.getByRole("status", { name: labels.receipt }),
    ).toHaveTextContent(labels.transferUnknownHint);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

it.each(["file_protocol", "configuration_trial"] as const)(
  "ends a held send during %s and waits for a fresh press after release",
  async (kind) => {
    vi.useFakeTimers();
    try {
      const { full, send, wait, props } = holdSendFixture();
      wait.mockResolvedValue(full);
      const view = render(<SendPanel {...props} />);
      const hold = screen.getByRole("button", { name: labels.send });
      fireEvent.keyDown(hold, { key: " " });
      await act(() => vi.advanceTimersByTimeAsync(350));
      expect(send).toHaveBeenCalledOnce();

      const lease = {
        kind,
        state: "active",
        leaseId: "file-lease",
        sessionId: props.session.sessionId,
        sessionEpoch: props.session.sessionEpoch,
        actorId: "protocol-actor",
        ownerOperationId: "protocol-owner",
        executionMode: "independent",
        expiresAtMonoNs: "5000",
      } as const;
      view.rerender(
        <SendPanel {...props} session={{ ...props.session, lease }} />,
      );
      expect(hold).not.toHaveAttribute("aria-busy");
      const draft = screen.getByRole("textbox", { name: labels.draft });
      const openFile = vi.fn();
      for (const state of ["active", "revoking"] as const) {
        view.rerender(
          <SendPanel
            {...props}
            onSendFile={openFile}
            session={{ ...props.session, lease: { ...lease, state } }}
          />,
        );
        expect(hold).toBeDisabled();
        expect(hold).toHaveAccessibleDescription(
          kind === "file_protocol"
            ? labels.fileProtocolConflict
            : labels.configurationTrial,
        );
        const upload = screen.getByRole("button", { name: labels.sendFile });
        expect(upload).toBeDisabled();
        fireEvent.click(upload);
        expect(openFile).not.toHaveBeenCalled();
        expect(draft).toHaveValue("AT");
        expect(draft).not.toHaveAttribute("readonly");
        fireEvent.click(hold);
        fireEvent.keyDown(draft, { key: "Enter", ctrlKey: true });
        expect(send).toHaveBeenCalledOnce();
      }
      view.rerender(
        <SendPanel
          {...props}
          session={{ ...props.session, lease: { ...lease, state: "released" } }}
        />,
      );
      expect(hold).toBeEnabled();
      await act(() => vi.advanceTimersByTimeAsync(800));
      expect(send).toHaveBeenCalledOnce();

      fireEvent.keyUp(hold, { key: " " });
      fireEvent.keyDown(hold, { key: " " });
      await act(() => vi.advanceTimersByTimeAsync(350));
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  },
);

it.each([
  "short press",
  "release",
  "blur",
  "hidden",
  "draft",
  "permission",
  "disconnect",
  "epoch",
  "revision",
] as const)(
  "stops held TX on %s and keeps an admitted write intact",
  async (change) => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    try {
      const { full, send, wait, props } = holdSendFixture();
      let finish!: (result: Operation) => void;
      wait.mockReturnValue(
        new Promise<Operation>((resolve) => {
          finish = resolve;
        }),
      );
      const view = render(<SendPanel {...props} />);
      const hold = screen.getByRole("button", { name: labels.send });
      fireEvent.keyDown(hold, { key: "Enter" });
      if (change === "short press") {
        fireEvent.keyUp(hold, { key: "Enter" });
        await act(() => vi.advanceTimersByTimeAsync(600));
        expect(send).toHaveBeenCalledOnce();
        expect(wait).toHaveBeenCalledOnce();
        return;
      }
      await act(() => vi.advanceTimersByTimeAsync(350));
      expect(send).toHaveBeenCalledOnce();
      const waitSignal = wait.mock.calls[0]?.[1];
      const sentSignal = send.mock.calls[0]?.[1];
      if (!waitSignal || !sentSignal)
        throw new Error("Missing active Host request signals");
      if (change === "release") fireEvent.keyUp(hold, { key: "Enter" });
      if (change === "blur") fireEvent(window, new Event("blur"));
      if (change === "hidden") {
        hidden.mockReturnValue(true);
        fireEvent(document, new Event("visibilitychange"));
      }
      if (change === "draft")
        view.rerender(<SendPanel {...props} draft="other" />);
      if (change === "permission")
        view.rerender(<SendPanel {...props} permissionAllowed={false} />);
      if (change === "disconnect")
        view.rerender(
          <SendPanel
            {...props}
            session={{ ...props.session, state: "disconnected" }}
          />,
        );
      if (change === "epoch")
        view.rerender(
          <SendPanel
            {...props}
            session={{ ...props.session, sessionEpoch: "92" }}
          />,
        );
      if (change === "revision")
        view.rerender(
          <SendPanel
            {...props}
            session={{ ...props.session, revision: "31" }}
          />,
        );
      expect(wait).toHaveBeenCalledWith(
        expect.objectContaining({ state: "queued" }),
        sentSignal,
        "terminal",
      );
      expect(waitSignal.aborted).toBe(change === "epoch");
      if (change === "release") {
        expect(hold).toHaveAttribute("aria-busy", "true");
        expect(hold).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(hold);
        expect(send).toHaveBeenCalledOnce();
      }
      await act(async () => finish(full));
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(send).toHaveBeenCalledOnce();
      expect(hold).not.toHaveAttribute("aria-busy");
    } finally {
      hidden.mockRestore();
      cleanup();
      vi.useRealTimers();
    }
  },
);
