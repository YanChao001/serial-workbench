import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { registerScopedCommands } from "@/commands/register-scoped";
import { byteSearchCommand } from "@/commands/view-navigation";
import { CommandsContext } from "@/providers/commands-context";

export function useByteSearchCommand(
  input: RefObject<HTMLInputElement | null>,
  open: (() => void) | undefined,
) {
  const context = useContext(CommandsContext);
  const register = context?.register;
  const available = !!open;
  const [request, setRequest] = useState<{
    returnFocus?: RefObject<HTMLElement | null>;
  }>();
  const action = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    action.current = () => {
      if (!open) return;
      open();
      setRequest({
        returnFocus: context?.paletteOpen
          ? context.paletteReturnFocus
          : undefined,
      });
    };
  });
  useLayoutEffect(() => {
    if (register && available)
      return registerScopedCommands(register, [
        byteSearchCommand(() => action.current()),
      ]);
  }, [register, available]);
  // 展开面板并退出 ANSI 后才有输入框。快捷操作关闭时也应回到这个框。
  useLayoutEffect(() => {
    const field = input.current;
    if (!request || !field) return;
    if (request.returnFocus) request.returnFocus.current = field;
    else field.focus();
    field.select();
  }, [input, request]);
  return available
    ? context?.commands.find((command) => command.id === "search-bytes")
        ?.shortcuts?.[0]
    : undefined;
}
