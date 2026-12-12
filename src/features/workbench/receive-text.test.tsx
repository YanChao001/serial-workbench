import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReceiveText } from "./receive-text";

const input = "A\u0001B\r\n".repeat(4000);

function nativeTaskQueue() {
  let frame: FrameRequestCallback | undefined;
  const tasks: { run: () => void; signal: AbortSignal }[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frame = undefined;
  });
  vi.stubGlobal("scheduler", {
    async postTask(run: () => void, { signal }: { signal: AbortSignal }) {
      tasks.push({ run, signal });
    },
  });
  return {
    tasks,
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

  it("flushes the remaining data and cancels pending work when following stops", () => {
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
    const first = container.textContent!;
    expect(first.length).toBeGreaterThan(0);
    expect(first.length).toBeLessThan(input.length);
    expect(first.endsWith("\r\n")).toBe(true);
    expect(input.startsWith(first)).toBe(true);
    expect(followAfterAppend).toHaveBeenCalledTimes(1);
    expect(queue.tasks).toHaveLength(1);

    rerender(
      <ReceiveText
        text={input}
        unwrapped={false}
        stageEligible={false}
        followAfterAppend={followAfterAppend}
      />,
    );
    expect(queue.tasks[0]?.signal.aborted).toBe(true);
    expect(container.textContent).toBe(input);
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

    const extended = input + "next receive\n";
    rerender(
      <ReceiveText
        text={extended}
        unwrapped={false}
        stageEligible
        followAfterAppend={followAfterAppend}
      />,
    );
    while (queue.tasks.length) {
      const task = queue.tasks.shift()!;
      expect(task.signal.aborted).toBe(false);
      act(task.run);
    }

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
