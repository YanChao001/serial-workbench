import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReceiveText } from "./receive-text";

const input = "A\u0001B\r\n".repeat(4000);

function nativeTaskQueue() {
  let frame: FrameRequestCallback | undefined;
  const tasks: { run: () => void; signal: AbortSignal; priority: string }[] =
    [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = undefined;
  });
  vi.stubGlobal("scheduler", {
    async postTask(
      run: () => void,
      { signal, priority }: { signal: AbortSignal; priority: string },
    ) {
      tasks.push({ run, signal, priority });
    },
  });
  return {
    tasks,
    hasFrame: () => frame !== undefined,
    hasWork: () => frame !== undefined || tasks.length > 0,
    nextTask() {
      if (frame) this.paint();
      const task = tasks.shift();
      if (!task) throw new Error("No queued append");
      return task;
    },
    paint() {
      const callback = frame;
      if (!callback) throw new Error("No pending paint");
      frame = undefined;
      act(() => callback(0));
    },
  };
}

describe("ReceiveText staged append", () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderPayload(initial = "Hello") {
    const followAfterAppend = vi.fn();
    const view = (text: string) => (
      <ReceiveText
        text={text}
        unwrapped={false}
        stageEligible
        followAfterAppend={followAfterAppend}
      />
    );
    const { container, rerender } = render(view(initial));
    return {
      followAfterAppend,
      container,
      payload: container.firstElementChild!,
      update: (text: string) => rerender(view(text)),
    };
  }

  it.each(["forward", "backward"])(
    "keeps a %s selection of the payload from growing with incoming text",
    (direction) => {
      const { payload, update } = renderPayload();
      const selection = document.getSelection()!;
      const range = document.createRange();
      range.selectNodeContents(payload);
      selection.removeAllRanges();
      try {
        if (direction === "forward") selection.addRange(range);
        else selection.setBaseAndExtent(payload, range.endOffset, payload, 0);
        expect(selection.toString()).toBe("Hello");

        update("HelloWorld");
        expect(payload.textContent).toBe("HelloWorld");
        expect(selection.toString()).toBe("Hello");
        expect(selection.anchorOffset).toBe(direction === "forward" ? 0 : 1);
        expect(selection.focusOffset).toBe(direction === "forward" ? 1 : 0);

        const tail = payload.lastChild;
        update("HelloWorld!");
        expect(payload.lastChild).toBe(tail);
        expect(selection.toString()).toBe("Hello");
      } finally {
        selection.removeAllRanges();
      }
    },
  );

  it.each(["none", "caret", "outer"])(
    "continues the same text node with selection state %s",
    (state) => {
      const { payload, container, update } = renderPayload();
      const first = payload.firstChild;
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      try {
        if (state === "caret")
          selection.setBaseAndExtent(payload, 1, payload, 1);
        if (state === "outer")
          selection.setBaseAndExtent(container, 0, container, 1);
        update("HelloWorld");
        expect(payload.lastChild).toBe(first);
        expect(payload.textContent).toBe("HelloWorld");
        if (state === "caret") {
          expect(selection.isCollapsed).toBe(true);
          expect(selection.anchorNode).toBe(payload);
          expect(selection.anchorOffset).toBe(1);
        }
        if (state === "outer") expect(selection.toString()).toBe("HelloWorld");
      } finally {
        selection.removeAllRanges();
      }
    },
  );

  it.each(["forward", "backward"])(
    "keeps a %s selection inside the unfinished line when it closes",
    (direction) => {
      const { payload, update } = renderPayload();
      const tail = payload.firstChild!;
      const selection = document.getSelection()!;
      const [start, end] = direction === "forward" ? [1, 4] : [4, 1];
      selection.setBaseAndExtent(tail, start, tail, end);
      try {
        update("Hello!\r\nnext");
        expect(payload.textContent).toBe("Hello!\r\nnext");
        expect(selection.toString()).toBe("ell");
        expect(selection.anchorNode).toBe(tail);
        expect(selection.anchorOffset).toBe(start);
        expect(selection.focusNode).toBe(tail);
        expect(selection.focusOffset).toBe(end);
      } finally {
        selection.removeAllRanges();
      }
    },
  );

  it("isolates tab-heavy unbroken bursts but coalesces small and sparse writes", () => {
    const { payload, update } = renderPayload();
    const prefix = "Hello" + "\t".repeat(255);
    update(prefix);
    const sparse = prefix + "\t".repeat(15).padEnd(256, "x");
    update(sparse);
    expect(payload.childNodes).toHaveLength(1);
    const dense = "\t".repeat(16).padEnd(256, "x");
    const text = sparse + dense.repeat(4);
    for (let i = 1; i <= 4; i++) update(sparse + dense.repeat(i));
    expect(payload.childNodes).toHaveLength(5);
    expect(payload.firstChild?.textContent).toBe(sparse);
    const tail = payload.lastChild;
    update(text + "end\r\n");
    expect(payload.lastChild).toBe(tail);
    expect(payload.textContent).toBe(text + "end\r\n");
  });

  it("keeps completed lines together and extends only the unfinished tail", () => {
    const closed = "温度 e\u0301 🧪\r\n".repeat(512);
    const view = (text: string) => (
      <ReceiveText
        text={text}
        unwrapped={false}
        stageEligible
        followAfterAppend={vi.fn()}
      />
    );
    const { container, rerender } = render(view(closed + "文"));
    const payload = container.firstElementChild!;
    const first = payload.firstChild;
    const tail = payload.lastChild;
    expect(payload.childNodes).toHaveLength(2);
    expect(first?.textContent).toBe(closed);
    expect(tail?.textContent).toBe("文");
    rerender(view(closed + "文本\r\n"));
    expect(payload.firstChild).toBe(first);
    expect(first?.textContent).toBe(closed);
    expect(payload.lastChild).toBe(tail);
    expect(tail?.textContent).toBe("文本\r\n");
  });

  it("keeps a cross-node selection exact when CRLF and combining marks arrive in parts", () => {
    const queue = nativeTaskQueue();
    const props = {
      unwrapped: false,
      stageEligible: true,
      followAfterAppend: vi.fn(),
    };
    const first = "[" + "x".repeat(1024) + "e";
    const { container, rerender } = render(
      <ReceiveText {...props} text={first} />,
    );
    rerender(<ReceiveText {...props} text={first + "\u0301\r"} />);
    const text = first + "\u0301\r\n" + "🧪e\u0301\r\n".repeat(200) + "尾]";
    rerender(<ReceiveText {...props} text={text} />);
    const payload = container.firstElementChild!;
    expect(payload.textContent).toBe(text);
    const start = payload.firstChild;
    const end = payload.lastChild;
    if (!(start instanceof Text) || !(end instanceof Text) || start === end)
      throw new Error("Expected a selection spanning multiple text nodes");
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(start, 1, end, end.length - 1);
    const selected = text.slice(1, -1);
    try {
      expect(selection.toString()).toBe(selected);
      rerender(<ReceiveText {...props} text={text + input} />);
      queue.paint();
      expect(selection.toString()).toBe(selected);
      rerender(
        <ReceiveText {...props} text={text + input} stageEligible={false} />,
      );
      expect(payload.textContent).toBe(text + input);
      expect(selection.anchorNode).toBe(start);
      expect(selection.focusNode).toBe(end);
      expect(selection.toString()).toBe(selected);
    } finally {
      selection.removeAllRanges();
    }
  });

  it.each(["", "Ready"])(
    "keeps making progress when a continuation stalls after %j",
    (prefix) => {
      vi.useFakeTimers();
      try {
        const queue = nativeTaskQueue();
        const { container, update, followAfterAppend } = renderPayload(prefix);
        update(prefix + input);
        queue.paint();
        const first = container.textContent!;
        const stalled = queue.tasks.shift()!;
        act(() => vi.advanceTimersByTime(999));
        expect(container.textContent).toBe(first);
        act(() => vi.advanceTimersByTime(1));
        expect(stalled.signal.aborted).toBe(true);
        const second = container.textContent!;
        expect(second.length).toBeGreaterThan(first.length);
        expect(second.length).toBeLessThan(prefix.length + input.length);
        act(stalled.run);
        expect(container.textContent).toBe(second);
        expect(followAfterAppend).toHaveBeenCalledTimes(2);
        while (queue.hasWork()) act(queue.nextTask().run);
        expect(container.textContent).toBe(prefix + input);
        const calls = followAfterAppend.mock.calls.length;
        act(() => vi.advanceTimersByTime(2000));
        expect(followAfterAppend).toHaveBeenCalledTimes(calls);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(["timeout", "replace"])(
    "releases a pending background frame on %s",
    (action) => {
      vi.useFakeTimers();
      try {
        const queue = nativeTaskQueue();
        const { container, update, followAfterAppend } = renderPayload(input);
        queue.paint();
        act(queue.tasks.shift()!.run);
        expect(queue.tasks).toHaveLength(0);
        expect(queue.hasFrame()).toBe(true);
        const shown = container.textContent;
        act(() => vi.advanceTimersByTime(999));
        expect(container.textContent).toBe(shown);
        if (action === "replace") update("OK");
        act(() => vi.advanceTimersByTime(1));
        if (action === "timeout") {
          expect(queue.hasFrame()).toBe(true);
          expect(followAfterAppend).toHaveBeenCalledTimes(3);
          expect(container.textContent!.length).toBeGreaterThan(shown!.length);
          expect(container.textContent!.length).toBeLessThan(input.length);
        }
        act(() => vi.advanceTimersByTime(1000));
        expect(queue.hasWork()).toBe(false);
        expect(container.textContent).toBe(action === "replace" ? "OK" : input);
        expect(followAfterAppend).toHaveBeenCalledTimes(
          action === "replace" ? 2 : 4,
        );
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("retires both continuation paths on replacement", () => {
    vi.useFakeTimers();
    try {
      const queue = nativeTaskQueue();
      const { container, update, followAfterAppend } = renderPayload(input);
      queue.paint();
      update("OK");
      act(() => vi.advanceTimersByTime(2000));
      act(queue.tasks.shift()!.run);
      expect(container.textContent).toBe("OK");
      expect(followAfterAppend).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["freeze", "switch"])(
    "keeps a staged prefix through a wrap change and cancels pending work on %s",
    (action) => {
      const queue = nativeTaskQueue();
      const props = {
        text: input,
        stageEligible: true,
        followAfterAppend: vi.fn(),
      };
      const { container, rerender } = render(
        <ReceiveText {...props} key="old" unwrapped={false} />,
      );
      queue.paint();
      const first = container.textContent!;
      expect(first.length).toBeGreaterThan(0);
      expect(first.length).toBeLessThan(input.length);
      expect(first.endsWith("\r\n")).toBe(true);
      expect(input.startsWith(first)).toBe(true);
      const pending = queue.tasks[0]!;
      expect(pending.priority).toBe("background");

      rerender(<ReceiveText {...props} key="old" unwrapped />);
      expect(container.textContent).toBe(first);
      expect(container.firstElementChild).toHaveAttribute(
        "data-unwrapped",
        "true",
      );
      expect(pending.signal.aborted).toBe(false);
      expect(queue.tasks).toHaveLength(1);

      if (action === "freeze") {
        rerender(
          <ReceiveText {...props} key="old" unwrapped stageEligible={false} />,
        );
        expect(container.textContent).toBe(input);
      } else {
        rerender(
          <ReceiveText {...props} key="new" unwrapped text="new view" />,
        );
        expect(container.textContent).toBe("new view");
      }
      expect(pending.signal.aborted).toBe(true);
      expect(props.followAfterAppend).toHaveBeenCalledTimes(1);
    },
  );

  it.each([2048, 3071])(
    "yields after the first complete line of a dense %i-unit continuation",
    (size) => {
      const queue = nativeTaskQueue();
      const prefix = "prefix";
      const line = "end\r\n";
      const tail = (
        line +
        "x".repeat(1024 - line.length) +
        "\x0e".repeat(128)
      ).padEnd(size, "x");
      const { container, update } = renderPayload(prefix);
      update(prefix + tail);
      expect(container.textContent).toBe(prefix);
      queue.paint();
      expect(container.textContent).toBe(prefix + line);
      const task = queue.nextTask();
      expect(task.priority).toBe("user-visible");
      act(task.run);
      expect(container.textContent).toBe(prefix + tail);
      expect(queue.hasWork()).toBe(false);
    },
  );

  it("keeps small, sparse and late-break continuations synchronous", () => {
    const queue = nativeTaskQueue();
    const { container, update } = renderPayload();
    let text = "Hello";
    for (const [size, controls, lf] of [
      [2047, 128, 128],
      [2048, 127, 128],
      [3071, 128, 1024],
    ] as const) {
      text += ("\x0e".repeat(controls).padEnd(lf, "x") + "\n").padEnd(
        size,
        "x",
      );
      update(text);
      expect(container.textContent).toBe(text);
      expect(queue.hasWork()).toBe(false);
    }
  });

  it("only stages a short continuation with dense control characters", () => {
    const queue = nativeTaskQueue();
    const dense = "\x0e\x1f".repeat(64).padEnd(4096, "x");
    const { container, update } = renderPayload(dense);
    expect(container.textContent).toBe(dense);
    const sparse = "\x0e".repeat(127).padEnd(1024, "x");
    const prefix = dense + sparse.repeat(3);
    update(prefix);
    expect(container.textContent).toBe(prefix);
    const next = prefix + dense.slice(0, 3071);
    update(next);
    expect(container.textContent).toBe(next);
    expect(queue.hasWork()).toBe(false);
    const second = "x".repeat(1024) + dense.slice(0, 2048);
    update(next + second);
    expect(container.textContent).toBe(next);
    queue.paint();
    expect(container.textContent).toBe(next + second.slice(0, 2048));
    const task = queue.nextTask();
    expect(task.priority).toBe("user-visible");
    act(task.run);
    expect(container.textContent).toBe(next + second);
    expect(queue.hasWork()).toBe(false);
  });

  it("appends short user-visible chunks to an existing row at CRLF boundaries", () => {
    const queue = nativeTaskQueue();
    const props = {
      unwrapped: false,
      stageEligible: true,
      followAfterAppend: vi.fn(),
    };
    const prefix = "hello\n";
    const { container, rerender } = render(
      <ReceiveText {...props} text={prefix} />,
    );
    rerender(<ReceiveText {...props} text={prefix + input} />);
    queue.paint();
    expect(container.textContent?.startsWith(prefix)).toBe(true);
    expect(queue.tasks).toHaveLength(1);
    while (queue.tasks.length) {
      const task = queue.tasks.shift()!;
      expect(task.priority).toBe("user-visible");
      const before = container.textContent!.length;
      act(task.run);
      const added = container.textContent!.slice(before);
      expect(added.length).toBeLessThanOrEqual(4100);
      expect(added.endsWith("\r\n")).toBe(true);
    }
    expect(container.textContent).toBe(prefix + input);
  });

  it.each([
    { initial: true, tail: 80 },
    { initial: false, tail: 256 },
    { initial: false, tail: 257 },
    { initial: true, tail: 80, extend: 220 },
    { initial: false, tail: 256, extend: 1 },
    { initial: false, tail: 257, extend: 1 },
  ])(
    "bounds the final append for initial=$initial tail=$tail extend=$extend",
    ({ initial, tail, extend = 0 }) => {
      const queue = nativeTaskQueue();
      const followAfterAppend = vi.fn();
      const view = (text: string) => (
        <ReceiveText
          text={text}
          unwrapped={false}
          stageEligible
          followAfterAppend={followAfterAppend}
        />
      );
      const prefix = initial ? "" : "rx\n";
      const { container, rerender } = render(view(prefix));
      const line = "A\u0001\r\n";
      const first = prefix + line.repeat(512);
      const body =
        first + line.repeat(initial ? 3071 : 2047) + "文".repeat(extend) + line;
      const text = body + "x".repeat(tail - 2) + "🧪";
      rerender(view(text));
      queue.paint();
      expect(container.textContent).toBe(first);
      if (!initial) act(queue.tasks.shift()!.run);
      act(queue.tasks.shift()!.run);
      if (tail > 256) {
        expect(container.textContent).toBe(body);
        act(queue.tasks.shift()!.run);
      }
      expect(container.textContent).toBe(text);
      expect(queue.tasks).toHaveLength(0);
      expect(followAfterAppend).toHaveBeenCalledTimes(
        initial ? 2 : tail > 256 ? 4 : 3,
      );
    },
  );

  it.each([
    [14592, 12288],
    [14593, 4096],
  ])(
    "shortens the first background append only for a multi-part backlog of %i",
    (remaining, budget) => {
      const queue = nativeTaskQueue();
      const first = "a\u0001".repeat(1024);
      const text = first + "x".repeat(remaining);
      const { container } = renderPayload(text);
      queue.paint();
      expect(container.textContent).toBe(first);
      const task = queue.tasks.shift()!;
      expect(task.priority).toBe("background");
      act(task.run);
      expect(container.textContent).toBe(text.slice(0, 2048 + budget));
      expect(queue.hasFrame()).toBe(true);
      expect(queue.tasks).toHaveLength(0);
      act(queue.nextTask().run);
      expect(container.textContent).toBe(text);
      expect(queue.hasWork()).toBe(false);
    },
  );

  it.each([true, false])(
    "bounds sparse continuations with initial=%s",
    (initial) => {
      const queue = nativeTaskQueue();
      const prefix = initial ? "" : "Ready\n";
      const { container, update } = renderPayload(prefix);
      const first = "a\u0001".repeat(1023) + "\r\n";
      const slice = initial ? 12288 : 4096;
      const text =
        prefix +
        first +
        "x".repeat(slice - 1) +
        "🧪" +
        "b".repeat(26000) +
        "\r\nfinish";
      update(text);
      queue.paint();
      expect(container.textContent).toBe(prefix + first);
      let count = 0;
      while (queue.hasWork()) {
        const before = container.textContent!.length;
        act(queue.nextTask().run);
        const added = container.textContent!.slice(before);
        expect(added.length).toBeGreaterThan(0);
        expect(added.length).toBeLessThanOrEqual(slice + 2048 + 256);
        expect(added).not.toMatch(/[\uD800-\uDFFF]/u);
        expect(added.endsWith("\r")).toBe(false);
        expect(++count).toBeLessThan(12);
      }
      expect(container.textContent).toBe(text);
    },
  );

  it("yields on a costly line without LF but shows plain text immediately", () => {
    const queue = nativeTaskQueue();
    const plain = "x".repeat(32000);
    const { container, update } = renderPayload(plain);
    expect(container.textContent).toBe(plain);
    const text = "\u0001a".repeat(16000);
    update(text);
    expect(queue.hasFrame()).toBe(true);
    queue.paint();
    expect(container.textContent).toBe(text.slice(0, 2048));
    while (queue.hasWork()) act(queue.nextTask().run);
    expect(container.textContent).toBe(text);
  });

  it("shows a replacement short message before the old first frame", () => {
    const queue = nativeTaskQueue();
    const { container, update, followAfterAppend } = renderPayload(input);
    expect(queue.hasFrame()).toBe(true);
    expect(container.textContent).toBe("");
    update("OK");
    expect(container.textContent).toBe("OK");
    expect(queue.hasFrame()).toBe(false);
    expect(followAfterAppend).not.toHaveBeenCalled();
  });

  it.each(["extend", "replace"])(
    "handles a short pending tail on %s",
    (change) => {
      const queue = nativeTaskQueue();
      const initial = input.slice(0, 9000);
      const { container, update } = renderPayload(initial);
      queue.paint();
      const shown = container.textContent!;
      const pending = queue.tasks.shift()!;
      const next =
        change === "extend"
          ? initial + "OK"
          : shown.padEnd(initial.length + 2, "X");
      update(next);
      expect(pending.signal.aborted).toBe(change === "replace");
      if (change === "extend") {
        expect(container.textContent).toBe(shown);
        act(pending.run);
      }
      expect(container.textContent).toBe(next);
      expect(queue.tasks).toHaveLength(0);
    },
  );

  it("keeps the scheduled continuation when the replacement still needs staging", () => {
    const queue = nativeTaskQueue();
    const { container, update } = renderPayload(input);
    queue.paint();
    const pending = queue.tasks[0]!;
    const next = input.slice(0, -5) + "B\u0001C\r\n";
    update(next);
    expect(pending.signal.aborted).toBe(false);
    expect(queue.hasFrame()).toBe(false);
    while (queue.hasWork()) act(queue.nextTask().run);
    expect(container.textContent).toBe(next);
  });

  it("cancels a superseded continuation and keeps the selected prefix", () => {
    const queue = nativeTaskQueue();
    const { container, update, followAfterAppend } = renderPayload(input);
    queue.paint();
    const prefix = container.textContent!;
    const first = container.firstElementChild!.firstChild!;
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(first, 3, first, 0);
    try {
      update(prefix + "OK");
      expect(container.textContent).toBe(prefix + "OK");
      expect(queue.tasks[0]?.signal.aborted).toBe(true);
      expect(selection.anchorNode).toBe(first);
      expect(selection.anchorOffset).toBe(3);
      expect(selection.focusOffset).toBe(0);
      expect(selection.toString()).toBe(prefix.slice(0, 3));
      expect(followAfterAppend).toHaveBeenCalledTimes(1);
    } finally {
      selection.removeAllRanges();
    }
  });

  it("cancels the old target when receive data is cleared", () => {
    const queue = nativeTaskQueue();
    const followAfterAppend = vi.fn();
    const { container, rerender } = render(
      <ReceiveText
        text={input}
        unwrapped={false}
        stageEligible
        followAfterAppend={followAfterAppend}
      />,
    );
    queue.paint();
    expect(queue.tasks).toHaveLength(1);

    rerender(
      <ReceiveText
        text=""
        unwrapped={false}
        stageEligible
        followAfterAppend={followAfterAppend}
      />,
    );
    expect(queue.tasks[0]?.signal.aborted).toBe(true);
    expect(container.textContent).toBe("");
  });

  it("retains the rendered prefix and catches up to a newer receive target", () => {
    const queue = nativeTaskQueue();
    const followAfterAppend = vi.fn();
    const { container, rerender } = render(
      <ReceiveText
        text={input}
        unwrapped={false}
        stageEligible
        followAfterAppend={followAfterAppend}
      />,
    );
    queue.paint();
    const prefix = container.firstElementChild?.firstChild;
    expect(prefix).toBeInstanceOf(Text);

    const nextFollow = vi.fn();
    const extended = input + "next receive\n";
    rerender(
      <ReceiveText
        text={extended}
        unwrapped={false}
        stageEligible
        followAfterAppend={nextFollow}
      />,
    );
    while (queue.hasWork()) {
      const task = queue.nextTask();
      expect(task.signal.aborted).toBe(false);
      act(task.run);
    }

    expect(followAfterAppend).toHaveBeenCalledTimes(1);
    expect(nextFollow).toHaveBeenCalled();
    expect(container.firstElementChild?.firstChild).toBe(prefix);
    expect(container.textContent).toBe(extended);
  });

  it("keeps the raw text synchronously available without prioritized scheduling", () => {
    vi.stubGlobal("scheduler", undefined);
    const { container } = render(
      <ReceiveText
        text={input}
        unwrapped={false}
        stageEligible
        followAfterAppend={vi.fn()}
      />,
    );
    expect(container.textContent).toBe(input);
  });
});
