import { createContext, useContext, useState } from "react";
import type { CapturedXyPair } from "@/lib/xy-capture";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useXyCapture } from "@/providers/xy-capture-context";

const example = {
  firstPosition: "5",
  expectedSlots: 4,
  unit: "V",
  samples: [
    { position: "5", value: "1.25" },
    { position: "7", value: 2 },
  ],
};
export const exampleText = JSON.stringify(example, null, 2);
export type Options = {
  kind: "count" | "time";
  length: string;
  step: string;
  clockId: string;
  originMonoNs: string;
  periodNs: string;
};

const defaults: Options = {
  kind: "count",
  length: "2",
  step: "1",
  clockId: "",
  originMonoNs: "",
  periodNs: "",
};

type Input = { input: string; example: boolean };
type XyInput = Input & { loaded?: CapturedXyPair };
const emptyInput: Input = { input: "", example: false };
const emptyWindow = { text: "", options: defaults, editedOptions: false };

export function customSamples(text: string) {
  return Boolean(text.trim()) && text !== exampleText;
}
function customInput({ input, example }: Input) {
  return !example && Boolean(input.trim());
}

// 只保留输入。放弃草稿时重建对应面板，让原面板取消请求并释放结果。
function useDraft<T>(
  id: string,
  initial: T,
  label: string,
  dirty: (value: T) => boolean,
) {
  const [value, set] = useState(initial);
  const [epoch, bump] = useState(0);
  function discard() {
    set(initial);
    bump((n) => n + 1);
  }
  const modified = dirty(value);
  useUnsavedWork({
    id,
    label,
    dirty: modified,
    discard,
  });
  return { value, set, epoch, discard, unsaved: modified ? label : undefined };
}

export function usePackageDrafts(scope: string) {
  const { t } = useI18n();
  const axes = useXyCapture()?.axes;
  const windows = useDraft(
    scope + "-windows",
    emptyWindow,
    t("plugins.windows.title"),
    (v) => v.editedOptions || customSamples(v.text),
  );
  const spectrum = useDraft(
    scope + "-spectrum",
    emptyInput,
    t("plugins.spectrum.title"),
    customInput,
  );
  const xy = useDraft<XyInput>(
    scope + "-xy",
    emptyInput,
    t("plugins.xy.title"),
    customInput,
  );
  const { loaded } = xy.value;
  if (loaded && (loaded.x !== axes?.x || loaded.y !== axes?.y)) xy.discard();
  return { windows, xy, spectrum };
}

export const AnalysisDraftContext = createContext<ReturnType<
  typeof usePackageDrafts
> | null>(null);
export function useAnalysisDrafts() {
  const drafts = useContext(AnalysisDraftContext);
  if (!drafts) throw new Error("Missing analysis draft provider");
  return drafts;
}
