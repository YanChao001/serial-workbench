import type { DraftSelection } from "./send-draft-editor-model";

export type DraftPosition = {
  selection: DraftSelection;
  top: number;
  left: number;
};

export function readSelection(target: HTMLTextAreaElement): DraftSelection {
  return {
    start: target.selectionStart,
    end: target.selectionEnd,
    direction: target.selectionDirection,
  };
}

export function restoreSelection(
  input: HTMLTextAreaElement,
  selection: DraftSelection,
) {
  input.setSelectionRange(selection.start, selection.end, selection.direction);
}

export function readDraftPosition(input: HTMLTextAreaElement): DraftPosition {
  return {
    selection: readSelection(input),
    top: input.scrollTop,
    left: input.scrollLeft,
  };
}

export function restoreDraftPosition(
  input: HTMLTextAreaElement,
  position: DraftPosition,
) {
  restoreSelection(input, position.selection);
  input.scrollTop = position.top;
  input.scrollLeft = position.left;
}
