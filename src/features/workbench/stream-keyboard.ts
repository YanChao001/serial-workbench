import type { FocusEvent, KeyboardEvent } from "react";

// 只包含当前行的普通正文，长帧分页和独立按钮保留各自的键盘操作。
const REVIEW_PAYLOAD =
  ".workbench-stream-content:not([hidden]) > .workbench-payload[tabindex]";

// 正文仍是浏览器可聚焦的滚动区。Tab 以日志为一站，行内按钮和长帧分页仍按原顺序访问。
function reviewStops(log: HTMLElement) {
  return Array.from(
    log.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), summary, a[href], [tabindex="0"]',
    ),
  ).filter((node) => !node.closest("[hidden]"));
}

export function movePastPayloads(
  log: HTMLElement,
  from: HTMLElement,
  reverse: boolean,
) {
  if (!log.querySelector(REVIEW_PAYLOAD)) return;
  const controls = reviewStops(log);
  if (reverse) controls.reverse();
  const direction = reverse
    ? Node.DOCUMENT_POSITION_PRECEDING
    : Node.DOCUMENT_POSITION_FOLLOWING;
  let last: HTMLElement | undefined;
  for (const control of controls) {
    if (!(from.compareDocumentPosition(control) & direction)) continue;
    if (!control.matches(REVIEW_PAYLOAD)) break;
    last = control;
  }
  // 从连续正文的末端继续原生 Tab，浏览器负责选择下一处可用控件。
  last?.focus({ preventScroll: true });
}

export function enterLogBackward(
  event: FocusEvent<HTMLDivElement>,
  previousTop: number,
) {
  const log = event.currentTarget;
  const from = event.relatedTarget;
  const body = event.target;
  if (
    !(from instanceof HTMLElement) ||
    log.contains(from) ||
    !body.matches(REVIEW_PAYLOAD + ":focus-visible") ||
    from.closest('[role="menu"]') ||
    !(log.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING)
  )
    return;
  // 浏览器在派发 focus 前可能已将末行滚入视口。返回日志时保留上次阅读位置。
  const previous = reviewStops(log)
    .reverse()
    .find(
      (node) =>
        !node.matches(REVIEW_PAYLOAD) &&
        !!(
          body.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING
        ),
    );
  if (previous) previous.focus();
  else {
    log.focus({ preventScroll: true });
    log.scrollTop = previousTop;
  }
}

export function reviewBody(
  event: KeyboardEvent<HTMLDivElement>,
  target: HTMLElement,
) {
  const log = event.currentTarget;
  const isRow = target.dataset.streamRowIndex !== undefined;
  if (!isRow && !target.matches(REVIEW_PAYLOAD)) return;
  const record = target.closest<HTMLElement>("[data-stream-row-index]");
  if (!record) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (event.key === "Escape") {
    (isRow ? log : record).focus({ preventScroll: true });
  } else {
    const bodies = Array.from(
      record.querySelectorAll<HTMLElement>(REVIEW_PAYLOAD),
    );
    if (!bodies.length) return;
    const next = bodies[bodies.indexOf(target) + 1] ?? record;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
