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

/** Group lines into candidate rows: sort by centre-y, then join when the
 *  next line overlaps / is centre-close / is gap-close to the current band.
 *  Bands only grow downward; a line that does not fit starts a new band.
 *  Multiline blocks are not special-cased: their lines join independently. */
export function findRowGroups(refs: readonly SpatialRef[], cfg: GeometryConfig, refHeight: number): GroupCandidate[] {
  const sorted = [...refs].sort((a, b) =>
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
  return bands.map((band, i) => {
    const wide = band.members.some((m) => m.frame.height > refHeight * 2);
    return {
      id: `row-${i}`, type: "row" as const, members: band.members,
      bounds: boundsOf(band.members), tolerance: cfg.centerToleranceHeightRatio * refHeight,
      evidence: [...band.evidence, "same_row_band"],
      ambiguous: wide || band.members.length === 1 ? wide : false,
      notes: wide ? ["member height exceeds 2x reference height; band may contain stacked content"] : [],
    };
  });
}

/** Column candidates from left-edge clustering of lines. Lines whose left
 *  edge falls within tolerance of a cluster anchor join it; clusters with
 *  fewer than minColumnMembers are dropped (members stay unassigned, not
 *  forced into a column). */
export function findColumnGroups(refs: readonly SpatialRef[], cfg: GeometryConfig, refWidth: number): GroupCandidate[] {
  const tol = cfg.columnLeftToleranceRatio * refWidth;
  const sorted = [...refs].sort((a, b) => a.frame.x - b.frame.x || a.id.localeCompare(b.id));
  const clusters: { anchorX: number; members: SpatialRef[] }[] = [];
  for (const ref of sorted) {
    const cluster = clusters.find((c) => Math.abs(ref.frame.x - c.anchorX) <= tol);
    if (cluster) cluster.members.push(ref);
    else clusters.push({ anchorX: ref.frame.x, members: [ref] });
  }
  return clusters.filter((c) => c.members.length >= cfg.minColumnMembers).map((c, i) => {
    const medW = median(c.members.map((m) => m.frame.width));
    const spanning = c.members.some((m) => m.frame.width >= cfg.spanningWidthRatio * Math.max(medW, 1));
    return {
      id: `col-${i}`, type: "column" as const, members: c.members,
      bounds: boundsOf(c.members), tolerance: tol,
      evidence: ["left_edge_close", "same_column_band"],
      ambiguous: spanning,
      notes: spanning ? ["one or more members are much wider than the cluster median; they may span multiple columns"] : [],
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

function buildHypotheses(refs: readonly SpatialRef[], rows: readonly GroupCandidate[], level: "line" | "block", cfg: GeometryConfig): ReadingOrderHypothesis[] {
  const rowIndex = new Map<string, number>();
  rows.forEach((row, i) => row.members.forEach((m) => rowIndex.set(m.id, i)));
  const refRowIndex = (ref: SpatialRef): number => {
    if (level === "line") return rowIndex.get(ref.id) ?? Number.MAX_SAFE_INTEGER;
    // Block hypothesis: use the earliest row containing any of the block's lines.
    const indices = [...rowIndex.entries()]
      .filter(([id]) => id.startsWith(`${ref.id}-l`))
      .map(([, idx]) => idx);
    return indices.length ? Math.min(...indices) : Number.MAX_SAFE_INTEGER;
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
