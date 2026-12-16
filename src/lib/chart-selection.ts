import type { MouseEvent } from "react";

type PlotClick = MouseEvent<SVGSVGElement>;
type Point = { x: number; y: number; index: number };

function plotLocation(event: PlotClick) {
  const transform = event.currentTarget.getScreenCTM();
  if (!transform) return;
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(
    transform.inverse(),
  );
}

export function selectPlotFrame(
  event: PlotClick,
  start: number,
  end: number,
  select: (index: number) => void,
) {
  const location = plotLocation(event);
  if (!location) return;
  // Field and recording plots use a 640-unit viewBox with 16 units of padding.
  const ratio = Math.max(0, Math.min(1, (location.x - 16) / 608));
  select(start + Math.round(ratio * (end - start - 1)));
}

export function selectPlotPoint(
  event: PlotClick,
  points: readonly Point[],
  select: (index: number) => void,
  preferred?: Point,
) {
  const location = plotLocation(event);
  if (!location || !points.length) return;
  const distance = (point: Point) =>
    (point.x - location.x) ** 2 + (point.y - location.y) ** 2;
  const nearest = points.reduce(
    (closest, point) => (distance(point) < distance(closest) ? point : closest),
    preferred ?? points[0]!,
  );
  select(nearest.index);
}
