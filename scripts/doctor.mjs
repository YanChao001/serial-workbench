import { fileURLToPath } from "node:url";
import { diagnose } from "./doctor-lib.mjs";

try {
  const args = process.argv.slice(2);
  const usage = "用法: node scripts/doctor.mjs [--disk] [--json]";
  if (args.some((arg) => !["--disk", "--json", "--help", "-h"].includes(arg)))
    throw new Error(usage);
  if (args.includes("--help") || args.includes("-h"))
    console.log(
      usage +
        "\n只读诊断，必要条件未满足时退出码为 1。--disk 仅按根目录环境与仓库默认路径检查 Rust 目标盘，不运行 Cargo。",
    );
  else {
    const report = diagnose(fileURLToPath(new URL("..", import.meta.url)), {
      diskOnly: args.includes("--disk"),
    });
    if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else
      for (const item of report.checks)
        console.log(
          `[${item.status.toUpperCase()}] ${item.name}: ${item.detail}${item.remedy ? `\n  → ${item.remedy}` : ""}`,
        );
    if (!report.ok) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
