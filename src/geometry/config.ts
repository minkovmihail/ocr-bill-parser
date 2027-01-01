import type { GeometryConfig } from "./types.ts";

/**
 * Explicit geometry configuration. Tolerances are fractions of a
 * data-derived reference size (median line height of the document being
 * analysed) or of a pair's own smaller extent, never absolute coordinate
 * units: receipts in the dataset span heights 18..93 and coordinate ranges
 * from ~400 to ~2200 units, so no single absolute threshold can fit all
 * five. Original coordinates are never scaled or clipped; the reference
 * only scales tolerances. The column left-edge tolerance is pair-local
 * (see `findColumnGroups`), so the median line width no longer scales it.
 *
 * Defaults were checked against all five real fixtures (see
 * docs/stage-3-report.md): they recover the visually obvious bands
 * (R1 name/price rows, R2 column bands, R5 name/numeric split) without
 * collapsing distinct bands into one group.
 */
export const DEFAULT_GEOMETRY_CONFIG: GeometryConfig = {
  verticalOverlapRatio: 0.3,
  horizontalOverlapRatio: 0.3,
  centerToleranceHeightRatio: 0.45,
  centerToleranceWidthRatio: 0.35,
  rowGapRatio: 0.25,
  columnLeftToleranceRatio: 0.3,
  minColumnMembers: 2,
  spanningWidthRatio: 2.0,
};

export function resolveGeometryConfig(
  overrides: Partial<GeometryConfig> = {},
): GeometryConfig {
  return { ...DEFAULT_GEOMETRY_CONFIG, ...overrides };
}
