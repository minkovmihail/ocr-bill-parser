/**
 * Validation tests for the v1 `{ blocks, text }` input contract.
 *
 * Contract rules under test (Stage 2 scope):
 * - structural presence and types of blocks/text, frame/lines/text, frame/elements/text, frame/text
 * - frame coordinates must be finite numbers; negative values are allowed
 * - property order is irrelevant
 * - parent/child frame containment is NOT checked (~1px overflows occur in the real data)
 * - extra unknown fields are accepted, not rejected, not repaired
 * - errors locate the offending field; the input is never mutated or repaired
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { loadReceiptFixtures } from "../src/fixtures.ts";
import { validateOcrDocument } from "../src/validate.ts";
import type { ValidationIssue } from "../src/types.ts";

interface FrameInput {
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  assert.ok(typeof value === "object" && value !== null, "expected an object");
  return value as Record<string, unknown>;
}

function frame(overrides: FrameInput = {}): Record<string, unknown> {
  const base: Record<string, unknown> = { x: 0, y: 0, width: 10, height: 10 };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete base[key];
    } else {
      base[key] = value;
    }
  }
  return base;
}

function element(overrides: { frame?: unknown; text?: unknown } = {}): Record<string, unknown> {
  return { frame: frame(), text: "word", ...overrides };
}

function line(overrides: { frame?: unknown; elements?: unknown; text?: unknown } = {}): Record<string, unknown> {
  return { frame: frame(), elements: [element()], text: "word", ...overrides };
}

function block(overrides: { frame?: unknown; lines?: unknown; text?: unknown } = {}): Record<string, unknown> {
  return { frame: frame(), lines: [line()], text: "word", ...overrides };
}

function document(input: Record<string, unknown> = {}): Record<string, unknown> {
  return { blocks: [block()], text: "word", ...input };
}

function issuesOf(input: unknown): readonly ValidationIssue[] {
  const outcome = validateOcrDocument(input);
  assert.equal(outcome.ok, false, "expected validation to fail");
  if (outcome.ok) return [];
  return outcome.issues;
}

function firstIssue(input: unknown): ValidationIssue {
  const issues = issuesOf(input);
  assert.ok(issues.length > 0);
  const first = issues[0];
  assert.ok(first !== undefined);
  return first;
}

describe("validateOcrDocument — valid input", () => {
  test("accepts all five real fixtures", () => {
    for (const fixture of loadReceiptFixtures()) {
      const outcome = validateOcrDocument(fixture.ocrDocument);
      assert.equal(outcome.ok, true, `receipt ${fixture.id}: ${JSON.stringify(outcome)}`);
    }
  });

  test("accepts the minimal empty document", () => {
    assert.equal(validateOcrDocument({ blocks: [], text: "" }).ok, true);
  });

  test("accepts negative coordinates", () => {
    const doc = document({ blocks: [block({ frame: frame({ x: -5, y: -1 }) })] });
    assert.equal(validateOcrDocument(doc).ok, true);
  });

  test("accepts slight parent/child frame overflows", () => {
    // Block frame smaller than its child line frame, mirroring the ~1px
    // overflows observed in the real data. Must not be rejected.
    const doc = document({
      blocks: [block({ frame: frame({ x: 0, y: 0, width: 10, height: 10 }), lines: [line({ frame: frame({ x: -1, y: -1, width: 12, height: 12 }) })] })],
    });
    assert.equal(validateOcrDocument(doc).ok, true);
  });

  test("does not depend on JSON property order", () => {
    const normalOrder = document({ blocks: [block({ frame: frame({ x: 1, y: 2, width: 3, height: 4 }) })] });
    // Same data, different key insertion order everywhere.
    const reordered = { text: "word", blocks: [{ text: "word", lines: [{ text: "word", elements: [{ text: "word", frame: { height: 4, width: 3, y: 2, x: 1 } }], frame: { height: 4, width: 3, y: 2, x: 1 } }], frame: { height: 4, width: 3, y: 2, x: 1 } }] };
    assert.equal(validateOcrDocument(normalOrder).ok, true);
    assert.equal(validateOcrDocument(reordered).ok, true);
  });

  test("accepts unknown extra fields without rejecting or removing them", () => {
    const doc = document({ confidence: 0.9, image: { width: 100 } });
    asRecord(asRecord(doc.blocks as unknown[])[0] as unknown).extra = true;
    const outcome = validateOcrDocument(doc);
    assert.equal(outcome.ok, true);
    if (outcome.ok) {
      assert.equal(asRecord(outcome.document.blocks[0] as unknown).extra, true);
      assert.equal(asRecord(outcome.document).confidence, 0.9);
    }
  });

  test("returns the original input object unchanged on success", () => {
    const doc = document();
    const outcome = validateOcrDocument(doc);
    assert.equal(outcome.ok, true);
    if (outcome.ok) {
      assert.strictEqual(outcome.document, doc);
    }
  });
});

describe("validateOcrDocument — invalid input", () => {
  test("rejects non-object roots with a root-located issue", () => {
    for (const bad of [null, [], "text", 42, undefined, true]) {
      const issues = issuesOf(bad);
      assert.equal(issues.length, 1);
      assert.equal(issues[0]?.path, "$");
      assert.equal(issues[0]?.code, "invalid_type");
    }
  });

  test("reports missing top-level fields by name", () => {
    assert.deepEqual(
      issuesOf({}).map((i) => i.path).sort(),
      ["$.blocks", "$.text"],
    );
    const missingBlocks = issuesOf({ text: "word" });
    assert.equal(missingBlocks.length, 1);
    assert.equal(missingBlocks[0]?.path, "$.blocks");
    assert.equal(missingBlocks[0]?.code, "missing_field");
  });

  test("rejects a non-array blocks field", () => {
    const issue = firstIssue(document({ blocks: "nope" }));
    assert.equal(issue.path, "$.blocks");
    assert.equal(issue.code, "invalid_type");
  });

  test("rejects malformed blocks with located paths", () => {
    // null block
    const nullBlock = firstIssue(document({ blocks: [null] }));
    assert.equal(nullBlock.path, "$.blocks[0]");
    assert.equal(nullBlock.code, "invalid_type");

    // missing frame / lines / text
    const missingFrame = firstIssue(document({ blocks: [block({ frame: undefined })] }));
    assert.equal(missingFrame.path, "$.blocks[0].frame");
    assert.equal(missingFrame.code, "missing_field");

    const missingLines = firstIssue(document({ blocks: [block({ lines: undefined })] }));
    assert.equal(missingLines.path, "$.blocks[0].lines");
    assert.equal(missingLines.code, "missing_field");

    const badText = firstIssue(document({ blocks: [block({ text: 42 })] }));
    assert.equal(badText.path, "$.blocks[0].text");
    assert.equal(badText.code, "invalid_type");
  });

  test("rejects malformed lines with located paths", () => {
    const missingElements = firstIssue(document({ blocks: [block({ lines: [line({ elements: undefined })] })] }));
    assert.equal(missingElements.path, "$.blocks[0].lines[0].elements");
    assert.equal(missingElements.code, "missing_field");

    const elementsNotArray = firstIssue(document({ blocks: [block({ lines: [line({ elements: {} })] })] }));
    assert.equal(elementsNotArray.path, "$.blocks[0].lines[0].elements");
    assert.equal(elementsNotArray.code, "invalid_type");

    const missingLineFrame = firstIssue(document({ blocks: [block({ lines: [line({ frame: undefined })] })] }));
    assert.equal(missingLineFrame.path, "$.blocks[0].lines[0].frame");
  });

  test("rejects malformed elements with located paths", () => {
    const missingFrame = firstIssue(document({ blocks: [block({ lines: [line({ elements: [element({ frame: undefined })] })] })] }));
    assert.equal(missingFrame.path, "$.blocks[0].lines[0].elements[0].frame");
    assert.equal(missingFrame.code, "missing_field");

    const missingText = firstIssue(document({ blocks: [block({ lines: [line({ elements: [element({ text: undefined })] })] })] }));
    assert.equal(missingText.path, "$.blocks[0].lines[0].elements[0].text");
    assert.equal(missingText.code, "missing_field");

    const badTextType = firstIssue(document({ blocks: [block({ lines: [line({ elements: [element({ text: null })] })] })] }));
    assert.equal(badTextType.path, "$.blocks[0].lines[0].elements[0].text");
    assert.equal(badTextType.code, "invalid_type");
  });

  test("rejects malformed frames with located paths", () => {
    const missingX = firstIssue(document({ blocks: [block({ frame: frame({ x: undefined }) })] }));
    assert.equal(missingX.path, "$.blocks[0].frame.x");
    assert.equal(missingX.code, "missing_field");

    const stringX = firstIssue(document({ blocks: [block({ frame: frame({ x: "42" }) })] }));
    assert.equal(stringX.path, "$.blocks[0].frame.x");
    assert.equal(stringX.code, "invalid_type");

    const nanY = firstIssue(document({ blocks: [block({ frame: frame({ y: Number.NaN }) })] }));
    assert.equal(nanY.path, "$.blocks[0].frame.y");
    assert.equal(nanY.code, "not_finite_number");

    const infiniteWidth = firstIssue(document({ blocks: [block({ frame: frame({ width: Number.POSITIVE_INFINITY }) })] }));
    assert.equal(infiniteWidth.path, "$.blocks[0].frame.width");
    assert.equal(infiniteWidth.code, "not_finite_number");

    const frameNotObject = firstIssue(document({ blocks: [block({ frame: "box" })] }));
    assert.equal(frameNotObject.path, "$.blocks[0].frame");
    assert.equal(frameNotObject.code, "invalid_type");
  });

  test("collects issues from every malformed sibling, not just the first", () => {
    const doc = document({
      blocks: [
        block({ frame: frame({ x: undefined }) }),
        block({ frame: frame({ y: "bad" }) }),
        block({ frame: frame({ height: Number.NaN }) }),
      ],
    });
    const issues = issuesOf(doc);
    const paths = issues.map((i) => i.path);
    assert.ok(paths.includes("$.blocks[0].frame.x"));
    assert.ok(paths.includes("$.blocks[1].frame.y"));
    assert.ok(paths.includes("$.blocks[2].frame.height"));
    assert.equal(new Set(paths).size, paths.length, "issue paths should be distinct");
  });

  test("never mutates or repairs the input", () => {
    const good = document();
    const goodBefore = JSON.stringify(good);
    validateOcrDocument(good);
    assert.equal(JSON.stringify(good), goodBefore);

    const bad = document({ blocks: [null, block({ frame: frame({ x: undefined }) })] });
    const badBefore = JSON.stringify(bad);
    validateOcrDocument(bad);
    assert.equal(JSON.stringify(bad), badBefore);
  });
});
