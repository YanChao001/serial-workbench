import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

assert.ok(
  process.env.SWB_NODE_RUNTIME_TEST_ROOT,
  "Prepare the verified Node runtime first",
);
// 只选择使用 Virtual Echo 的原生任务，串行验证，避免多个资源压力场景相互干扰。
const cases = [
  "native_node_task_worker_cancel_preserves_sibling_and_other_package",
  "native_node_task_worker_fault_preserves_sibling_other_package_and_capture",
  "native_node_task_worker_observation_coalesces_progress_and_retains_memory_after_cancel",
  "native_node_task_worker_v8_limit_releases_capacity_after_actual_exit",
  "native_node_task_raw_lane_bounds_reads_preserves_control_and_capture",
  "native_node_restart_preserves_rust_raw_and_capture_continuity",
  "native_node_parser_heartbeat_recovers_without_replaying_or_losing_capture",
];
const child = spawn(
  "cargo",
  [
    "test",
    "--locked",
    "-p",
    "serial-workbench-host",
    "--lib",
    "--",
    "--ignored",
    "--test-threads=1",
    "--nocapture",
    "--format=pretty",
    ...cases,
  ],
  { stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
);
let output = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  output += chunk;
});
const [code] = await once(child, "close");
assert.equal(code, 0);
for (const name of cases)
  assert.ok(output.includes("::" + name + " ... ok"), name);
assert.ok(
  output.includes(
    `test result: ok. ${cases.length} passed; 0 failed; 0 ignored`,
  ),
);
console.log(`Worker isolation verified: ${cases.length} native cases`);
