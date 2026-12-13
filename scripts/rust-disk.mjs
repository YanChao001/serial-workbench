import { statfsSync } from "node:fs";
import { dirname } from "node:path";

const gib = 1024 ** 3;
const stopBelow = 5 * gib;
const warnBelow = 20 * gib;

// 首次编译时 target 可能尚未创建。只探测最近的已存在父目录，不遍历缓存。
function availableBytes(target, statfs) {
  let directory = target;
  for (;;) {
    try {
      const { bsize, bavail } = statfs(directory);
      if (!(bsize > 0 && bavail >= 0)) throw new Error("卷未提供有效的余量");
      return bsize * bavail;
    } catch (error) {
      const parent = dirname(directory);
      if (error.code !== "ENOENT" || parent === directory) throw error;
      directory = parent;
    }
  }
}

export function rustDiskCheck(target, statfs = statfsSync) {
  const name = "Rust target";
  let bytes;
  try {
    bytes = availableBytes(target, statfs);
  } catch (error) {
    return {
      name,
      status: "warning",
      detail: `${target}，无法读取可用空间（${error.code ?? error.message}）`,
      remedy: "请核对目标目录所在卷的可用空间。",
    };
  }
  const detail = `${target}，可用 ${Math.floor((bytes * 10) / gib) / 10} GiB`;
  if (bytes >= warnBelow) return { name, status: "ok", detail };
  const stop = bytes < stopBelow;
  return {
    name,
    status: stop ? "error" : "warning",
    detail,
    remedy: stop
      ? "可用空间低于 5 GiB，暂停 Rust 构建。请先释放空间或将 CARGO_TARGET_DIR 指向空间充足的磁盘。"
      : "可用空间低于 20 GiB，建议先核对构建所需空间，避免并行编译。",
  };
}

export function guardRustDisk(resolveTarget, statfs) {
  let target;
  try {
    target = resolveTarget();
  } catch (error) {
    console.warn(
      `无法确认 Rust target 所在卷，继续构建（${error.code ?? error.message}）。`,
    );
    return;
  }
  const check = rustDiskCheck(target, statfs);
  if (check.status === "ok") return;
  const message = `${check.name} ${check.detail}。${check.remedy}`;
  if (check.status === "error") throw new Error(message);
  console.warn(message);
}
