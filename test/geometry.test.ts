import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadReceiptFixtures } from "../src/fixtures.ts";
import { normalizeDocument } from "../src/normalize.ts";
import {
  analyzeGeometry, axisOverlap, axisOverlapRatio, buildHypotheses, centerX, centerY,
  contains, findColumnGroups, findHorizontalAlignments, findRowGroups,
  findVerticalAlignments, intersects, resolveGeometryConfig, unionFrame, verticalGap,
} from "../src/geometry/index.ts";
import type { GroupCandidate } from "../src/geometry/index.ts";
import type { GeometryConfig, SpatialRef } from "../src/geometry/index.ts";

const F = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const ref = (id: string, frame: ReturnType<typeof F>, blockIndex = 0, lineIndex = 0): SpatialRef =>
  ({ kind: "line", id, frame, blockIndex, lineIndex });
const CFG: GeometryConfig = resolveGeometryConfig();

describe("measurements", () => {
  it("computes centres, overlaps and gaps, including negative coordinates", () => {
    const a = F(-10, -5, 20, 10), b = F(0, 0, 20, 10);
    assert.equal(centerX(a), 0); assert.equal(centerY(a), 0);
    assert.equal(axisOverlap(a, b, "x"), 10);
    assert.equal(verticalGap(a, b), 0);
    assert.equal(verticalGap(F(0, 0, 10, 10), F(0, 20, 10, 10)), 10);
    assert.equal(axisOverlapRatio(a, b, "y"), 0.5);
    assert.equal(intersects(a, b), true);
    assert.equal(intersects(F(0, 0, 10, 10), F(20, 20, 10, 10)), false);
  });
  it("handles zero-sized frames without NaN", () => {
    const z = F(5, 5, 0, 0);
    assert.equal(axisOverlapRatio(z, F(5, 5, 10, 10), "x"), 0);
    assert.equal(axisOverlap(z, F(5, 5, 10, 10), "x"), 0);
    assert.equal(centerX(z), 5);
    assert.equal(contains(F(0, 0, 10, 10), z), true); // degenerate point inside the outer frame
    assert.equal(contains(F(0, 0, 10, 10), F(2, 2, 3, 3)), true);
    assert.equal(contains(F(0, 0, 10, 10), F(2, 2, 20, 3)), false);
  });
  it("unions frames without changing origin", () => {
    assert.deepEqual(unionFrame(F(-5, -5, 10, 10), F(0, 0, 10, 10)), F(-5, -5, 15, 15));
  });
});

describe("row and column grouping", () => {
  it("groups lines sharing a horizontal band and separates distinct bands", () => {
    const refs = [ref("a", F(0, 0, 50, 20)), ref("b", F(100, 2, 50, 20)), ref("c", F(0, 40, 50, 20))];
    const rows = findRowGroups(refs, CFG, 20);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0]!.members.map((m) => m.id), ["a", "b"]);
    assert.deepEqual(rows[1]!.members.map((m) => m.id), ["c"]);
  });
  it("does not chain successive rows into one band", () => {
    const refs = Array.from({ length: 6 }, (_, i) => ref(`r${i}`, F(0, i * 30, 50, 20)));
    assert.equal(findRowGroups(refs, CFG, 20).length, 6);
  });
  it("keeps different box sizes in one row when centres are close", () => {
    const refs = [ref("a", F(0, 0, 50, 10)), ref("b", F(100, 0, 50, 30))];
    assert.equal(findRowGroups(refs, CFG, 20).length, 1);
  });
  it("clusters columns by left edge and drops singletons", () => {
    const refs = [ref("a", F(10, 0, 50, 20)), ref("b", F(12, 30, 50, 20)), ref("c", F(200, 0, 50, 20))];
    const cols = findColumnGroups(refs, CFG, 50);
    assert.equal(cols.length, 1);
    assert.deepEqual(cols[0]!.members.map((m) => m.id), ["a", "b"]);
  });
  it("flags a much wider member as spanning", () => {
    const refs = [ref("a", F(10, 0, 50, 20)), ref("b", F(10, 30, 50, 20)), ref("c", F(10, 60, 200, 20))];
    const cols = findColumnGroups(refs, CFG, 50);
    assert.equal(cols.length, 1);
    assert.equal(cols[0]!.ambiguous, true);
    assert.match(cols[0]!.notes.join(" "), /span/);
  });
  it("does not let a wide line swallow narrow lines near its left edge", () => {
    // Wide header at x=0; narrow lines at x=20..24. Pair-local tolerance is
    // 0.3 * min(300, 50) = 15, so the wide line starts its own (dropped)
    // cluster instead of anchoring a median-width tolerance that would
    // absorb the narrow lines.
    const refs = [
      ref("wide", F(0, 0, 300, 20)),
      ref("n1", F(20, 30, 50, 20)), ref("n2", F(22, 60, 50, 20)), ref("n3", F(24, 90, 50, 20)),
    ];
    const cols = findColumnGroups(refs, CFG, 50);
    assert.equal(cols.length, 1);
    assert.deepEqual(cols[0]!.members.map((m) => m.id), ["n1", "n2", "n3"]);
  });
  it("keeps varying-width lines together when successive gaps are small", () => {
    const refs = [ref("a", F(10, 0, 80, 20)), ref("b", F(14, 30, 40, 20)), ref("c", F(18, 60, 100, 20))];
    const cols = findColumnGroups(refs, CFG, 80);
    assert.equal(cols.length, 1);
    assert.deepEqual(cols[0]!.members.map((m) => m.id), ["a", "b", "c"]);
  });
  it("fragments a column whose left edges jump beyond the pair tolerance", () => {
    const refs = [ref("a", F(10, 0, 50, 20)), ref("b", F(40, 30, 50, 20)), ref("c", F(70, 60, 50, 20))];
    assert.equal(findColumnGroups(refs, CFG, 50).length, 0);
  });
  it("flags a gradually drifting chained cluster as ambiguous", () => {
    // Each successive gap (15) is within 0.3 * 100, so all chain together,
    // but the total spread (45) exceeds that tolerance at the median width.
    const refs = [10, 25, 40, 55].map((x, i) => ref(`d${i}`, F(x, i * 30, 100, 20)));
    const cols = findColumnGroups(refs, CFG, 100);
    assert.equal(cols.length, 1);
    assert.equal(cols[0]!.members.length, 4);
    assert.equal(cols[0]!.ambiguous, true);
    assert.match(cols[0]!.notes.join(" "), /spread/);
  });
});

describe("singleton rows and unassigned lines", () => {
  it("keeps an isolated normal line as a single-member row candidate", () => {
    const rows = findRowGroups([ref("a", F(0, 0, 50, 20)), ref("c", F(0, 40, 50, 20))], CFG, 20);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[1]!.members.map((m) => m.id), ["c"]);
    assert.ok(rows[1]!.evidence.includes("single_member"));
    assert.equal(rows[1]!.ambiguous, false);
  });
  it("flags a singleton whose isolation rests on the band anchor alone", () => {
    // "s" fits band 1's non-anchor member "b" (gap 0) but not its anchor
    // "a", so the anchor rule alone decided its placement.
    const refs = [ref("a", F(0, 0, 50, 20)), ref("b", F(0, 14, 50, 20)), ref("s", F(0, 30, 50, 20))];
    const rows = findRowGroups(refs, CFG, 20);
    assert.equal(rows.length, 2);
    assert.equal(rows[1]!.members.length, 1);
    assert.equal(rows[1]!.ambiguous, true);
    assert.ok(rows[1]!.evidence.includes("single_member"));
    assert.ok(rows[1]!.evidence.includes("ambiguous_overlap"));
  });
  it("does not flag a singleton that fits only a neighbouring band's anchor", () => {
    // Case A — anchor match only. Centre-close regime
    // (centerToleranceHeightRatio 2.0, refHeight 50, so the row-gap
    // threshold is 12.5). Centres: a 30, b 65, p 85, s 140.
    // Bands: [a, b] (b overlaps a by 10), [p] (p starts 20 below a's end
    // and its centre is 55 from a's, with min height 10: fits a by
    // neither gap nor centre tolerance), and [s] (s starts 20 below p's
    // end and its centre is 55 from p's: fits p by neither criterion).
    // For the singleton check, s fits anchor a only via centre closeness
    // (diff 110 <= 2.0 * min(60, 60) = 120, despite a 50-unit gap), but
    // does not fit non-anchor b (centre diff 75 > 2.0 * min(60, 30) = 60,
    // gap 30) or p. An anchor-only fit must not mark it ambiguous.
    const cfg = resolveGeometryConfig({ centerToleranceHeightRatio: 2.0 });
    const refs = [
      ref("a", F(0, 0, 50, 60)),
      ref("b", F(0, 50, 50, 30)),
      ref("p", F(0, 80, 50, 10)),
      ref("s", F(0, 110, 50, 60)),
    ];
    const rows = findRowGroups(refs, cfg, 50);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0]!.members.map((m) => m.id), ["a", "b"]);
    assert.deepEqual(rows[2]!.members.map((m) => m.id), ["s"]);
    assert.equal(rows[2]!.ambiguous, false);
    assert.ok(rows[2]!.evidence.includes("single_member"));
    assert.ok(rows[2]!.evidence.includes("same_row_band"));
    assert.ok(!rows[2]!.evidence.includes("ambiguous_overlap"));
    assert.deepEqual(rows[2]!.notes, []);
  });
  it("flags a singleton that fits a non-anchor member but not the anchor", () => {
    // Case B — non-anchor match. Default config, refHeight 20 (row-gap
    // threshold 5, centre tolerance 9). a [0,20] centre 10, b [8,28]
    // centre 18 (fits a: overlap 12), s [26,46] centre 36: s fits
    // non-anchor b (overlap 2, gap 0) but not anchor a (gap 6 > 5,
    // centre diff 26 > 9). It must be flagged ambiguous.
    const refs = [ref("a", F(0, 0, 50, 20)), ref("b", F(0, 8, 50, 20)), ref("s", F(0, 26, 50, 20))];
    const rows = findRowGroups(refs, CFG, 20);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0]!.members.map((m) => m.id), ["a", "b"]);
    assert.deepEqual(rows[1]!.members.map((m) => m.id), ["s"]);
    assert.equal(rows[1]!.ambiguous, true);
    assert.ok(rows[1]!.evidence.includes("single_member"));
    assert.ok(rows[1]!.evidence.includes("ambiguous_overlap"));
    assert.match(rows[1]!.notes.join(" "), /non-anchor/);
  });
  it("excludes degenerate frames from row groups", () => {
    const rows = findRowGroups([ref("a", F(0, 0, 50, 20)), ref("z", F(0, 100, 50, 0))], CFG, 20);
    assert.deepEqual(rows.flatMap((r) => r.members.map((m) => m.id)), ["a"]);
  });
  it("puts a tall singleton in unassigned via analyzeGeometry", () => {
    const doc = normalizeDocument({
      text: "a\nb\ntall",
      blocks: [
        { frame: F(0, 0, 100, 100), text: "a\nb", lines: [
          { frame: F(0, 0, 50, 20), text: "a", elements: [{ frame: F(0, 0, 50, 20), text: "a" }] },
          { frame: F(0, 30, 50, 20), text: "b", elements: [{ frame: F(0, 30, 50, 20), text: "b" }] },
        ] },
        { frame: F(0, 200, 100, 100), text: "tall", lines: [
          { frame: F(0, 200, 50, 100), text: "tall", elements: [{ frame: F(0, 200, 50, 100), text: "tall" }] },
        ] },
      ],
    });
    const g = analyzeGeometry(doc);
    assert.deepEqual(g.unassigned.map((r) => r.id), ["b1-l0"]);
    assert.ok(!g.rowGroups.flatMap((r) => r.members).some((m) => m.id === "b1-l0"));
  });
});

describe("findHorizontalAlignments", () => {
  const pair = (a: ReturnType<typeof F>, b: ReturnType<typeof F>) =>
    findHorizontalAlignments([ref("a", a), ref("b", b)], CFG, 20);
  it("reports exact alignment with both evidence codes", () => {
    const [c] = pair(F(0, 0, 50, 20), F(100, 0, 50, 20));
    assert.ok(c);
    assert.equal(c!.axis, "horizontal");
    assert.equal(c!.centerDifference, 0);
    assert.equal(c!.overlapRatio, 1);
    assert.deepEqual([...c!.evidence].sort(), ["center_y_close", "vertical_overlap"]);
    assert.equal(c!.ambiguous, false);
  });
  it("reports approximate alignment when centres are close", () => {
    const [c] = pair(F(0, 0, 50, 20), F(100, 2, 50, 20));
    assert.ok(c);
    assert.equal(c!.overlapRatio, 0.9);
    assert.deepEqual([...c!.evidence].sort(), ["center_y_close", "vertical_overlap"]);
  });
  it("reports partial overlap with only vertical_overlap, flagged ambiguous", () => {
    const [c] = pair(F(0, 0, 50, 20), F(100, 12, 50, 20));
    assert.ok(c);
    assert.equal(c!.overlapRatio, 0.4);
    assert.deepEqual([...c!.evidence].sort(), ["vertical_overlap"]);
    assert.equal(c!.ambiguous, true);
  });
  it("reports no candidate for vertically separated lines", () => {
    assert.equal(pair(F(0, 0, 50, 20), F(100, 100, 50, 20)).length, 0);
  });
  it("handles different box sizes: same centre, and overlap-only", () => {
    const [sameCentre] = pair(F(0, 0, 50, 10), F(100, -10, 50, 30));
    assert.ok(sameCentre);
    assert.equal(sameCentre!.centerDifference, 0);
    assert.equal(sameCentre!.overlapRatio, 1);
    const [overlapOnly] = pair(F(0, 0, 50, 10), F(100, 2, 50, 30));
    assert.ok(overlapOnly);
    assert.deepEqual([...overlapOnly!.evidence].sort(), ["vertical_overlap"]);
    assert.equal(overlapOnly!.ambiguous, false); // overlapRatio 0.8 >= 0.5
  });
});

describe("findVerticalAlignments", () => {
  const pair = (a: ReturnType<typeof F>, b: ReturnType<typeof F>) =>
    findVerticalAlignments([ref("a", a), ref("b", b)], CFG, 20);
  it("reports exact alignment with both evidence codes", () => {
    const [c] = pair(F(0, 0, 20, 50), F(0, 100, 20, 50));
    assert.ok(c);
    assert.equal(c!.axis, "vertical");
    assert.equal(c!.centerDifference, 0);
    assert.equal(c!.overlapRatio, 1);
    assert.deepEqual([...c!.evidence].sort(), ["center_x_close", "horizontal_overlap"]);
    assert.equal(c!.ambiguous, false);
  });
  it("reports approximate alignment when centres are close", () => {
    const [c] = pair(F(0, 0, 20, 50), F(2, 100, 20, 50));
    assert.ok(c);
    assert.deepEqual([...c!.evidence].sort(), ["center_x_close", "horizontal_overlap"]);
  });
  it("reports partial overlap with only horizontal_overlap, flagged ambiguous", () => {
    const [c] = pair(F(0, 0, 20, 50), F(12, 100, 20, 50));
    assert.ok(c);
    assert.equal(c!.overlapRatio, 0.4);
    assert.deepEqual([...c!.evidence].sort(), ["horizontal_overlap"]);
    assert.equal(c!.ambiguous, true);
  });
  it("reports no candidate for horizontally separated lines", () => {
    assert.equal(pair(F(0, 0, 20, 50), F(100, 100, 20, 50)).length, 0);
  });
  it("handles different box sizes: same centre, and overlap-only", () => {
    const [sameCentre] = pair(F(0, 0, 10, 50), F(-10, 100, 30, 50));
    assert.ok(sameCentre);
    assert.equal(sameCentre!.centerDifference, 0);
    assert.equal(sameCentre!.overlapRatio, 1);
    const [overlapOnly] = pair(F(0, 0, 10, 50), F(2, 100, 30, 50));
    assert.ok(overlapOnly);
    assert.deepEqual([...overlapOnly!.evidence].sort(), ["horizontal_overlap"]);
    assert.equal(overlapOnly!.ambiguous, false);
  });
});

describe("buildHypotheses source-index association", () => {
  const row = (id: string, members: SpatialRef[]): GroupCandidate => ({
    id, type: "row", members, bounds: F(0, 0, 10, 10), tolerance: 0,
    evidence: ["same_row_band"], ambiguous: false, notes: [],
  });
  it("associates blocks with lines by blockIndex, independent of id naming", () => {
    // Ids deliberately encode no source indices. Block "BLOCK-X" (block 7)
    // is leftmost by x, but its lines are in row 1 while "BLOCK-Y"
    // (block 3) is in row 0, so row-group order must put BLOCK-Y first.
    const blockX: SpatialRef = { kind: "block", id: "BLOCK-X", frame: F(0, 0, 50, 20), blockIndex: 7 };
    const blockY: SpatialRef = { kind: "block", id: "BLOCK-Y", frame: F(100, 0, 50, 20), blockIndex: 3 };
    const lineBaz = ref("line-baz", F(100, 0, 50, 20), 3, 0);
    const lineBar = ref("line-bar", F(0, 40, 50, 20), 7, 0);
    const lineFoo = ref("line-foo", F(50, 40, 50, 20), 7, 1);
    const rows = [row("row-0", [lineBaz]), row("row-1", [lineBar, lineFoo])];
    const blockOrder = buildHypotheses([blockX, blockY], rows, "block", CFG)
      .find((h) => h.strategy === "row_group_then_x")!;
    assert.deepEqual(blockOrder.refs.map((r) => r.id), ["BLOCK-Y", "BLOCK-X"]);
    const lineOrder = buildHypotheses([lineFoo, lineBar, lineBaz], rows, "line", CFG)
      .find((h) => h.strategy === "row_group_then_x")!;
    assert.deepEqual(lineOrder.refs.map((r) => r.id), ["line-baz", "line-bar", "line-foo"]);
  });
});

describe("analyzeGeometry on synthetic documents", () => {
  it("is deterministic, preserves source refs and does not mutate input", () => {
    const raw = {
      text: "a\nb",
      blocks: [{ frame: F(0, 0, 200, 100), text: "a\nb", lines: [
        { frame: F(0, 0, 50, 20), text: "a", elements: [{ frame: F(0, 0, 50, 20), text: "a" }] },
        { frame: F(100, 0, 50, 20), text: "b", elements: [{ frame: F(100, 0, 50, 20), text: "b" }] },
      ] }],
    };
    const frozen = JSON.parse(JSON.stringify(raw)) as unknown;
    const doc = normalizeDocument(raw);
    const snapshot = JSON.stringify(raw);
    const g1 = analyzeGeometry(doc);
    const g2 = analyzeGeometry(doc);
    assert.deepEqual(g1, g2);
    assert.equal(JSON.stringify(raw), snapshot);
    assert.deepEqual(g1.refs.lines.map((r) => r.id), ["b0-l0", "b0-l1"]);
    assert.deepEqual(g1.refs.lines[0]!.frame, F(0, 0, 50, 20));
    assert.equal(g1.refs.lines[0]!.blockIndex, 0);
    assert.equal(g1.refs.lines[0]!.lineIndex, 0);
    assert.equal(g1.readingOrders.filter((h) => h.level === "line").length, 3);
    assert.ok(g1.rowGroups.length >= 1);
    // Row-ordered hypothesis orders left-to-right within the shared row.
    const rowOrder = g1.readingOrders.find((h) => h.strategy === "row_group_then_x" && h.level === "line")!;
    assert.deepEqual(rowOrder.refs.map((r) => r.id), ["b0-l0", "b0-l1"]);
  });
  it("reports multiline blocks as groups", () => {
    const doc = normalizeDocument({
      text: "a\nb",
      blocks: [{ frame: F(0, 0, 100, 100), text: "a\nb", lines: [
        { frame: F(0, 0, 50, 20), text: "a", elements: [{ frame: F(0, 0, 50, 20), text: "a" }] },
        { frame: F(0, 30, 50, 20), text: "b", elements: [{ frame: F(0, 30, 50, 20), text: "b" }] },
      ] }],
    });
    const g = analyzeGeometry(doc);
    assert.equal(g.multilineGroups.length, 1);
    assert.equal(g.multilineGroups[0]!.members.length, 2);
  });
  it("marks ambiguous reading orders when hypotheses disagree", () => {
    const doc = normalizeDocument({
      text: "a\nb",
      blocks: [{ frame: F(0, 0, 200, 100), text: "a\nb", lines: [
        { frame: F(100, 0, 50, 20), text: "b", elements: [{ frame: F(100, 0, 50, 20), text: "b" }] },
        { frame: F(0, 0, 50, 20), text: "a", elements: [{ frame: F(0, 0, 50, 20), text: "a" }] },
      ] }],
    });
    const g = analyzeGeometry(doc);
    assert.ok(g.readingOrders.some((h) => h.ambiguous));
  });
});

describe("characterization: all five real fixtures (geometric only)", () => {
  it("produces stable, provenance-preserving geometry for every receipt", () => {
    for (const fixture of loadReceiptFixtures()) {
      const doc = normalizeDocument(fixture.ocrDocument);
      const g1 = analyzeGeometry(doc);
      const g2 = analyzeGeometry(doc);
      assert.deepEqual(g1, g2, `receipt ${fixture.id} determinism`);
      assert.equal(g1.refs.blocks.length, doc.blocks.length);
      assert.equal(g1.refs.lines.length, doc.lines.length);
      assert.equal(g1.refs.tokens.length, doc.tokens.length);
      // Every ref frame equals the original canonical frame.
      for (const [i, r] of g1.refs.lines.entries()) {
        assert.deepEqual(r.frame, doc.lines[i]!.frame, `receipt ${fixture.id} line ${i} frame`);
        assert.equal(r.id, doc.lines[i]!.id);
      }
      // Every line is in exactly one row group or in unassigned; normal
      // singletons stay in rowGroups with single_member evidence, and
      // unassigned is empty on these fixtures (no degenerate or tall
      // singleton frames).
      const grouped = g1.rowGroups.flatMap((r) => r.members.map((m) => m.id)).sort();
      const placed = [...grouped, ...g1.unassigned.map((r) => r.id)].sort();
      assert.deepEqual(placed, g1.refs.lines.map((r) => r.id).sort());
      assert.deepEqual(g1.unassigned, []);
      for (const rowGroup of g1.rowGroups) {
        if (rowGroup.members.length === 1) assert.ok(rowGroup.evidence.includes("single_member"));
      }
      assert.ok(g1.rowGroups.length >= 2, `receipt ${fixture.id} should have several row bands`);
      assert.ok(g1.rowGroups.length < g1.refs.lines.length, `receipt ${fixture.id} should group some lines`);
      assert.ok(g1.columnGroups.length >= 1, `receipt ${fixture.id} should have at least one column cluster`);
      assert.equal(g1.readingOrders.length, 6);
      for (const h of g1.readingOrders) {
        assert.equal(new Set(h.refs.map((r) => r.id)).size, h.refs.length, "no duplicate refs in a hypothesis");
        if (h.level === "line") assert.equal(h.refs.length, doc.lines.length);
        if (h.level === "block") assert.equal(h.refs.length, doc.blocks.length);
      }
      assert.ok(g1.horizontalAlignments.length > 0);
      assert.ok(g1.verticalAlignments.length > 0);
      assert.ok(g1.referenceHeight > 0 && g1.referenceWidth > 0);
      // No semantic leakage: spatial refs carry only geometry + provenance.
      for (const r of g1.refs.lines) {
        assert.deepEqual(Object.keys(r).sort(), ["blockIndex", "elementIndex", "frame", "id", "kind", "lineIndex"]);
      }
    }
  });
  it("preserves negative coordinates (receipt 3)", () => {
    const fixture = loadReceiptFixtures().find((f) => f.id === 3)!;
    const g = analyzeGeometry(normalizeDocument(fixture.ocrDocument));
    assert.ok(g.refs.blocks.some((r) => r.frame.y < 0));
    assert.ok(g.refs.lines.some((r) => r.frame.y < 0));
  });
});
