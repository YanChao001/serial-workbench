// 由 Host 的受控接收专项启动。只消费测试数据，不打开串口或访问 Host 配置。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { constants, performance, PerformanceObserver } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

// 管道背压专项先等待 Host 放行，再创建读取器，避免 readline 提前预取。
const release = process.argv[2];
if (release) {
  console.log("held");
  const deadline = performance.now() + 60_000;
  while (!existsSync(release)) {
    assert(performance.now() < deadline, "Host did not release the pipe");
    await delay(10);
  }
}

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

if (!release) await syncClock();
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
  if (!release && chunks % 50 === 25) {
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
if (!release) await syncClock();
console.log(
  JSON.stringify({ windows, bytes, chunks, sha256: hash.digest("hex") }),
);
