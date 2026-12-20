import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useStreamRowWindow } from "./use-stream-row-window";

it("keeps a short history search jump made before the scroll event", () => {
  const log = document.createElement("div");
  Object.defineProperty(log, "clientHeight", { value: 60 });
  const body = document.createElement("div");
  log.append(body);
  const tail = document.createElement("div");
  tail.dataset.streamRowIndex = "47";
  tail.dataset.streamRowKey = "last";
  tail.getBoundingClientRect = () =>
    new DOMRect(0, 1880 - log.scrollTop, 300, 40);
  body.append(tail);
  log.scrollTop = 1860;
  const viewport = { current: log };
  const content = { current: body };
  const { result, unmount } = renderHook(() =>
    useStreamRowWindow({
      count: 48,
      layoutKey: "text",
      following: false,
      viewport,
      body: content,
      findRow: () => 47,
    }),
  );
  act(() => {
    // 同一帧先记录暂停前的末行，再由搜索定位第 11 条。浏览器尚未派发 scroll。
    result.current.sync(log);
    log.scrollTop = 400;
  });
  expect(log.scrollTop).toBe(400);
  unmount();
});
