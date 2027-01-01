import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadReceiptFixtures } from "../src/fixtures.ts";
import { normalizeDocument } from "../src/normalize.ts";
import {
  analyzeGeometry, axisOverlap, axisOverlapRatio, centerX, centerY,
  contains, findColumnGroups, findRowGroups, intersects, resolveGeometryConfig,
  unionFrame, verticalGap,
} from "../src/geometry/index.ts";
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
      // Row groups partition the lines exactly once.
      const grouped = g1.rowGroups.flatMap((r) => r.members.map((m) => m.id)).sort();
      assert.deepEqual(grouped, g1.refs.lines.map((r) => r.id).sort());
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
