/**
 * Normalization tests: the canonical model must be a lossless view of the real
 * fixtures — every block, line, and element represented; original text and frame
 * values preserved exactly; source indices correct; repeated text preserved;
 * the source object never mutated.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { loadReceiptFixtures, normalizeDocument, OcrValidationError } from "../src/index.ts";
import type { OcrDocument, OcrRawDocument, OcrToken } from "../src/types.ts";

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

describe("normalizeDocument — real fixtures", () => {
  const fixtures = loadReceiptFixtures();

  for (const fixture of fixtures) {
    describe(`receipt ${fixture.id}`, () => {
      const raw = fixture.ocrDocument as OcrRawDocument;
      const doc: OcrDocument = normalizeDocument(fixture.ocrDocument);

      test("represents every block, line, and element", () => {
        assert.equal(doc.blocks.length, raw.blocks.length);
        const rawLines = raw.blocks.reduce((sum, b) => sum + b.lines.length, 0);
        const rawElements = raw.blocks.reduce((sum, b) => sum + b.lines.reduce((s, l) => s + l.elements.length, 0), 0);
        assert.equal(doc.lines.length, rawLines);
        assert.equal(doc.tokens.length, rawElements);
        assert.equal(doc.tokens.length, doc.lines.reduce((sum, l) => sum + l.tokens.length, 0));
      });

      test("preserves original text at every hierarchy level", () => {
        assert.equal(doc.text, raw.text);
        raw.blocks.forEach((rawBlock, blockIndex) => {
          assert.equal(doc.blocks[blockIndex]?.text, rawBlock.text);
          rawBlock.lines.forEach((rawLine, lineIndex) => {
            assert.equal(doc.blocks[blockIndex]?.lines[lineIndex]?.text, rawLine.text);
            rawLine.elements.forEach((rawElement, elementIndex) => {
              assert.equal(doc.blocks[blockIndex]?.lines[lineIndex]?.tokens[elementIndex]?.text, rawElement.text);
            });
          });
        });
      });

      test("preserves original frame values exactly", () => {
        raw.blocks.forEach((rawBlock, blockIndex) => {
          const normalizedBlock = doc.blocks[blockIndex];
          assert.ok(normalizedBlock !== undefined);
          assert.deepEqual(
            { x: normalizedBlock.frame.x, y: normalizedBlock.frame.y, width: normalizedBlock.frame.width, height: normalizedBlock.frame.height },
            { x: rawBlock.frame.x, y: rawBlock.frame.y, width: rawBlock.frame.width, height: rawBlock.frame.height },
          );
          rawBlock.lines.forEach((rawLine, lineIndex) => {
            const normalizedLine = normalizedBlock.lines[lineIndex];
            assert.ok(normalizedLine !== undefined);
            assert.deepEqual(
              { x: normalizedLine.frame.x, y: normalizedLine.frame.y, width: normalizedLine.frame.width, height: normalizedLine.frame.height },
              { x: rawLine.frame.x, y: rawLine.frame.y, width: rawLine.frame.width, height: rawLine.frame.height },
            );
            rawLine.elements.forEach((rawElement, elementIndex) => {
              const token = normalizedLine.tokens[elementIndex];
              assert.ok(token !== undefined);
              assert.deepEqual(
                { x: token.frame.x, y: token.frame.y, width: token.frame.width, height: token.frame.height },
                { x: rawElement.frame.x, y: rawElement.frame.y, width: rawElement.frame.width, height: rawElement.frame.height },
              );
            });
          });
        });
      });

      test("source indices point to the correct original elements", () => {
        raw.blocks.forEach((rawBlock, blockIndex) => {
          assert.deepEqual(doc.blocks[blockIndex]?.sourceIndex, { blockIndex });
          rawBlock.lines.forEach((rawLine, lineIndex) => {
            assert.deepEqual(doc.blocks[blockIndex]?.lines[lineIndex]?.sourceIndex, { blockIndex, lineIndex });
            rawLine.elements.forEach((rawElement, elementIndex) => {
              const token = doc.blocks[blockIndex]?.lines[lineIndex]?.tokens[elementIndex];
              assert.ok(token !== undefined);
              assert.deepEqual(token.sourceIndex, { blockIndex, lineIndex, elementIndex });
              // The token must correspond to the raw element at the indexed position.
              assert.equal(token.text, rawLine.elements[elementIndex]?.text);
              assert.equal(token.frame.x, rawLine.elements[elementIndex]?.frame.x);
            });
          });
        });
      });

      test("flattened collections follow source order and match nested traversal", () => {
        const nestedTokens: OcrToken[] = [];
        const nestedLines = doc.blocks.flatMap((b) => b.lines.map((l) => l));
        for (const block of doc.blocks) {
          for (const line of block.lines) {
            for (const token of line.tokens) {
              nestedTokens.push(token);
            }
          }
        }
        assert.deepEqual(doc.tokens, nestedTokens);
        assert.deepEqual(doc.lines, nestedLines);
        // Every flattened token's id encodes its source position.
        for (const token of doc.tokens) {
          assert.equal(token.id, `b${token.sourceIndex.blockIndex}-l${token.sourceIndex.lineIndex}-e${token.sourceIndex.elementIndex}`);
        }
      });

      test("internal ids are deterministic and derived from source position", () => {
        const again = normalizeDocument(fixture.ocrDocument);
        assert.deepEqual(
          again.tokens.map((t) => t.id),
          doc.tokens.map((t) => t.id),
        );
        assert.deepEqual(
          again.blocks.map((b) => b.id),
          doc.blocks.map((b) => b.id),
        );
        assert.deepEqual(
          again.lines.map((l) => l.id),
          doc.lines.map((l) => l.id),
        );
      });

      test("keeps the raw input reachable and unchanged", () => {
        assert.strictEqual(doc.raw, fixture.ocrDocument);
      });

      test("marks coordinate space as unknown", () => {
        assert.deepEqual(doc.coordinateSpace, { units: "unknown", origin: "unknown" });
      });
    });
  }
});

describe("normalizeDocument — dataset edge cases", () => {
  const fixtures = loadReceiptFixtures();
  const byId = new Map(fixtures.map((f) => [f.id, f]));

  test("negative coordinates are preserved (receipt 3)", () => {
    const fixture = byId.get(3);
    assert.ok(fixture !== undefined);
    const raw = fixture.ocrDocument as OcrRawDocument;
    const doc = normalizeDocument(fixture.ocrDocument);

    // The raw first block/line frames carry y = -1 (Stage 1 finding).
    assert.ok(raw.blocks.some((b) => b.frame.y < 0));
    assert.ok(raw.blocks[0]?.lines[0] !== undefined);
    assert.ok(raw.blocks[0].lines[0].frame.y < 0);

    // The normalized model must carry the same negative values, unclipped.
    assert.ok(doc.blocks[0] !== undefined);
    assert.ok(doc.blocks[0].frame.y < 0);
    assert.equal(doc.blocks[0].frame.y, raw.blocks[0].frame.y);
    assert.equal(doc.blocks[0].lines[0]?.frame.y, raw.blocks[0].lines[0].frame.y);
  });

  test("repeated text is preserved, not deduplicated (receipts 1 and 2)", () => {
    const r1 = byId.get(1);
    const r2 = byId.get(2);
    assert.ok(r1 !== undefined && r2 !== undefined);

    // Receipt 1: the OCR kept exactly two standalone "1" quantity elements
    // (the transcription shows six; the structured data must not be topped up).
    // Expected positions are derived from the raw document, not hardcoded.
    const r1Raw = r1.ocrDocument as OcrRawDocument;
    const r1Doc = normalizeDocument(r1.ocrDocument);
    const expectedOnes: { blockIndex: number; lineIndex: number; elementIndex: number }[] = [];
    r1Raw.blocks.forEach((b, blockIndex) =>
      b.lines.forEach((l, lineIndex) =>
        l.elements.forEach((e, elementIndex) => {
          if (e.text === "1") expectedOnes.push({ blockIndex, lineIndex, elementIndex });
        }),
      ),
    );
    assert.equal(expectedOnes.length, 2);
    const r1Ones = r1Doc.tokens.filter((t) => t.text === "1");
    assert.equal(r1Ones.length, 2);
    assert.deepEqual(r1Ones.map((t) => t.sourceIndex), expectedOnes);

    // Receipt 2: repeated "1.000" quantity tokens survive normalization 1:1.
    const r2Raw = r2.ocrDocument as OcrRawDocument;
    const r2Doc = normalizeDocument(r2.ocrDocument);
    const rawCount = r2Raw.blocks.reduce(
      (sum, b) => sum + b.lines.reduce((s, l) => s + l.elements.filter((e) => e.text === "1.000").length, 0),
      0,
    );
    const docCount = r2Doc.tokens.filter((t) => t.text === "1.000").length;
    assert.ok(rawCount >= 2);
    assert.equal(docCount, rawCount);
  });

  test("transcription-only content does not leak into the structured data (receipt 3)", () => {
    const r3 = byId.get(3);
    assert.ok(r3 !== undefined);
    const doc = normalizeDocument(r3.ocrDocument);
    assert.ok(r3.transcription.includes("11.00"));
    assert.ok(!doc.tokens.some((t) => t.text === "11.00"));
  });

  test("split numeric fragments remain separate tokens (receipts 2 and 5)", () => {
    // Receipt 2: "330" + ".00" and "3280" + "00" are distinct elements.
    const r2 = byId.get(2);
    assert.ok(r2 !== undefined);
    const r2Doc = normalizeDocument(r2.ocrDocument);
    const r2Texts = r2Doc.tokens.map((t) => t.text);
    assert.ok(r2Texts.includes("330"));
    assert.ok(r2Texts.includes(".00"));
    assert.ok(r2Texts.includes("3280"));
    assert.ok(r2Texts.includes("00"));

    // Receipt 5: the bill total appears split as "219." + "40" on one line.
    const r5 = byId.get(5);
    assert.ok(r5 !== undefined);
    const r5Doc = normalizeDocument(r5.ocrDocument);
    const splitLine = r5Doc.lines.find(
      (l) => l.tokens.some((t) => t.text === "219.") && l.tokens.some((t) => t.text === "40"),
    );
    assert.ok(splitLine !== undefined, "expected a line containing both split fragments");
  });
});

describe("normalizeDocument — synthetic input", () => {
  test("normalizes the minimal empty document", () => {
    const doc = normalizeDocument({ blocks: [], text: "" });
    assert.deepEqual(doc.blocks, []);
    assert.deepEqual(doc.lines, []);
    assert.deepEqual(doc.tokens, []);
    assert.equal(doc.text, "");
  });

  test("throws OcrValidationError carrying all issues for invalid input", () => {
    try {
      normalizeDocument({ blocks: [null], text: 42 });
      assert.fail("expected OcrValidationError");
    } catch (error) {
      assert.ok(error instanceof OcrValidationError);
      const paths = error.issues.map((i) => i.path);
      assert.ok(paths.includes("$.blocks[0]"));
      assert.ok(paths.includes("$.text"));
    }
  });

  test("does not mutate a deep-frozen source object", () => {
    const fixtures = loadReceiptFixtures();
    for (const fixture of fixtures) {
      const frozen = deepFreeze(fixture.ocrDocument);
      const before = JSON.stringify(frozen);
      const doc = normalizeDocument(frozen);
      assert.equal(JSON.stringify(frozen), before);
      assert.strictEqual(doc.raw, frozen);
    }
  });
});
