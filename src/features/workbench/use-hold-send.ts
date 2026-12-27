import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  FocusEvent,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
} from "react";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import {
  CommandsContext,
  dispatchCommandShortcut,
} from "@/providers/commands-context";
import type { TextSendPreview } from "@/lib/text-encoding";

type Gesture = { pointer: number } | { key: string };
const START_HOLD_MS = 350;
const REPEAT_WAIT_MS = 180;

function waitForHold(ms: number, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve(!signal.aborted);
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

/** 短按沿用按钮激活，长按确认每笔写入后再安排下一笔。 */
export function useHoldSend(
  scope: string | undefined,
  preview: TextSendPreview | undefined,
  canStart: boolean,
  sendOnce: () => void,
  write: ((signal: AbortSignal) => Promise<boolean>) | undefined,
  onInterrupted: (button: HTMLButtonElement) => void,
) {
  const interrupt = useRef(onInterrupted);
  interrupt.current = onInterrupted;
  const commands = useContext(CommandsContext);
  const gesture = useRef<{
    input: Gesture;
    button: HTMLButtonElement;
    controller: AbortController;
    repeating: boolean;
  } | null>(null);
  const suppressPointerClick = useRef(false);
  const [holding, setHolding] = useState(false);
  const stop = useCallback(() => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = null;
    current.controller.abort();
    setHolding(false);
  }, []);

  useLayoutEffect(() => stop, [stop]);
  useLayoutEffect(() => {
    const current = gesture.current;
    if (!current) return;
    stop();
    if (!current.repeating) interrupt.current(current.button);
  }, [scope, preview, stop]);
  useEffect(() => {
    if (!scope) return;
    const hide = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [scope, stop]);

  function start(input: Gesture, button: HTMLButtonElement) {
    if (!scope || !canStart || gesture.current || document.hidden) return false;
    const controller = new AbortController();
    const { signal } = controller;
    const current = { input, button, controller, repeating: false };
    gesture.current = current;
    // 软件 RTS 也跟踪按压和取消，但只能在松手时单发，不启动连发计时器。
    if (!write) return true;
    void (async () => {
      try {
        let elapsed = await waitForHold(START_HOLD_MS, signal);
        if (!elapsed || signal.aborted) return;
        current.repeating = true;
        setHolding(true);
        while (elapsed && !signal.aborted && (await write(signal)))
          elapsed = await waitForHold(REPEAT_WAIT_MS, signal);
      } catch {
        // 写入异常结束手势，停止安排后续发送。
      } finally {
        if (gesture.current?.controller === controller) stop();
      }
    })();
    return true;
  }

  function cancelPointer(event: PointerEvent<HTMLButtonElement>) {
    const input = gesture.current?.input;
    if (input && "pointer" in input && input.pointer === event.pointerId)
      stop();
  }

  return {
    holding,
    isHolding: () => gesture.current !== null,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressPointerClick.current = Boolean(scope);
        if (start({ pointer: event.pointerId }, event.currentTarget))
          event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const current = gesture.current;
        if (
          !current ||
          !("pointer" in current.input) ||
          current.input.pointer !== event.pointerId
        )
          return;
        const { left, top, right, bottom } =
          event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= left &&
          event.clientX < right &&
          event.clientY >= top &&
          event.clientY < bottom;
        // 即使捕获让松手后的 click 返回按钮，移出或连发后也不再发送。
        suppressPointerClick.current = current.repeating || !inside;
        stop();
      },
      onPointerCancel: cancelPointer,
      onLostPointerCapture: cancelPointer,
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
        const input = gesture.current?.input;
        if (input && "pointer" in input) event.preventDefault();
      },
      onBlur: (event: FocusEvent<HTMLButtonElement>) => {
        if (!event.currentTarget.disabled) stop();
      },
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        if (event.detail > 0 && suppressPointerClick.current) {
          suppressPointerClick.current = false;
          return;
        }
        if (!gesture.current) sendOnce();
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "Escape" && gesture.current) {
          event.preventDefault();
          stop();
          return;
        }
        if (event.key !== " " && event.key !== "Enter") return;
        if (!isInitialShortcutPress(event.nativeEvent)) {
          event.preventDefault();
          return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
          if (event.key === "Enter" && !gesture.current)
            dispatchCommandShortcut(event.nativeEvent, commands);
          // 未绑定的组合也要阻止原生点击，避免误发。
          event.preventDefault();
          return;
        }
        if (!scope || (!write && event.key === "Enter")) return;
        event.preventDefault();
        start({ key: event.key }, event.currentTarget);
      },
      onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => {
        const current = gesture.current;
        if (
          current &&
          "key" in current.input &&
          current.input.key === event.key
        ) {
          event.preventDefault();
          stop();
          if (!current.repeating) event.currentTarget.click();
        }
      },
    },
  };
}
