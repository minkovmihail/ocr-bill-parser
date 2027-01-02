/**
 * Fragment-reconstruction hypotheses. Geometry/text evidence only:
 * candidates are grouped, never classified, and original fragments are
 * always preserved alongside any reconstruction.
 */
import { analyzeGeometry } from "../geometry/index.ts";
import type { GeometryResult } from "../geometry/index.ts";
import {
  axisOverlapRatio, centerYDifference, horizontalGap, unionFrame, verticalGap,
} from "../geometry/measurements.ts";
import type { OcrDocument, OcrFrame } from "../types.ts";
import { resolveNumericConfig } from "./config.ts";
import { detectNumericCandidates } from "./detect.ts";
import type {
  FragmentHypothesis, FragmentMeasurements, FragmentRef, FragmentSeparatorKind,
  NumericCandidate, NumericConfig, NumericEvidenceCode, NumericResult,
} from "./types.ts";

interface PairLink {
  readonly a: NumericCandidate;
  readonly b: NumericCandidate;
  readonly kind: "same_line" | "cross_line";
  readonly measurements: FragmentMeasurements;
  readonly evidence: NumericEvidenceCode[];
  readonly separator: { readonly kind: FragmentSeparatorKind; readonly text: string };
}

function toRef(c: NumericCandidate): FragmentRef {
  return {
    candidateId: c.id, tokenId: c.tokenId, tokenText: c.tokenText, lineId: c.lineId,
    text: c.text, frame: { ...c.frame }, charRange: { ...c.charRange },
    sourceIndex: { ...c.sourceIndex },
  };
}

function measurements(a: NumericCandidate, b: NumericCandidate): FragmentMeasurements {
  return {
    horizontalGap: horizontalGap(a.frame, b.frame),
    verticalOverlapRatio: axisOverlapRatio(a.frame, b.frame, "y"),
    centerYDifference: centerYDifference(a.frame, b.frame),
    minHeight: Math.min(a.frame.height, b.frame.height),
    minWidth: Math.min(a.frame.width, b.frame.width),
  };
}

function boundarySeparator(a: NumericCandidate, b: NumericCandidate): { kind: FragmentSeparatorKind; text: string } {
  const SEPS = new Set([".", ",", ":", "/"]);
  const chars: string[] = [];
  if (a.text.length > 0 && SEPS.has(a.text[a.text.length - 1]!)) chars.push(a.text[a.text.length - 1]!);
  if (b.text.length > 0 && SEPS.has(b.text[0]!)) chars.push(b.text[0]!);
  return chars.length > 0 ? { kind: "embedded", text: chars.join("") } : { kind: "uncertain", text: "" };
}

function pairEvidence(kind: PairLink["kind"], a: NumericCandidate, b: NumericCandidate,
  m: FragmentMeasurements, sep: PairLink["separator"]): NumericEvidenceCode[] {
  const evidence: NumericEvidenceCode[] = [];
  if (kind === "same_line") {
    evidence.push("same_line", "consecutive_elements", "horizontal_gap_small", "vertical_overlap", "center_y_close");
    if (Math.min(a.frame.height, b.frame.height) / Math.max(a.frame.height, b.frame.height) >= 0.7) evidence.push("height_similar");
  } else {
    evidence.push("different_lines", "horizontal_overlap", "vertical_gap_small");
    if (Math.abs(a.frame.x - b.frame.x) <= 0.5 * m.minWidth) evidence.push("left_edge_close");
  }
  if (a.completeness === "incomplete" || b.completeness === "incomplete") evidence.push("incomplete_fragment");
  if (a.completeness === "complete" && b.completeness === "complete") evidence.push("adjacent_complete_fragments");
  if (sep.kind === "embedded") evidence.push("separator_embedded"); else evidence.push("separator_uncertain");
  return evidence;
}

function sameLineLink(a: NumericCandidate, b: NumericCandidate, cfg: NumericConfig): PairLink | null {
  if (a.frame.width <= 0 || a.frame.height <= 0 || b.frame.width <= 0 || b.frame.height <= 0) return null;
  const m = measurements(a, b);
  const incomplete = a.completeness === "incomplete" || b.completeness === "incomplete";
  if (b.text.length < cfg.minSecondFragmentLength) return null;
  // A split with no separator in either fragment: both parts are pure digits.
  if (!incomplete && (!a.evidence.includes("digit_only") || !b.evidence.includes("digit_only"))) return null;
  const maxGapH = (incomplete ? cfg.maxGapHeightRatioIncomplete : cfg.maxGapHeightRatioComplete) * m.minHeight;
  const maxGapW = (incomplete ? cfg.maxGapWidthRatioIncomplete : cfg.maxGapWidthRatioComplete) * m.minWidth;
  if (m.horizontalGap > maxGapH || m.horizontalGap > maxGapW) return null;
  if (m.verticalOverlapRatio < cfg.minVerticalOverlapRatio) return null;
  if (m.centerYDifference > cfg.maxCenterYDiffHeightRatio * m.minHeight) return null;
  if (m.minHeight / Math.max(a.frame.height, b.frame.height) < cfg.minHeightRatio) return null;
  const separator = boundarySeparator(a, b);
  return { a, b, kind: "same_line", measurements: m, separator,
    evidence: pairEvidence("same_line", a, b, m, separator) };
}

function crossLineLink(a: NumericCandidate, b: NumericCandidate, cfg: NumericConfig, referenceHeight: number): PairLink | null {
  // Only an upper fragment ending in a separator can plausibly continue below.
  if (!a.text.endsWith(".") && !a.text.endsWith(",") && !a.text.endsWith(":") && !a.text.endsWith("/")) return null;
  if (b.text.length < cfg.minSecondFragmentLength) return null;
  if (a.frame.width <= 0 || a.frame.height <= 0 || b.frame.width <= 0 || b.frame.height <= 0) return null;
  if (a.frame.y + a.frame.height > b.frame.y) return null; // strictly stacked, a above b
  if (verticalGap(a.frame, b.frame) > cfg.maxCrossLineGapHeightRatio * referenceHeight) return null;
  if (axisOverlapRatio(a.frame, b.frame, "x") < cfg.minCrossLineHorizontalOverlapRatio) return null;
  const m = measurements(a, b);
  const separator = boundarySeparator(a, b);
  return { a, b, kind: "cross_line", measurements: m, separator,
    evidence: pairEvidence("cross_line", a, b, m, separator) };
}

function combinedFrame(fragments: readonly NumericCandidate[]): OcrFrame | null {
  if (fragments.some((f) => f.frame.width <= 0 || f.frame.height <= 0)) return null;
  return fragments.reduce<OcrFrame | null>((acc, f) => (acc ? unionFrame(acc, f.frame) : { ...f.frame }), null);
}

function makeHypothesis(cands: readonly NumericCandidate[], links: readonly PairLink[],
  geometry: GeometryResult): FragmentHypothesis {
  const fragments = cands.map(toRef);
  const evidence = new Set<NumericEvidenceCode>();
  for (const link of links) for (const e of link.evidence) evidence.add(e);
  if (links.some((l) => l.kind === "same_line" && geometry.rowGroups.some((g) => g.members.some((m) => m.id === cands[0]!.lineId)))) {
    evidence.add("same_row_group");
  }
  if (links.length > 1) evidence.add("chain_link");
  const sepTexts = links.map((l) => l.separator.text).filter(Boolean);
  const separator = sepTexts.length > 0
    ? { kind: "embedded" as const, text: sepTexts.join("") }
    : { kind: "uncertain" as const, text: "" };
  if (separator.kind === "embedded" && !evidence.has("separator_embedded")) evidence.add("separator_embedded");
  if (separator.kind === "uncertain" && !evidence.has("separator_uncertain")) evidence.add("separator_uncertain");
  return {
    id: `hyp-${cands.map((c) => c.id).join("+")}`,
    fragments,
    reconstructedText: cands.map((c) => c.text).join(""),
    separator,
    combinedFrame: combinedFrame(cands),
    measurements: links.map((l) => l.measurements),
    evidence: [...evidence],
    ambiguous: separator.kind === "uncertain" || cands.some((c) => c.ambiguous) ||
      links.some((l) => l.a.completeness === "complete" && l.b.completeness === "complete"),
    competingHypothesisIds: [],
  };
}

export function analyzeNumeric(doc: OcrDocument, overrides: Partial<NumericConfig> = {},
  geometry: GeometryResult = analyzeGeometry(doc)): NumericResult {
  const cfg = resolveNumericConfig(overrides);
  const candidates = detectNumericCandidates(doc);
  const links: PairLink[] = [];
  const byLine = new Map<string, NumericCandidate[]>();
  for (const c of candidates) {
    const arr = byLine.get(c.lineId) ?? [];
    arr.push(c);
    byLine.set(c.lineId, arr);
  }
  for (const arr of byLine.values()) {
    const sorted = [...arr].sort((a, b) => a.frame.x - b.frame.x || a.sourceIndex.elementIndex - b.sourceIndex.elementIndex);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i]!, b = sorted[i + 1]!;
      if (a.tokenId === b.tokenId) continue;
      if (Math.abs(a.sourceIndex.elementIndex - b.sourceIndex.elementIndex) !== 1) continue;
      const link = sameLineLink(a, b, cfg);
      if (link) links.push(link);
    }
  }
  const ordered = [...candidates].sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x);
  for (let i = 0; i < ordered.length; i++) for (let j = i + 1; j < ordered.length; j++) {
    const a = ordered[i]!, b = ordered[j]!;
    if (a.lineId === b.lineId || a.tokenId === b.tokenId) continue;
    const link = crossLineLink(a, b, cfg, geometry.referenceHeight);
    if (link) links.push(link);
  }
  const hypotheses: FragmentHypothesis[] = links.map((l) => makeHypothesis([l.a, l.b], [l], geometry));
  // Same-line chains of length >= 3 (pairs are already hypotheses above).
  const sameLineByKey = new Map<string, PairLink>();
  for (const l of links) if (l.kind === "same_line") sameLineByKey.set(`${l.a.id}|${l.b.id}`, l);
  for (const arr of byLine.values()) {
    const sorted = [...arr].sort((a, b) => a.frame.x - b.frame.x || a.sourceIndex.elementIndex - b.sourceIndex.elementIndex);
    for (let start = 0; start < sorted.length; start++) {
      const chain: NumericCandidate[] = [sorted[start]!];
      const chainLinks: PairLink[] = [];
      let cur = sorted[start]!;
      while (true) {
        const next = sorted.find((c) => c !== cur && Math.abs(c.sourceIndex.elementIndex - cur.sourceIndex.elementIndex) === 1 && c.frame.x >= cur.frame.x);
        if (!next) break;
        const link = sameLineByKey.get(`${cur.id}|${next.id}`);
        if (!link) break;
        chain.push(next); chainLinks.push(link); cur = next;
      }
      if (chain.length >= 3) hypotheses.push(makeHypothesis(chain, chainLinks, geometry));
    }
  }
  const withCompeting: FragmentHypothesis[] = hypotheses.map((h, i) => ({
    ...h,
    competingHypothesisIds: hypotheses.filter((other, j) =>
      j !== i && other.fragments.some((f) => h.fragments.some((g) => g.candidateId === f.candidateId)))
      .map((o) => o.id),
  }));
  const used = new Set(withCompeting.flatMap((h) => h.fragments.map((f) => f.candidateId)));
  return {
    candidates,
    hypotheses: withCompeting,
    ungroupedCandidates: candidates.filter((c) => !used.has(c.id)),
    referenceHeight: geometry.referenceHeight,
    config: cfg,
  };
}
