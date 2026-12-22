import { useLayoutEffect, useRef } from "react";

// React 的受控 value 还会更新默认值属性。WebKitGTK 会分别为该属性和
// aria-valuetext 发出值变更，导致 Orca 重读。绘制前只同步当前位置。
export function useChartSlider(value: number | undefined) {
  const slider = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = slider.current;
    if (input && value !== undefined && input.valueAsNumber !== value)
      input.value = String(value);
  }, [value]);
  return slider;
}
