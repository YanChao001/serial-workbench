import type { ComponentProps } from "react";
import { SingleLineDraftInput } from "@/components/single-line-draft-input";

export function NumericDraftInput(
  props: Omit<ComponentProps<typeof SingleLineDraftInput>, "type">,
) {
  return <SingleLineDraftInput {...props} type="number" />;
}
