/**
 * Geometry-layer model. Separate from the canonical OCR input model:
 * nothing here classifies text (no item/price/quantity semantics), and
 * every object preserves the original frame and source indices.
 * Reason codes are evidence labels, not numeric confidence scores.
 */
import type { OcrFrame } from "../types.ts";

export type SpatialKind = "block" | "line" | "token";

/** Identifies an existing OCR node by its stable id and original source indices. */
export interface SpatialRef {
  readonly kind: SpatialKind;
  /** Stable deterministic id from the canonical model (e.g. `b2-l1`). */
  readonly id: string;
  /** Original frame values, copied unchanged. */
  readonly frame: OcrFrame;
  readonly blockIndex: number;
  readonly lineIndex?: number;
  readonly elementIndex?: number;
}

/** One axis interval derived from a frame, in original coordinates. */
export interface AxisExtent {
  readonly start: number;
  readonly end: number;
  /** end - start; may be zero or negative for degenerate frames. */
  readonly length: number;
}

export type AlignmentAxis = "horizontal" | "vertical";

export type EvidenceCode =
  | "vertical_overlap"
  | "center_y_close"
  | "vertical_gap_small"
  | "horizontal_overlap"
  | "center_x_close"
  | "left_edge_close"
  | "contained"
  | "intersects"
  | "same_row_band"
  | "same_column_band"
  | "multiline_block"
  | "spans_multiple_bands"
  | "source_order_differs"
  | "row_group_order"
  | "position_sort"
  | "single_member"
  | "ambiguous_overlap";

export interface AlignmentCandidate {
  readonly id: string;
  /** "horizontal" = similar vertical position; "vertical" = similar horizontal position. */
  readonly axis: AlignmentAxis;
  readonly members: readonly SpatialRef[];
  readonly tolerance: number;
  /** Measured centre difference (horizontal) or overlap ratio used. */
  readonly centerDifference: number;
  readonly overlapRatio: number;
  readonly evidence: readonly EvidenceCode[];
  readonly ambiguous: boolean;
}

export type GroupType = "row" | "column" | "multiline_block" | "unassigned";

export interface GroupCandidate {
  readonly id: string;
  readonly type: GroupType;
  readonly members: readonly SpatialRef[];
  /** Union bounding box of members, in original coordinates. */
  readonly bounds: OcrFrame;
  readonly tolerance: number;
  readonly evidence: readonly EvidenceCode[];
  /** True when a member's extent spans beyond the group's main band. */
  readonly ambiguous: boolean;
  readonly notes: readonly string[];
}

export type ReadingOrderStrategy =
  | "row_group_then_x"
  | "position_then_x"
  | "source_order";

export interface ReadingOrderHypothesis {
  readonly id: string;
  readonly strategy: ReadingOrderStrategy;
  /** Ordered spatial references (lines by default; see `level`). */
  readonly refs: readonly SpatialRef[];
  readonly level: "line" | "block";
  readonly evidence: readonly EvidenceCode[];
  /** True when another hypothesis at the same level orders any pair differently. */
  readonly ambiguous: boolean;
}

export interface GeometryConfig {
  /** Minimum vertical-overlap ratio (overlap / min height) for horizontal alignment. */
  readonly verticalOverlapRatio: number;
  /** Minimum horizontal-overlap ratio (overlap / min width) for vertical alignment. */
  readonly horizontalOverlapRatio: number;
  /** Centre-difference tolerance as a fraction of the reference height. */
  readonly centerToleranceHeightRatio: number;
  /** Centre-difference tolerance as a fraction of the reference width. */
  readonly centerToleranceWidthRatio: number;
  /** Extra vertical gap (fraction of reference height) allowed when grouping a row. */
  readonly rowGapRatio: number;
  /** Left-edge tolerance as a fraction of the *pair's own* smaller width.
   *  Applied to the gap between successive lines in x order (see
   *  `findColumnGroups`); deliberately not scaled by the document median
   *  width, which a single wide line can inflate for every narrow line. */
  readonly columnLeftToleranceRatio: number;
  /** Minimum members for a column candidate. */
  readonly minColumnMembers: number;
  /** Width (fraction of reference width) above which a member is flagged as spanning. */
  readonly spanningWidthRatio: number;
}

export interface GeometryResult {
  readonly refs: {
    readonly blocks: readonly SpatialRef[];
    readonly lines: readonly SpatialRef[];
    readonly tokens: readonly SpatialRef[];
  };
  /** Reference height (median line height) used to scale tolerances. */
  readonly referenceHeight: number;
  readonly referenceWidth: number;
  readonly horizontalAlignments: readonly AlignmentCandidate[];
  readonly verticalAlignments: readonly AlignmentCandidate[];
  readonly rowGroups: readonly GroupCandidate[];
  readonly columnGroups: readonly GroupCandidate[];
  /** Multi-line blocks as groups; single-line blocks are not groups. */
  readonly multilineGroups: readonly GroupCandidate[];
  readonly readingOrders: readonly ReadingOrderHypothesis[];
  readonly config: GeometryConfig;
  /** Lines placed in no row group. A line is unassigned only when a row
   *  candidate cannot be supported: its frame is degenerate
   *  (`width <= 0` or `height <= 0`) or it is a singleton band whose height
   *  exceeds twice the reference height (it may span several rows).
   *  A normal singleton band is *not* unassigned: it stays in `rowGroups`
   *  as a single-member row candidate with `single_member` evidence. */
  readonly unassigned: readonly SpatialRef[];
}
