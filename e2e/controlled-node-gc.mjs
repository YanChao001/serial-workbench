// 由 Host 的受控接收专项启动。只消费测试数据，不打开串口或访问 Host 配置。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, performance, PerformanceObserver } from "node:perf_hooks";
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[
  Symbol.asyncIterator
]();
async function syncClock() {
  console.log("clock-ready");
  for (let i = 0; i < 5; i++) {
    assert.equal((await lines.next()).value, "clock");
    console.log(performance.now());
  }
  assert.equal((await lines.next()).value, "clock-done");
}

await syncClock();
const windows = [];
function collect(entries) {
  for (const entry of entries) {
    if (entry.detail.flags & constants.NODE_PERFORMANCE_GC_FLAGS_FORCED) {
      windows.push([entry.startTime, entry.startTime + entry.duration]);
    }
  }
}
const observer = new PerformanceObserver((list) => collect(list.getEntries()));
observer.observe({ entryTypes: ["gc"] });
const hash = createHash("sha256");
let bytes = 0;
let chunks = 0;
for (;;) {
  const { value, done } = await lines.next();
  assert(!done);
  if (value === "end") break;
  const block = Buffer.from(value, "base64");
  hash.update(block);
  bytes += block.length;
  chunks++;
  if (chunks % 50 === 25) {
    // 保留本轮对象直到回收结束，实际区间由运行时报告。
    const live = Array.from({ length: 900_000 }, (_, index) => ({
      index,
      chunks,
    }));
    globalThis.gc();
    assert.equal(live.at(-1).chunks, chunks);
  }
}
// 等待运行时发布末批回收记录及其观察回调。
await new Promise(setImmediate);
await new Promise(setImmediate);
collect(observer.takeRecords());
observer.disconnect();
await syncClock();
console.log(
  JSON.stringify({ windows, bytes, chunks, sha256: hash.digest("hex") }),
);
