import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";

// ESP-IDF 原始 Backtrace 行中的每一项依次为程序计数器、栈指针。
export const register: NodeRegister = (context) => {
  context.actions.register(
    "swb.market.esp-backtrace.convert",
    ({ params }, task) => {
      task.signal.throwIfAborted();
      const { elfSha256, trace } = params;
      const invalid = { status: "invalid" };
      if (
        typeof elfSha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(elfSha256) ||
        typeof trace !== "string" ||
        trace.length > 8192 ||
        !trace.startsWith("Backtrace:")
      )
        return invalid;
      const pairs = trace
        .slice("Backtrace:".length)
        .trim()
        .split(/[ \t]+/);
      if (pairs.length > 256 || /[\r\n]/.test(trace)) return invalid;
      const frames: { pc: string; sp: string }[] = [];
      for (const pair of pairs) {
        const match = /^(0x[0-9a-f]{8}):(0x[0-9a-f]{8})$/i.exec(pair);
        if (!match) return invalid;
        frames.push({
          pc: match[1]!.toLowerCase(),
          sp: match[2]!.toLowerCase(),
        });
      }
      return { status: "ok", elfSha256, frames };
    },
  );
  return () => {};
};
