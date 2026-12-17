// 只输出测试名和仓库内 Rust 源码位置。断言正文可能包含配对数据。
import { readFileSync } from "node:fs";

const failures = new Set();
for (const line of readFileSync(0, "utf8").split(/\r?\n/)) {
  const failed = /^test ([\w:]+) \.\.\. FAILED$/.exec(line);
  if (failed) failures.add(failed[1]);
  const panic =
    /^thread '([\w:]+)'(?: \(\d+\))? panicked at (crates[\\/][\w\\/.-]+\.rs:\d+:\d+):$/.exec(
      line,
    );
  if (panic) console.log(panic[1], panic[2].replaceAll("\\", "/"));
}
for (const name of failures) console.log("FAILED", name);
if (!failures.size)
  console.log("No failed test name reported by the Rust harness.");
