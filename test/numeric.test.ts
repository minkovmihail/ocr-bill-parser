import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { analyzeGeometry, analyzeNumeric, detectNumericCandidates, loadReceiptFixtures, normalizeDocument } from "../src/index.ts";
import type { OcrDocument } from "../src/types.ts";

type El = { text: string; x: number; y: number; width: number; height: number };

function docFromLines(lines: El[][]): OcrDocument {
  return normalizeDocument({
    blocks: [{
      frame: { x: 0, y: 0, width: 1000, height: 1000 }, text: "",
      lines: lines.map((elements, li) => ({
        frame: { x: 0, y: li * 30, width: 1000, height: 20 }, text: elements.map((e) => e.text).join(" "),
        elements: elements.map((e) => ({ frame: { x: e.x, y: e.y, width: e.width, height: e.height }, text: e.text })),
      })),
    }],
    text: "",
  });
}

const el = (text: string, x: number, y = 0, width = 40, height = 20): El => ({ text, x, y, width, height });

describe("atomic detection", () => {
  test("detects whole-token integers, decimals, and signs without parsing values", () => {
    const doc = docFromLines([[el("330", 0), el("-10.00", 60), el("75.00", 120)]]);
    const cands = detectNumericCandidates(doc);
    assert.deepEqual(cands.map((c) => c.text), ["330", "-10.00", "75.00"]);
    assert.equal(cands[1]!.completeness, "complete");
    assert.ok(cands[1]!.evidence.includes("leading_sign"));
    assert.ok(cands.every((c) => c.isWholeToken && c.frame.height === 20));
  });
  test("preserves leading/trailing separators and marks them incomplete", () => {
    const doc = docFromLines([[el(".00", 0), el("219.", 60)]]);
    const [a, b] = detectNumericCandidates(doc);
    assert.equal(a!.text, ".00"); assert.equal(a!.completeness, "incomplete");
    assert.ok(a!.evidence.includes("leading_separator"));
    assert.equal(b!.text, "219."); assert.equal(b!.completeness, "incomplete");
    assert.ok(b!.evidence.includes("trailing_separator"));
  });
  test("keeps separators generic: colon, slash, comma forms", () => {
    const doc = docFromLines([[el("7:05:53", 0), el("03/08/2023", 100), el("1,2", 220)]]);
    assert.deepEqual(detectNumericCandidates(doc).map((c) => c.text), ["7:05:53", "03/08/2023", "1,2"]);
  });
  test("extracts embedded substrings with char ranges and token-only boxes", () => {
    const doc = docFromLines([[el("69n0", 0), el("1n", 60), el("2.30=", 120)]]);
    const cands = detectNumericCandidates(doc);
    assert.deepEqual(cands.map((c) => [c.text, c.charRange]), [
      ["69", { start: 0, end: 2 }], ["0", { start: 3, end: 4 }],
      ["1", { start: 0, end: 1 }], ["2.30", { start: 0, end: 4 }],
    ]);
    assert.ok(cands.every((c) => !c.isWholeToken && c.ambiguous && c.evidence.includes("token_box_only")));
    assert.ok(cands[3]!.evidence.includes("adjacent_punctuation"));
  });
  test("does not correct OCR errors or include trailing percent", () => {
    const doc = docFromLines([[el("150.S3", 0), el("10.00%", 80)]]);
    const cands = detectNumericCandidates(doc);
    assert.deepEqual(cands.map((c) => c.text), ["150.", "3", "10.00"]);
    assert.equal(cands[2]!.charRange.end, 5);
  });
  test("hyphen after a letter is not a sign", () => {
    const doc = docFromLines([[el("BANGALORE-560", 0)]]);
    const [c] = detectNumericCandidates(doc);
    assert.equal(c!.text, "560");
    assert.ok(c!.evidence.includes("adjacent_punctuation"));
  });
  test("space-separated numbers in one token are distinct candidates", () => {
    const doc = docFromLines([[el("14.0 96.00", 0, 0, 100)]]);
    assert.deepEqual(detectNumericCandidates(doc).map((c) => c.text), ["14.0", "96.00"]);
  });
  test("text-only tokens yield no candidates", () => {
    assert.equal(detectNumericCandidates(docFromLines([[el("Name:", 0), el("Table", 60)]])).length, 0);
  });
});

describe("fragment hypotheses", () => {
  test("reconstructs a leading-separator split with an embedded separator", () => {
    const r = analyzeNumeric(docFromLines([[el("330", 0, 0, 69, 20), el(".00", 71, 0, 50, 20)]]));
    assert.equal(r.hypotheses.length, 1);
    assert.equal(r.hypotheses[0]!.reconstructedText, "330.00");
    assert.deepEqual(r.hypotheses[0]!.separator, { kind: "embedded", text: "." });
    assert.deepEqual(r.hypotheses[0]!.combinedFrame, { x: 0, y: 0, width: 121, height: 20 });
    assert.equal(r.ungroupedCandidates.length, 0);
  });
  test("complete+complete digit-only split keeps separator uncertain", () => {
    const r = analyzeNumeric(docFromLines([[el("3280", 0, 0, 121, 20), el("00", 123, 0, 69, 20)]]));
    assert.equal(r.hypotheses.length, 1);
    assert.equal(r.hypotheses[0]!.reconstructedText, "328000");
    assert.equal(r.hypotheses[0]!.separator.kind, "uncertain");
    assert.ok(r.hypotheses[0]!.ambiguous);
  });
  test("wide gap between distinct numbers yields no hypothesis", () => {
    const r = analyzeNumeric(docFromLines([[el("14.0", 0, 0, 44, 20), el("96.00", 90, 0, 58, 20)]]));
    assert.equal(r.hypotheses.length, 0);
    assert.equal(r.ungroupedCandidates.length, 2);
  });
  test("complete+complete with a separator in the second fragment is not grouped", () => {
    const r = analyzeNumeric(docFromLines([[el("1", 0, 0, 20, 20), el("13.00", 26, 0, 50, 20)]]));
    assert.equal(r.hypotheses.length, 0);
  });
  test("non-consecutive elements are not grouped", () => {
    const r = analyzeNumeric(docFromLines([[el("219.", 0, 0, 72, 20), el("item", 80, 0, 40, 20), el("40", 130, 0, 37, 20)]]));
    assert.equal(r.hypotheses.length, 0);
  });
  test("cross-line continuation requires a trailing-separator upper fragment", () => {
    const good = analyzeNumeric(docFromLines([[el("219.", 0, 0, 72, 20)], [el("40", 0, 25, 37, 20)]]));
    assert.equal(good.hypotheses.length, 1);
    assert.equal(good.hypotheses[0]!.reconstructedText, "219.40");
    const bad = analyzeNumeric(docFromLines([[el("219.85", 0, 0, 72, 20)], [el("40.00", 0, 25, 37, 20)]]));
    assert.equal(bad.hypotheses.length, 0);
  });
  test("chains overlapping hypotheses and records competing ids", () => {
    const r = analyzeNumeric(docFromLines([[el("12", 0, 0, 30, 20), el("34", 35, 0, 30, 20), el("56", 70, 0, 30, 20)]]));
    assert.equal(r.hypotheses.length, 3); // two pairs + one chain
    assert.ok(r.hypotheses.some((h) => h.reconstructedText === "123456"));
    assert.ok(r.hypotheses.some((h) => h.competingHypothesisIds.length > 0));
  });
  test("deterministic and does not mutate the document", () => {
    const doc = docFromLines([[el("330", 0, 0, 69, 20), el(".00", 71, 0, 50, 20)]]);
    const before = JSON.stringify(doc);
    const a = analyzeNumeric(doc);
    assert.deepEqual(a, analyzeNumeric(doc));
    assert.equal(JSON.stringify(doc), before);
  });
  test("accepts a precomputed geometry result", () => {
    const doc = docFromLines([[el("330", 0, 0, 69, 20), el(".00", 71, 0, 50, 20)]]);
    assert.equal(analyzeNumeric(doc, {}, analyzeGeometry(doc)).hypotheses.length, 1);
  });
});

describe("real fixtures — characterization", () => {
  const fixtures = loadReceiptFixtures();
  test("loads five receipts with expected candidate/hypothesis counts", () => {
    const counts = fixtures.map((f) => {
      const r = analyzeNumeric(normalizeDocument(f.ocrDocument));
      return [r.candidates.length, r.hypotheses.length, r.ungroupedCandidates.length];
    });
    assert.deepEqual(counts, [[19, 0, 19], [51, 3, 45], [26, 0, 26], [42, 0, 42], [73, 1, 71]]);
  });
  test("recovers the three known split pairs", () => {
    const texts = fixtures.map((f) =>
      analyzeNumeric(normalizeDocument(f.ocrDocument)).hypotheses.map((h) => h.reconstructedText));
    assert.ok(texts[1]!.includes("330.00") && texts[1]!.includes("328000"));
    assert.ok(texts[4]!.includes("219.40"));
  });
  test("every candidate is an exact substring with its token frame", () => {
    for (const f of fixtures) {
      const doc = normalizeDocument(f.ocrDocument);
      for (const c of detectNumericCandidates(doc)) {
        assert.equal(c.text, c.tokenText.slice(c.charRange.start, c.charRange.end));
        assert.deepEqual(c.frame, doc.tokens.find((t) => t.id === c.tokenId)!.frame);
        assert.equal(c.sourceIndex.blockIndex, doc.tokens.find((t) => t.id === c.tokenId)!.sourceIndex.blockIndex);
      }
    }
  });
  test("hypothesis fragments preserve original texts and concatenation", () => {
    for (const f of fixtures) {
      for (const h of analyzeNumeric(normalizeDocument(f.ocrDocument)).hypotheses) {
        assert.equal(h.reconstructedText, h.fragments.map((fr) => fr.text).join(""));
        assert.ok(h.fragments.length >= 2);
      }
    }
  });
});
