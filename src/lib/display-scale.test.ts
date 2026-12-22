import { afterEach, expect, it, vi } from "vitest";
import { watchDisplayScale } from "./display-scale";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("同一窗口共享像素比检查，隐藏时暂停，恢复后只交付新比例", () => {
  vi.useFakeTimers();
  const scale = vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(1);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const first = vi.fn();
  const second = vi.fn();
  const stopFirst = watchDisplayScale(first);
  const stopSecond = watchDisplayScale(second);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(2000);
  expect(first).not.toHaveBeenCalled();
  scale.mockReturnValue(1.25);
  vi.advanceTimersByTime(1000);
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();

  stopFirst();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(vi.getTimerCount()).toBe(0);
  scale.mockReturnValue(2);
  window.dispatchEvent(new Event("resize"));
  expect(second).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(1000);
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledTimes(2);

  scale.mockReturnValue(1);
  window.dispatchEvent(new Event("resize"));
  expect(second).toHaveBeenCalledTimes(3);
  stopSecond();
  document.dispatchEvent(new Event("visibilitychange"));
  expect(vi.getTimerCount()).toBe(0);
});
