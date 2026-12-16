type CloseSample = {
  elapsedMs: number;
  source: "start" | "frame" | "mutation";
  closeDisabled: boolean;
};

declare global {
  interface Window {
    __workbenchLargeTx?: { samples: CloseSample[]; stop: () => void };
  }
}

// 在 WebView 内执行。快速回环可能在首帧前完成，帧间禁用后又恢复也必须记录。
export function observeLargeTx() {
  const selector = "button[aria-label='Close session']";
  const close = document.querySelector<HTMLButtonElement>(selector);
  if (!close) throw new Error("Missing close action before sending");
  const samples: CloseSample[] = [];
  const started = performance.now();
  let frame = 0;
  function record(source: CloseSample["source"], disabled = false) {
    const button = document.querySelector<HTMLButtonElement>(selector);
    samples.push({
      elapsedMs: performance.now() - started,
      source,
      closeDisabled:
        disabled ||
        !button ||
        button.matches(":disabled, [aria-disabled=true]"),
    });
  }
  const observer = new MutationObserver((changes) => {
    record(
      "mutation",
      changes.some(({ attributeName, oldValue }) =>
        attributeName === "disabled" ? oldValue !== null : oldValue === "true",
      ),
    );
  });
  observer.observe(close, {
    attributeFilter: ["disabled", "aria-disabled"],
    attributeOldValue: true,
  });
  function tick() {
    record("frame");
    if (performance.now() - started < 15000)
      frame = requestAnimationFrame(tick);
  }
  record("start");
  frame = requestAnimationFrame(tick);
  window.__workbenchLargeTx = {
    samples,
    stop() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      delete window.__workbenchLargeTx;
    },
  };
}
