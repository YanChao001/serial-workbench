import { memo, useLayoutEffect, useRef } from "react";

const RECEIVE_TEXT_NODE_MIN = 256;

function canExtendTail(element: HTMLSpanElement, last: Text) {
  if (last.length >= RECEIVE_TEXT_NODE_MIN && last.data.endsWith("\n"))
    return false;
  const selection = element.ownerDocument.getSelection();
  if (!selection?.rangeCount) return true;
  // 改写节点会重置其中的选区端点，在选区边界另起节点。
  const range = selection.getRangeAt(0);
  return (
    range.startContainer !== last &&
    range.endContainer !== last &&
    (range.collapsed ||
      range.endContainer !== element ||
      range.endOffset !== element.childNodes.length)
  );
}

// 制表符密集的长续段会让浏览器重新整形旧行。只检查固定长度的开头，短包仍合并。
function hasDenseTabs(suffix: string) {
  if (suffix.length < RECEIVE_TEXT_NODE_MIN) return false;
  let tabs = 0;
  for (let i = 0; i < RECEIVE_TEXT_NODE_MIN; i++) {
    if (suffix[i] === "\t" && ++tabs >= 16) return true;
  }
  return false;
}

function appendReceiveText(element: HTMLSpanElement, suffix: string) {
  const last = element.lastChild;
  const end = suffix.lastIndexOf("\n") + 1;
  if (last instanceof Text && canExtendTail(element, last)) {
    if (!end) {
      if (hasDenseTabs(suffix)) element.append(suffix);
      else last.appendData(suffix);
      return;
    }
    // 跨批的行结束时重排尾节点，避免沿用未完行的旧折行位置。
    last.data += suffix.slice(0, end);
    if (end < suffix.length) element.append(suffix.slice(end));
  } else if (end >= RECEIVE_TEXT_NODE_MIN && end < suffix.length) {
    element.append(suffix.slice(0, end), suffix.slice(end));
  } else {
    element.append(suffix);
  }
}

const RECEIVE_TEXT_FIRST_SLICE = 2048;
const RECEIVE_TEXT_TAIL_SLICE = 12288;
const RECEIVE_TEXT_STREAM_SLICE = 4096;
const RECEIVE_TEXT_MERGE_TAIL = 256;
const MAX_BACKGROUND_APPEND =
  RECEIVE_TEXT_TAIL_SLICE + RECEIVE_TEXT_FIRST_SLICE + RECEIVE_TEXT_MERGE_TAIL;

// 短续段只在前半段已有完整行时让出输入机会，避免为长单行重复整形。
function shortContinuationEnd(text: string, offset: number) {
  const newline = text.slice(offset, offset + 1024).indexOf("\n");
  return newline < 0 ? undefined : offset + newline + 1;
}

export function shouldStageReceiveText(text: string, offset: number) {
  const pending = text.length - offset;
  if (pending < 8192) {
    // 仅提前分段已有正文中密集的 C0 控制字符。短首包、普通文本和零散乱码仍同步显示。
    if (offset === 0 || pending < RECEIVE_TEXT_FIRST_SLICE) return false;
    for (let start = offset; start < offset + 2048; start += 1024) {
      let controls = 0;
      for (let i = start; i < start + 1024; i++) {
        const code = text.charCodeAt(i);
        if (code >= 0x0e && code <= 0x1f) {
          controls++;
          if (controls >= 128)
            return (
              pending >= 3072 ||
              shortContinuationEnd(text, offset) !== undefined
            );
        }
      }
    }
    return false;
  }
  let costly = 0;
  for (let i = offset; i < offset + 1024; i++) {
    const code = text.charCodeAt(i);
    if (
      (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
      code === 127 ||
      code === 65533
    ) {
      costly++;
      if (costly >= 32) return true;
    }
  }
  return false;
}

function receiveSliceEnd(text: string, offset: number, slice: number) {
  if (
    offset &&
    slice === RECEIVE_TEXT_FIRST_SLICE &&
    text.length - offset < 3072
  ) {
    const end = shortContinuationEnd(text, offset);
    if (end !== undefined) return end;
  }
  const boundary = offset + slice;
  if (boundary >= text.length) return text.length;
  // 只在接下来的 2,048 个码元内找行尾，避免稀疏换行让单次追加吞下全部积压。
  const newline = text
    .slice(boundary - 1, boundary + RECEIVE_TEXT_FIRST_SLICE)
    .indexOf("\n");
  let end = newline < 0 ? boundary : boundary + newline;
  // CRLF 已由上面的换行查找覆盖。行内切分不能拆开代理对。
  if (text.codePointAt(end - 1)! > 0xffff) end++;
  return slice !== RECEIVE_TEXT_FIRST_SLICE &&
    text.length - end <= RECEIVE_TEXT_MERGE_TAIL
    ? text.length
    : end;
}

type AppendPriority = "background" | "user-visible";

type BrowserTaskQueue = {
  postTask(
    callback: () => void,
    options: { priority: AppendPriority; signal: AbortSignal },
  ): Promise<unknown>;
};

function scheduleReceiveAppend(
  append: () => void,
  scheduler: BrowserTaskQueue,
  priority: AppendPriority,
  waitForFrame: boolean,
) {
  const controller = new AbortController();
  let frame: number | undefined;
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    controller.abort();
  };
  // 等帧或后台任务停滞时，计时器只接手本段。
  const timer = window.setTimeout(() => {
    if (controller.signal.aborted) return;
    cancel();
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
      performance.mark("swb-rx-timer");
    append();
  }, 1000);
  const run = () => {
    window.clearTimeout(timer);
    if (!controller.signal.aborted) append();
  };
  const enqueue = () => {
    frame = undefined;
    if (controller.signal.aborted) return;
    void scheduler
      .postTask(run, { priority, signal: controller.signal })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) throw error;
      });
  };
  if (waitForFrame) frame = requestAnimationFrame(enqueue);
  else enqueue();
  return () => {
    window.clearTimeout(timer);
    cancel();
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
      performance.mark("swb-rx-cancel");
  };
}

type ReceiveTextProgress = {
  target: string;
  followAfterAppend: () => void;
  offset: number;
  cancelAppend: (() => void) | undefined;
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
    followAfterAppend,
    offset: 0,
    cancelAppend: undefined,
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
    const previous = state.target;
    if (!text.startsWith(previous.slice(0, state.offset))) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      state.offset = 0;
      element.replaceChildren();
    }
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1" && state.target !== text)
      performance.mark("swb-rx-commit");
    state.target = text;
    state.followAfterAppend = followAfterAppend;
    if (text.length === state.offset) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      return;
    }

    const appendThrough = (end: number) => {
      appendReceiveText(element, state.target.slice(state.offset, end));
      if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
        performance.mark(
          `swb-rx-write-${state.offset}-${end}-${state.target.length}`,
        );
      state.offset = end;
      if (
        import.meta.env.VITE_SWB_TRACE_APPEND === "1" &&
        end === state.target.length
      )
        performance.mark("swb-rx-done");
    };
    // 仍需分段时沿用排队任务。否则只让原目标的延伸继续等待，替换内容立即显示。
    const stage =
      stageEligible &&
      typeof scheduler?.postTask === "function" &&
      (shouldStageReceiveText(text, state.offset) ||
        (state.cancelAppend !== undefined &&
          text.length >= previous.length &&
          text.startsWith(previous.slice(state.offset), state.offset)));
    if (!stage) {
      state.cancelAppend?.();
      state.cancelAppend = undefined;
      if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
        performance.mark(
          !stageEligible
            ? "swb-rx-direct"
            : state.offset
              ? "swb-rx-sync"
              : "swb-rx-initial",
        );
      appendThrough(text.length);
      return;
    }
    if (state.cancelAppend !== undefined) return;
    let slice = RECEIVE_TEXT_FIRST_SLICE;
    // 首次显示保留输入优先。已有正文改用较短的可见任务，避免持续到达的数据挤占追加机会。
    const priority = state.offset === 0 ? "background" : "user-visible";

    const appendTask = () => {
      const end = receiveSliceEnd(state.target, state.offset, slice);
      if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
        performance.mark(
          slice === RECEIVE_TEXT_FIRST_SLICE
            ? "swb-rx-frame"
            : "swb-rx-" + priority,
        );
      appendThrough(end);
      state.followAfterAppend();
      // 首屏后仍需多次后台写入时，缩短首个续段，避免大批排版挡住输入。
      const first = slice === RECEIVE_TEXT_FIRST_SLICE;
      const waitForFrame = priority === "background" && !first;
      slice =
        priority === "user-visible" ||
        (first && state.target.length - end > MAX_BACKGROUND_APPEND)
          ? RECEIVE_TEXT_STREAM_SLICE
          : RECEIVE_TEXT_TAIL_SLICE;
      if (
        import.meta.env.VITE_SWB_TRACE_APPEND === "1" &&
        end < state.target.length
      )
        performance.mark("swb-rx-schedule");
      state.cancelAppend =
        end < state.target.length
          ? scheduleReceiveAppend(appendTask, scheduler, priority, waitForFrame)
          : undefined;
    };
    if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
      performance.mark("swb-rx-schedule");
    const frame = requestAnimationFrame(appendTask);
    state.cancelAppend = () => {
      cancelAnimationFrame(frame);
      if (import.meta.env.VITE_SWB_TRACE_APPEND === "1")
        performance.mark("swb-rx-cancel");
    };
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
