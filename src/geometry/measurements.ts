/** Pure bounding-box measurements. No text access, no assumptions about units. */
import type { OcrFrame } from "../types.ts";
import type { AxisExtent } from "./types.ts";

export function frameExtent(frame: OcrFrame, axis: "x" | "y"): AxisExtent {
  const start = axis === "x" ? frame.x : frame.y;
  const length = axis === "x" ? frame.width : frame.height;
  return { start, end: start + length, length };
}

export function centerX(frame: OcrFrame): number {
  return frame.x + frame.width / 2;
}
export function centerY(frame: OcrFrame): number {
  return frame.y + frame.height / 2;
}
export function rightEdge(frame: OcrFrame): number {
  return frame.x + frame.width;
}
export function bottomEdge(frame: OcrFrame): number {
  return frame.y + frame.height;
}

function overlapLength(a: AxisExtent, b: AxisExtent): number {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start);
}

/** Signed overlap along one axis: positive when intervals overlap, 0 when touching, negative for a gap. */
export function axisOverlap(a: OcrFrame, b: OcrFrame, axis: "x" | "y"): number {
  return overlapLength(frameExtent(a, axis), frameExtent(b, axis));
}

/** Overlap length divided by the smaller extent length; 0 for degenerate (zero-length) extents. */
export function axisOverlapRatio(a: OcrFrame, b: OcrFrame, axis: "x" | "y"): number {
  const ea = frameExtent(a, axis);
  const eb = frameExtent(b, axis);
  const denom = Math.min(ea.length, eb.length);
  if (denom <= 0) return 0;
  return overlapLength(ea, eb) / denom;
}

export function horizontalOverlap(a: OcrFrame, b: OcrFrame): number {
  return axisOverlap(a, b, "x");
}
export function verticalOverlap(a: OcrFrame, b: OcrFrame): number {
  return axisOverlap(a, b, "y");
}
export function verticalGap(a: OcrFrame, b: OcrFrame): number {
  return Math.max(0, -verticalOverlap(a, b));
}
export function horizontalGap(a: OcrFrame, b: OcrFrame): number {
  return Math.max(0, -horizontalOverlap(a, b));
}
export function centerYDifference(a: OcrFrame, b: OcrFrame): number {
  return Math.abs(centerY(a) - centerY(b));
}
export function centerXDifference(a: OcrFrame, b: OcrFrame): number {
  return Math.abs(centerX(a) - centerX(b));
}

export function intersects(a: OcrFrame, b: OcrFrame): boolean {
  return horizontalOverlap(a, b) > 0 && verticalOverlap(a, b) > 0;
}

export function contains(outer: OcrFrame, inner: OcrFrame): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    rightEdge(inner) <= rightEdge(outer) &&
    bottomEdge(inner) <= bottomEdge(outer)
  );
}

/** Smallest axis-aligned frame enclosing both frames, values unchanged in origin. */
export function unionFrame(a: OcrFrame, b: OcrFrame): OcrFrame {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(rightEdge(a), rightEdge(b)) - x,
    height: Math.max(bottomEdge(a), bottomEdge(b)) - y,
  };
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
