/**
 * Numeric-layer model. Detection only: no candidate is classified as a
 * price, quantity, total, tax, or anything else. Raw strings are kept
 * separate from any interpretation; no value is parsed, rounded, or
 * normalised here. Reason codes are evidence labels, not scores.
 */
import type { ElementSourceIndex, OcrFrame } from "../types.ts";

export type NumericEvidenceCode =
  | "whole_token"
  | "embedded_substring"
  | "leading_sign"
  | "leading_separator"
  | "trailing_separator"
  | "separator_present"
  | "multiple_separator_types"
  | "repeated_separator"
  | "adjacent_letter"
  | "adjacent_punctuation"
  | "digit_only"
  | "token_box_only"
  | "same_line"
  | "consecutive_elements"
  | "horizontal_gap_small"
  | "vertical_overlap"
  | "center_y_close"
  | "height_similar"
  | "incomplete_fragment"
  | "adjacent_complete_fragments"
  | "separator_embedded"
  | "separator_uncertain"
  | "same_row_group"
  | "different_lines"
  | "horizontal_overlap"
  | "vertical_gap_small"
  | "left_edge_close"
  | "chain_link";

export type NumericCompleteness = "complete" | "incomplete";

export interface NumericCharRange {
  readonly start: number;
  readonly end: number;
}

export interface NumericCandidate {
  readonly id: string;
  /** Exact substring of `tokenText`, verbatim. */
  readonly text: string;
  readonly tokenId: string;
  readonly tokenText: string;
  readonly lineId: string;
  readonly sourceIndex: ElementSourceIndex;
  /** Token frame copied unchanged; no character-level box exists. */
  readonly frame: OcrFrame;
  readonly charRange: NumericCharRange;
  readonly isWholeToken: boolean;
  /** Unique separator characters, in order of first appearance. */
  readonly separatorTypes: readonly string[];
  readonly completeness: NumericCompleteness;
  readonly ambiguous: boolean;
  readonly evidence: readonly NumericEvidenceCode[];
}

export interface FragmentRef {
  readonly candidateId: string;
  readonly tokenId: string;
  readonly tokenText: string;
  readonly lineId: string;
  readonly text: string;
  readonly frame: OcrFrame;
  readonly charRange: NumericCharRange;
  readonly sourceIndex: ElementSourceIndex;
}

export type FragmentSeparatorKind = "embedded" | "none" | "uncertain";

export interface FragmentMeasurements {
  readonly horizontalGap: number;
  readonly verticalOverlapRatio: number;
  readonly centerYDifference: number;
  readonly minHeight: number;
  readonly minWidth: number;
}

export interface FragmentHypothesis {
  readonly id: string;
  /** Fragments ordered left-to-right (same line) or top-to-bottom (cross-line). */
  readonly fragments: readonly FragmentRef[];
  /** Exact concatenation of fragment texts; no separator is invented. */
  readonly reconstructedText: string;
  readonly separator: { readonly kind: FragmentSeparatorKind; readonly text: string };
  /** Union of fragment frames, or null when a frame is degenerate. */
  readonly combinedFrame: OcrFrame | null;
  readonly measurements: readonly FragmentMeasurements[];
  readonly evidence: readonly NumericEvidenceCode[];
  readonly ambiguous: boolean;
  /** Other hypotheses sharing at least one fragment. */
  readonly competingHypothesisIds: readonly string[];
}

export interface NumericConfig {
  readonly maxGapHeightRatioIncomplete: number;
  readonly maxGapWidthRatioIncomplete: number;
  readonly maxGapHeightRatioComplete: number;
  readonly maxGapWidthRatioComplete: number;
  readonly minVerticalOverlapRatio: number;
  readonly maxCenterYDiffHeightRatio: number;
  readonly minHeightRatio: number;
  readonly maxCrossLineGapHeightRatio: number;
  readonly minCrossLineHorizontalOverlapRatio: number;
  readonly minSecondFragmentLength: number;
}

export interface NumericResult {
  readonly candidates: readonly NumericCandidate[];
  readonly hypotheses: readonly FragmentHypothesis[];
  /** Candidates appearing in no hypothesis. */
  readonly ungroupedCandidates: readonly NumericCandidate[];
  readonly referenceHeight: number;
  readonly config: NumericConfig;
}
