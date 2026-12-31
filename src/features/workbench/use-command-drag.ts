import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { CommandGroup, CommandSummary } from "@serial-workbench/contracts";

const commandType = "application/x-swb-command";

// 拖放只认本次面板持有的摘要，不从外部拖入的数据推断命令身份。
export function useCommandDrag(
  canDrag: boolean,
  move: (
    source: CommandSummary,
    destination: CommandGroup,
    before?: string,
  ) => void,
) {
  const dragging = useRef<CommandSummary | undefined>(undefined);
  const [drop, setDrop] = useState<CommandGroup | CommandSummary>();
  const endDrag = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = undefined;
    setDrop(undefined);
  }, []);

  useLayoutEffect(() => {
    if (!canDrag) return;
    window.addEventListener("resize", endDrag);
    window.addEventListener("blur", endDrag);
    return () => {
      window.removeEventListener("resize", endDrag);
      window.removeEventListener("blur", endDrag);
      endDrag();
    };
  }, [canDrag, endDrag]);

  function startDrag(event: React.DragEvent, command: CommandSummary) {
    if (!canDrag) {
      event.preventDefault();
      return;
    }
    dragging.current = command;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(commandType, "move");
  }
  function dropTarget(destination?: CommandGroup, before?: CommandSummary) {
    const item = before ?? destination;
    if (!destination || !item || !canDrag) return;
    function accepted(event: React.DragEvent) {
      const source = dragging.current;
      if (
        !source ||
        source.id === before?.id ||
        !event.dataTransfer.types.includes(commandType)
      )
        return;
      event.preventDefault();
      return source;
    }
    return {
      "data-command-drop":
        drop === item ? (before ? "before" : "group") : undefined,
      onDragOver(event: React.DragEvent) {
        if (accepted(event) && drop !== item) setDrop(item);
      },
      onDragLeave(event: React.DragEvent) {
        if (
          drop === item &&
          !(
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
        )
          setDrop(undefined);
      },
      onDrop: (event: React.DragEvent) => {
        const source = accepted(event);
        endDrag();
        if (source) move(source, destination, before?.id);
      },
    };
  }

  return { canDrag, startDrag, endDrag, dropTarget };
}
