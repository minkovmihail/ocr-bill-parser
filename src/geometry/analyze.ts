import type { OcrBlock, OcrDocument, OcrFrame, OcrLine } from "../types.ts";
import { resolveGeometryConfig } from "./config.ts";
import {
  axisOverlapRatio, centerX, centerY, centerXDifference, centerYDifference,
  frameExtent, horizontalGap, median, unionFrame, verticalGap,
} from "./measurements.ts";
import type {
  AlignmentCandidate, EvidenceCode, GeometryConfig, GeometryResult, GroupCandidate,
  ReadingOrderHypothesis, SpatialRef,
} from "./types.ts";

function toRef(kind: SpatialRef["kind"], id: string, frame: OcrFrame,
  blockIndex: number, lineIndex?: number, elementIndex?: number): SpatialRef {
  return {
    kind, id,
    frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    blockIndex, lineIndex, elementIndex,
  };
}

export function blockRefs(doc: OcrDocument): SpatialRef[] {
  return doc.blocks.map((b) => toRef("block", b.id, b.frame, b.sourceIndex.blockIndex));
}
export function lineRefs(doc: OcrDocument): SpatialRef[] {
  return doc.lines.map((l) => toRef("line", l.id, l.frame, l.sourceIndex.blockIndex, l.sourceIndex.lineIndex));
}
export function tokenRefs(doc: OcrDocument): SpatialRef[] {
  return doc.tokens.map((t) => toRef("token", t.id, t.frame, t.sourceIndex.blockIndex, t.sourceIndex.lineIndex, t.sourceIndex.elementIndex));
}

function boundsOf(members: readonly SpatialRef[]): OcrFrame {
  return members.reduce((acc, m) => (acc ? unionFrame(acc, m.frame) : { ...m.frame }), null as OcrFrame | null) ?? { x: 0, y: 0, width: 0, height: 0 };
}

function alignmentPair(
  axis: "horizontal" | "vertical", a: SpatialRef, b: SpatialRef,
  tolerance: number, overlapRatio: number, evidence: AlignmentCandidate["evidence"],
): AlignmentCandidate {
  const ambiguous = overlapRatio < 0.5 && evidence.length === 1;
  return {
    id: `align-${axis}-${a.id}-${b.id}`,
    axis, members: [a, b], tolerance,
    centerDifference: axis === "horizontal" ? centerYDifference(a.frame, b.frame) : centerXDifference(a.frame, b.frame),
    overlapRatio, evidence, ambiguous,
  };
}

export function findHorizontalAlignments(refs: readonly SpatialRef[], cfg: GeometryConfig, refHeight: number): AlignmentCandidate[] {
  const out: AlignmentCandidate[] = [];
  for (let i = 0; i < refs.length; i++) for (let j = i + 1; j < refs.length; j++) {
    const a = refs[i]!, b = refs[j]!;
    const tol = cfg.centerToleranceHeightRatio * Math.min(Math.max(a.frame.height, 1), Math.max(b.frame.height, 1));
    const ratio = axisOverlapRatio(a.frame, b.frame, "y");
    const evidence: EvidenceCode[] = [];
    if (ratio >= cfg.verticalOverlapRatio) evidence.push("vertical_overlap");
    if (centerYDifference(a.frame, b.frame) <= tol) evidence.push("center_y_close");
    if (evidence.length) out.push(alignmentPair("horizontal", a, b, tol, ratio, evidence));
  }
  return out;
}

export function findVerticalAlignments(refs: readonly SpatialRef[], cfg: GeometryConfig, refWidth: number): AlignmentCandidate[] {
  const out: AlignmentCandidate[] = [];
  for (let i = 0; i < refs.length; i++) for (let j = i + 1; j < refs.length; j++) {
    const a = refs[i]!, b = refs[j]!;
    // Local scale: a pair is judged against its own smaller width, so a
    // wide name line does not make every narrow token "vertically aligned".
    const tol = cfg.centerToleranceWidthRatio * Math.min(Math.max(a.frame.width, 1), Math.max(b.frame.width, 1));
    const ratio = axisOverlapRatio(a.frame, b.frame, "x");
    const evidence: EvidenceCode[] = [];
    if (ratio >= cfg.horizontalOverlapRatio) evidence.push("horizontal_overlap");
    if (centerXDifference(a.frame, b.frame) <= tol) evidence.push("center_x_close");
    if (evidence.length) out.push(alignmentPair("vertical", a, b, tol, ratio, evidence));
  }
  return out;
}

/** Whether `ref` would join a band anchored on `anchor` under the row
 *  criteria (vertical overlap, centre-y closeness, or small gap). */
function fitsBand(ref: SpatialRef, anchor: SpatialRef, cfg: GeometryConfig, refHeight: number): boolean {
  const ext = frameExtent(ref.frame, "y");
  const anchorExt = frameExtent(anchor.frame, "y");
  const overlap = Math.min(ext.end, anchorExt.end) - Math.max(ext.start, anchorExt.start);
  const denom = Math.min(ext.length, anchorExt.length);
  const overlapRatio = denom > 0 ? overlap / denom : 0;
  const centreClose = centerYDifference(ref.frame, anchor.frame) <= cfg.centerToleranceHeightRatio * Math.min(Math.max(ref.frame.height, 1), Math.max(anchor.frame.height, 1));
  return overlapRatio >= cfg.verticalOverlapRatio || centreClose || verticalGap(ref.frame, anchor.frame) <= cfg.rowGapRatio * refHeight;
}

/** Group lines into candidate rows: sort by centre-y, then join when the
 *  next line overlaps / is centre-close / is gap-close to the current band.
 *  Bands only grow downward; a line that does not fit starts a new band.
 *  Multiline blocks are not special-cased: their lines join independently.
 *
 *  Singleton handling — a band of one is not forced into a multi-line row
 *  and is not silently dropped:
 *  - A normal singleton (positive frame, height within 2x the reference
 *    height) is returned as a single-member row candidate carrying
 *    `single_member` evidence. It is flagged `ambiguous` when it would
 *    fit a member of a neighbouring band (but not that band's anchor),
 *    i.e. its isolation rests on the anchor rule alone.
 *  - Degenerate frames (`width <= 0` or `height <= 0`) never enter a band,
 *    and a singleton band taller than 2x the reference height is omitted
 *    here. Both surface via `GeometryResult.unassigned` (lines in no row
 *    group), preserving uncertainty instead of forcing a placement. */
export function findRowGroups(refs: readonly SpatialRef[], cfg: GeometryConfig, refHeight: number): GroupCandidate[] {
  const sorted = [...refs]
    .filter((r) => r.frame.width > 0 && r.frame.height > 0)
    .sort((a, b) =>
      centerY(a.frame) - centerY(b.frame) || centerX(a.frame) - centerX(b.frame) || a.id.localeCompare(b.id));
  // Anchor each band to its FIRST member's extent/centre. Comparing against
  // a growing union bottom would chain successive rows into one band.
  const bands: { members: SpatialRef[]; top: number; bottom: number; anchor: SpatialRef; evidence: Set<EvidenceCode> }[] = [];
  for (const ref of sorted) {
    const ext = frameExtent(ref.frame, "y");
    const band = bands[bands.length - 1];
    if (band) {
      const anchorExt = frameExtent(band.anchor.frame, "y");
      const ratio = Math.min(ext.end, anchorExt.end) - Math.max(ext.start, anchorExt.start);
      const denom = Math.min(ext.length, anchorExt.length);
      const overlapRatio = denom > 0 ? ratio / denom : 0;
      const gap = verticalGap(ref.frame, band.anchor.frame);
      const centreClose = centerYDifference(ref.frame, band.anchor.frame) <= cfg.centerToleranceHeightRatio * Math.min(Math.max(ref.frame.height, 1), Math.max(band.anchor.frame.height, 1));
      if (overlapRatio >= cfg.verticalOverlapRatio || centreClose || gap <= cfg.rowGapRatio * refHeight) {
        band.members.push(ref);
        band.top = Math.min(band.top, ext.start);
        band.bottom = Math.max(band.bottom, ext.end);
        if (overlapRatio >= cfg.verticalOverlapRatio) band.evidence.add("vertical_overlap");
        if (centreClose) band.evidence.add("center_y_close");
        if (gap > 0 && gap <= cfg.rowGapRatio * refHeight) band.evidence.add("vertical_gap_small");
        continue;
      }
    }
    bands.push({ members: [ref], top: ext.start, bottom: ext.end, anchor: ref, evidence: new Set() });
  }
  // Drop singleton bands that cannot support a row candidate (tall spans).
  const retained = bands.filter((band) => !(band.members.length === 1 && refHeight > 0 && band.members[0]!.frame.height > refHeight * 2));
  return retained.map((band, i) => {
    const wide = refHeight > 0 && band.members.some((m) => m.frame.height > refHeight * 2);
    const evidence: EvidenceCode[] = [...band.evidence, "same_row_band"];
    let ambiguous = wide;
    let notes: string[] = wide ? ["member height exceeds 2x reference height; band may contain stacked content"] : [];
    if (band.members.length === 1) {
      evidence.push("single_member");
      // Isolation from neighbouring bands is only certain if the line fits
      // no non-anchor member of any other retained band; fitting such a
      // member (but not that band's anchor) means the anchor rule alone
      // decided its placement. Fitting a neighbouring band's anchor alone
      // does not trigger this condition.
      const singleton = band.members[0]!;
      const closeToNeighbour = retained.some((other) =>
        other !== band &&
        !fitsBand(singleton, other.anchor, cfg, refHeight) &&
        other.members.some((m) => m !== other.anchor && fitsBand(singleton, m, cfg, refHeight)));
      if (closeToNeighbour) {
        ambiguous = true;
        evidence.push("ambiguous_overlap");
        notes = ["singleton fits a non-anchor member of a neighbouring band; row placement is anchor-dependent"];
      }
    }
    return {
      id: `row-${i}`, type: "row" as const, members: band.members,
      bounds: boundsOf(band.members), tolerance: cfg.centerToleranceHeightRatio * refHeight,
      evidence, ambiguous, notes,
    };
  });
}

/** Column candidates from left-edge clustering of lines.
 *
 *  Successive-gap, pair-local clustering: lines are sorted by left edge
 *  and a line joins the previous line's cluster only when the gap between
 *  their left edges is within `columnLeftToleranceRatio` of the *smaller*
 *  of the two widths. The previous implementation compared every line to
 *  a cluster anchor using `ratio * median(document line width)`; a wide
 *  header inflated that single tolerance so narrow lines up to ~109 units
 *  away (receipt 2) counted as the same column. Pair-local tolerance
 *  cannot be inflated by an unrelated wide line, and chaining on the
 *  preceding line (rather than the anchor) keeps a gradually drifting
 *  column together instead of fragmenting it at the anchor's reach.
 *  Trade-offs: a cluster can bridge two distinct columns when intermediate
 *  wide lines step the left edge gradually (flagged via the spread check
 *  below), and a very wide line next to a narrow one is kept apart even
 *  when its left edge is close relative to its own width — wide lines are
 *  the ones likely to span columns, so keeping them apart is the safer
 *  error. `refWidth` is retained for call-site compatibility and is used
 *  only as a fallback width for degenerate (`width <= 0`) frames.
 *  Clusters with fewer than minColumnMembers are dropped (members stay
 *  unassigned, not forced into a column). */
export function findColumnGroups(refs: readonly SpatialRef[], cfg: GeometryConfig, refWidth: number): GroupCandidate[] {
  const effectiveWidth = (r: SpatialRef): number => (r.frame.width > 0 ? r.frame.width : Math.max(refWidth, 1));
  const sorted = [...refs].sort((a, b) => a.frame.x - b.frame.x || a.id.localeCompare(b.id));
  const clusters: SpatialRef[][] = [];
  for (const ref of sorted) {
    const prevCluster = clusters[clusters.length - 1];
    const prev = prevCluster?.[prevCluster.length - 1];
    if (prev) {
      const gap = ref.frame.x - prev.frame.x; // >= 0: input sorted by x
      const tol = cfg.columnLeftToleranceRatio * Math.min(effectiveWidth(prev), effectiveWidth(ref));
      if (gap <= tol) {
        prevCluster!.push(ref);
        continue;
      }
    }
    clusters.push([ref]);
  }
  return clusters.filter((members) => members.length >= cfg.minColumnMembers).map((members, i) => {
    const medW = median(members.map((m) => m.frame.width));
    const spanning = members.some((m) => m.frame.width >= cfg.spanningWidthRatio * Math.max(medW, 1));
    // Chained clusters accumulate drift: a total left-edge spread larger
    // than the pair tolerance at the cluster's median width may indicate
    // bridging of distinct columns through intermediate lines.
    const spread = members[members.length - 1]!.frame.x - members[0]!.frame.x;
    const drifted = spread > cfg.columnLeftToleranceRatio * Math.max(medW, 1);
    const notes: string[] = [];
    if (spanning) notes.push("one or more members are much wider than the cluster median; they may span multiple columns");
    if (drifted) notes.push("left-edge spread exceeds the pair tolerance at the cluster median width; cluster may chain across distinct columns");
    return {
      id: `col-${i}`, type: "column" as const, members,
      bounds: boundsOf(members), tolerance: cfg.columnLeftToleranceRatio * Math.max(medW, 1),
      evidence: ["left_edge_close", "same_column_band"],
      ambiguous: spanning || drifted, notes,
    };
  });
}

export function findMultilineGroups(doc: OcrDocument): GroupCandidate[] {
  const out: GroupCandidate[] = [];
  doc.blocks.forEach((block: OcrBlock) => {
    if (block.lines.length <= 1) return;
    const members = block.lines.map((l: OcrLine) =>
      toRef("line", l.id, l.frame, l.sourceIndex.blockIndex, l.sourceIndex.lineIndex));
    out.push({
      id: `multiline-${block.id}`, type: "multiline_block", members,
      bounds: { ...block.frame }, tolerance: 0, evidence: ["multiline_block"],
      ambiguous: false, notes: [`block ${block.id} contains ${block.lines.length} lines`],
    });
  });
  return out;
}

function ordersDiffer(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return true;
  return a.some((id, i) => b[i] !== id);
}

export function buildHypotheses(refs: readonly SpatialRef[], rows: readonly GroupCandidate[], level: "line" | "block", cfg: GeometryConfig): ReadingOrderHypothesis[] {
  // Association is by explicit source indices only — never by ID naming
  // conventions. Row members are line refs carrying
  // `blockIndex`/`lineIndex`; a block ref is associated with the lines
  // whose `blockIndex` equals the block's, regardless of how either id
  // was generated. (The previous implementation matched line ids by
  // `${blockId}-l` prefix, which broke for any non-canonical ids.)
  const lineRowIndex = new Map<string, number>(); // "blockIndex:lineIndex" -> row index
  const blockRowIndex = new Map<number, number>(); // blockIndex -> earliest row containing one of its lines
  rows.forEach((row, i) => row.members.forEach((m) => {
    if (m.lineIndex !== undefined) lineRowIndex.set(`${m.blockIndex}:${m.lineIndex}`, i);
    const earliest = blockRowIndex.get(m.blockIndex);
    if (earliest === undefined || i < earliest) blockRowIndex.set(m.blockIndex, i);
  }));
  const refRowIndex = (ref: SpatialRef): number => {
    // Unassigned refs (no row group) sort after every row-assigned ref in
    // the row_group_then_x hypothesis; that ordering is a hypothesis,
    // not a claim that the ref belongs to the last row.
    if (level === "line") return ref.lineIndex !== undefined ? lineRowIndex.get(`${ref.blockIndex}:${ref.lineIndex}`) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
    return blockRowIndex.get(ref.blockIndex) ?? Number.MAX_SAFE_INTEGER;
  };
  const rowOrdered = [...refs].sort((a, b) =>
    refRowIndex(a) - refRowIndex(b) ||
    centerX(a.frame) - centerX(b.frame) || a.id.localeCompare(b.id));
  const positionOrdered = [...refs].sort((a, b) =>
    centerY(a.frame) - centerY(b.frame) || centerX(a.frame) - centerX(b.frame) || a.id.localeCompare(b.id));
  // Source order = order refs were supplied (flattened canonical order).
  const specs: { strategy: ReadingOrderHypothesis["strategy"]; refs: SpatialRef[]; evidence: ReadingOrderHypothesis["evidence"] }[] = [
    { strategy: "row_group_then_x", refs: rowOrdered, evidence: ["row_group_order", "same_row_band"] },
    { strategy: "position_then_x", refs: positionOrdered, evidence: ["position_sort"] },
    { strategy: "source_order", refs: [...refs], evidence: ["source_order_differs"] },
  ];
  return specs.map((s, i) => ({
    id: `order-${level}-${i}-${s.strategy}`,
    strategy: s.strategy, refs: s.refs, level,
    evidence: s.evidence,
    ambiguous: specs.some((other, j) => j !== i && ordersDiffer(other.refs.map((r) => r.id), s.refs.map((r) => r.id))),
  }));
}

export function analyzeGeometry(doc: OcrDocument, overrides: Partial<GeometryConfig> = {}): GeometryResult {
  const cfg = resolveGeometryConfig(overrides);
  const blocks = blockRefs(doc);
  const lines = lineRefs(doc);
  const tokens = tokenRefs(doc);
  const referenceHeight = median(lines.map((r) => r.frame.height));
  const referenceWidth = median(lines.map((r) => r.frame.width));
  const rowGroups = findRowGroups(lines, cfg, referenceHeight);
  const columnGroups = findColumnGroups(lines, cfg, referenceWidth);
  const inRows = new Set(rowGroups.flatMap((g) => g.members.map((m) => m.id)));
  return {
    refs: { blocks, lines, tokens },
    referenceHeight, referenceWidth,
    horizontalAlignments: findHorizontalAlignments(lines, cfg, referenceHeight),
    verticalAlignments: findVerticalAlignments(lines, cfg, referenceWidth),
    rowGroups, columnGroups,
    multilineGroups: findMultilineGroups(doc),
    readingOrders: [
      ...buildHypotheses(lines, rowGroups, "line", cfg),
      ...buildHypotheses(blocks, rowGroups, "block", cfg),
    ],
    config: cfg,
    unassigned: lines.filter((r) => !inRows.has(r.id)),
  };
}
