import { memo, useLayoutEffect, useRef } from "react";

const RECEIVE_TEXT_NODE_MIN = 256;

function appendReceiveText(element: HTMLSpanElement, suffix: string) {
  const last = element.lastChild;
  let start = 0;
  if (
    last instanceof Text &&
    (last.length < RECEIVE_TEXT_NODE_MIN || !last.data.endsWith("\n"))
  ) {
    const lineEnd = suffix.indexOf(
      "\n",
      Math.max(0, RECEIVE_TEXT_NODE_MIN - last.length - 1),
    );
    start = lineEnd < 0 ? suffix.length : lineEnd + 1;
    last.appendData(suffix.slice(0, start));
  }
  if (start === suffix.length) return;

  // Adjacent text nodes keep CSS line breaking and the browser selection intact.
  // Completed nodes stay untouched when the next batch extends the last line.
  const document = element.ownerDocument;
  const nodes = document.createDocumentFragment();
  while (start < suffix.length) {
    const lineEnd = suffix.indexOf("\n", start + RECEIVE_TEXT_NODE_MIN - 1);
    const end = lineEnd < 0 ? suffix.length : lineEnd + 1;
    nodes.append(document.createTextNode(suffix.slice(start, end)));
    start = end;
  }
  element.append(nodes);
}

const RECEIVE_TEXT_FIRST_SLICE = 2048;
const RECEIVE_TEXT_TAIL_SLICE = 12288;

function shouldStageReceiveText(text: string, offset: number) {
  if (text.length - offset < 8192) return false;
  const firstBreak = text.indexOf("\n", offset + RECEIVE_TEXT_FIRST_SLICE - 1);
  if (firstBreak < 0 || firstBreak - offset >= 2 * RECEIVE_TEXT_FIRST_SLICE)
    return false;
  let costly = 0;
  for (let i = offset; i < offset + 1024; i++) {
    const code = text.charCodeAt(i);
    if (
      (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
      code === 127 ||
      code === 65533
    )
      costly++;
  }
  return costly >= 32;
}

type BrowserTaskQueue = {
  postTask(
    callback: () => void,
    options: { priority: "background"; signal: AbortSignal },
  ): Promise<unknown>;
};

function scheduleReceiveAppend(
  append: () => void,
  scheduler?: BrowserTaskQueue,
) {
  if (!scheduler) {
    const frame = requestAnimationFrame(append);
    return () => cancelAnimationFrame(frame);
  }
  const controller = new AbortController();
  void scheduler
    .postTask(append, { priority: "background", signal: controller.signal })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) throw error;
    });
  return () => controller.abort();
}

type ReceiveTextProgress = {
  target: string;
  offset: number;
  cancelAppend: (() => void) | undefined;
  slice: number;
};

export const ReceiveText = memo(function ReceiveText({
  text,
  unwrapped,
  stageEligible,
  followAfterAppend,
}: {
  text: string;
  unwrapped: boolean;
  stageEligible: boolean;
  followAfterAppend: () => void;
}) {
  const container = useRef<HTMLSpanElement>(null);
  const progress = useRef<ReceiveTextProgress>({
    target: "",
    offset: 0,
    cancelAppend: undefined,
    slice: RECEIVE_TEXT_FIRST_SLICE,
  });
  useLayoutEffect(() => {
    const state = progress.current;
    return () => {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
    };
  }, []);
  useLayoutEffect(() => {
    const scheduler = (window as Window & { scheduler?: BrowserTaskQueue })
      .scheduler;
    const element = container.current;
    if (!element) return;
    const state = progress.current;
    if (!text.startsWith(state.target.slice(0, state.offset))) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      state.offset = 0;
      element.replaceChildren();
    }
    state.target = text;
    if (text.length === state.offset) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      return;
    }

    const appendThrough = (end: number) => {
      appendReceiveText(element, state.target.slice(state.offset, end));
      state.offset = end;
    };
    if (
      !stageEligible ||
      typeof scheduler?.postTask !== "function" ||
      (state.cancelAppend === undefined &&
        !shouldStageReceiveText(text, state.offset))
    ) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      appendThrough(text.length);
      return;
    }
    if (state.cancelAppend !== undefined) return;
    state.slice = RECEIVE_TEXT_FIRST_SLICE;

    function appendTask() {
      const nextBreak = state.target.indexOf(
        "\n",
        state.offset + state.slice - 1,
      );
      const end = nextBreak < 0 ? state.target.length : nextBreak + 1;
      appendThrough(end);
      followAfterAppend();
      state.slice = RECEIVE_TEXT_TAIL_SLICE;
      // Paint the first part before the remaining work joins the input queue.
      state.cancelAppend =
        end < state.target.length
          ? scheduleReceiveAppend(appendTask, scheduler)
          : undefined;
    }
    state.cancelAppend = scheduleReceiveAppend(appendTask);
  }, [followAfterAppend, stageEligible, text]);
  return (
    <span
      ref={container}
      className="workbench-payload"
      data-unwrapped={unwrapped || undefined}
      tabIndex={unwrapped ? 0 : undefined}
    />
  );
});
