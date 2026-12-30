import { chartFrameX } from "./field-chart-scale";
import type { LiveChartPreview } from "./live-field-chart-model";

export function LiveChartCursor({ preview }: { preview: LiveChartPreview }) {
  if (!preview.sample) return null;
  const x = chartFrameX(preview.sample.index, preview.start, preview.end);
  return (
    <line
      x1={x}
      x2={x}
      y1="4"
      y2="92"
      stroke="currentColor"
      strokeDasharray="4 4"
      vectorEffect="non-scaling-stroke"
      opacity="0.65"
    />
  );
}
