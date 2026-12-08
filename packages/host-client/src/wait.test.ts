import { expect, it, vi } from "vitest";
import { delayWithSignal, hostAbortError, waitForHost } from "./wait";

it("observes a rejected Host request when its caller has already aborted", async () => {
  const controller = new AbortController();
  controller.abort();
  const request = Promise.reject(new Error("Late Host failure"));
  await expect(waitForHost(request, controller.signal)).rejects.toMatchObject({
    name: "AbortError",
    message: "Waiting was aborted",
  });
});

it("stops waiting immediately and consumes the eventual request rejection", async () => {
  let fail!: (error: Error) => void;
  const request = new Promise((_, reject) => {
    fail = reject;
  });
  const controller = new AbortController();
  const waiting = waitForHost(request, controller.signal);
  controller.abort();
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  fail(new Error("Late Host failure"));
});

it("clears both backoff timers with the appropriate cancellation reason", async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const reason = new Error("Explicit media cancellation");
    const media = delayWithSignal(100, controller.signal);
    const polling = delayWithSignal(50, controller.signal, hostAbortError);
    controller.abort(reason);

    await expect(media).rejects.toBe(reason);
    await expect(polling).rejects.toMatchObject({
      name: "AbortError",
      message: "Waiting was aborted",
    });
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
