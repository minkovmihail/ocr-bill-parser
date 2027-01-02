import type { NumericConfig } from "./types.ts";

/**
 * All thresholds are fractions of a pair's own heights/widths or of the
 * document median line height, never absolute coordinate units. They gate
 * *hypotheses* only; atomic candidates are detected regardless.
 */
export const DEFAULT_NUMERIC_CONFIG: NumericConfig = {
  maxGapHeightRatioIncomplete: 0.6,
  maxGapWidthRatioIncomplete: 1.0,
  maxGapHeightRatioComplete: 0.3,
  maxGapWidthRatioComplete: 0.5,
  minVerticalOverlapRatio: 0.3,
  maxCenterYDiffHeightRatio: 0.45,
  minHeightRatio: 0.5,
  maxCrossLineGapHeightRatio: 0.75,
  minCrossLineHorizontalOverlapRatio: 0.3,
  minSecondFragmentLength: 2,
};

export function resolveNumericConfig(
  overrides: Partial<NumericConfig> = {},
): NumericConfig {
  return { ...DEFAULT_NUMERIC_CONFIG, ...overrides };
}
