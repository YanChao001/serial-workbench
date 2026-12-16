import type {
  Target,
  TerminalSizeParams,
  TerminalSizeReceipt,
} from "@serial-workbench/contracts";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import type { HostContextValue } from "@/providers/host-context";
import { WINDOW_SIZE_SETTLE_MS } from "./ansi-keyboard";

export type PtyControl = (
  params: TerminalSizeParams,
  signal: AbortSignal,
) => Promise<TerminalSizeReceipt>;

export const terminalSizeAction = "session.terminalSize";

export function pairedPtyControl(
  host: Pick<HostContextValue, "invoke" | "waitForOperation">,
  target: Target,
  revision: string,
): PtyControl {
  return async (params, signal) => {
    const admitted = await host.invoke(
      {
        actionId: terminalSizeAction,
        target,
        expectedRevision: revision,
        executionMode: "interactive",
        params:
          params.kind === "probe"
            ? { kind: "probe" }
            : { kind: "resize", cols: params.cols, rows: params.rows },
      },
      signal,
    );
    signal.throwIfAborted();
    if (
      admitted.error ||
      admitted.actionId !== terminalSizeAction ||
      !matchesSessionOperation(admitted, target)
    )
      throw new Error("Unexpected PTY operation");
    const terminal = await host.waitForOperation(admitted, signal);
    signal.throwIfAborted();
    if (
      !matchesOperationUpdate(terminal, admitted) ||
      terminal.state !== "succeeded" ||
      terminal.error ||
      terminal.result?.kind !== "terminal_size"
    )
      throw new Error("Missing PTY size receipt");
    return terminal.result.value;
  };
}

// Keep at most one operation in flight. Only a settled size may follow a probe.
export function createPtyResize(
  control: PtyControl,
  confirmed: (size: TerminalSizeReceipt) => void,
  failed: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let latest: TerminalSizeReceipt | undefined;
  let actual: TerminalSizeReceipt | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;

  function cancel() {
    clearTimeout(timer);
    controller.abort();
  }
  async function flush() {
    if (busy || signal.aborted) return;
    busy = true;
    try {
      actual ??= await control({ kind: "probe" }, signal);
      while (!signal.aborted && latest && !timer) {
        const { cols, rows } = latest;
        if (actual.cols !== cols || actual.rows !== rows) {
          actual = await control({ kind: "resize", cols, rows }, signal);
          if (actual.cols !== cols || actual.rows !== rows)
            throw new Error("Mismatched PTY size");
          continue;
        }
        confirmed(actual);
        break;
      }
    } catch {
      if (!signal.aborted) {
        cancel();
        failed();
      }
    } finally {
      busy = false;
    }
  }
  return {
    cancel,
    report({ cols, rows }: TerminalSizeReceipt) {
      if (signal.aborted || (latest?.cols === cols && latest.rows === rows))
        return;
      latest = { cols, rows };
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void flush();
      }, WINDOW_SIZE_SETTLE_MS);
    },
  };
}
