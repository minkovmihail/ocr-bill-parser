/**
 * Fixture loading tests against the real root `test-data.txt`.
 *
 * The expected block/line/element counts are characterization values recorded
 * during Stage 1 reconnaissance (docs/dataset-reconnaissance.md §5): they lock
 * the current contents of the dataset so any accidental change is detected.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadReceiptFixtures } from "../src/fixtures.ts";
import { validateOcrDocument } from "../src/validate.ts";
import type { OcrRawDocument } from "../src/types.ts";

const EXPECTED_COUNTS: Record<number, { blocks: number; lines: number; elements: number }> = {
  1: { blocks: 23, lines: 29, elements: 56 },
  2: { blocks: 29, lines: 53, elements: 112 },
  3: { blocks: 13, lines: 18, elements: 40 },
  4: { blocks: 35, lines: 46, elements: 65 },
  5: { blocks: 6, lines: 32, elements: 111 },
};

function countRawDocument(document: unknown): { blocks: number; lines: number; elements: number } {
  const outcome = validateOcrDocument(document);
  assert.equal(outcome.ok, true, "fixture document must pass validation");
  if (!outcome.ok) return { blocks: -1, lines: -1, elements: -1 };
  const raw: OcrRawDocument = outcome.document;
  let lines = 0;
  let elements = 0;
  for (const block of raw.blocks) {
    lines += block.lines.length;
    for (const line of block.lines) {
      elements += line.elements.length;
    }
  }
  return { blocks: raw.blocks.length, lines, elements };
}

describe("loadReceiptFixtures", () => {
  test("loads exactly the five real receipts, in id order", () => {
    const fixtures = loadReceiptFixtures();
    assert.equal(fixtures.length, 5);
    assert.deepEqual(fixtures.map((f) => f.id), [1, 2, 3, 4, 5]);
  });

  test("provenance line numbers point at the real file content", () => {
    const fixtures = loadReceiptFixtures();
    const first = fixtures[0];
    assert.ok(first !== undefined);
    const sourceLines = readFileSync(first.provenance.sourceFile, "utf8").split("\n");

    for (const fixture of fixtures) {
      const p = fixture.provenance;
      assert.equal(p.receiptId, fixture.id);
      assert.equal(p.sourceFile.endsWith("test-data.txt"), true);

      // 1-based provenance line numbers must locate the expected content.
      assert.equal(sourceLines[p.headerLine - 1], `RECEIPT ${fixture.id}:`);
      assert.equal(sourceLines[p.ocrDataHeaderLine - 1], `RECEIPT ${fixture.id} OCR DATA:`);
      assert.ok(sourceLines[p.ocrJsonLine - 1]?.startsWith("`"));
      assert.ok(sourceLines[p.transcriptionFirstLine - 1]?.startsWith("`"));
      assert.ok(sourceLines[p.transcriptionLastLine - 1]?.endsWith("`"));

      // Ordering: transcription header < transcription < OCR header < JSON line.
      assert.ok(p.headerLine < p.transcriptionFirstLine);
      assert.ok(p.transcriptionFirstLine <= p.transcriptionLastLine);
      assert.ok(p.transcriptionLastLine < p.ocrDataHeaderLine);
      assert.equal(p.ocrJsonLine, p.ocrDataHeaderLine + 1);
    }
  });

  test("structured OCR documents match the Stage 1 reconnaissance counts", () => {
    const fixtures = loadReceiptFixtures();
    for (const fixture of fixtures) {
      const expected = EXPECTED_COUNTS[fixture.id];
      assert.ok(expected !== undefined, `unexpected receipt id ${fixture.id}`);
      assert.deepEqual(countRawDocument(fixture.ocrDocument), expected, `receipt ${fixture.id} counts`);
    }
  });

  test("all five structured OCR documents pass validation", () => {
    for (const fixture of loadReceiptFixtures()) {
      const outcome = validateOcrDocument(fixture.ocrDocument);
      assert.equal(outcome.ok, true, `receipt ${fixture.id} failed validation`);
    }
  });

  test("every fixture exposes both representations independently", () => {
    const fixtures = loadReceiptFixtures();
    for (const fixture of fixtures) {
      assert.ok(fixture.transcription.length > 0);
      assert.ok(fixture.ocrJsonText.length > 0);
      assert.equal(typeof fixture.ocrDocument, "object");
      // The JSON text must round-trip to the parsed document (nothing rewritten).
      assert.deepEqual(JSON.parse(fixture.ocrJsonText), fixture.ocrDocument);
    }
  });

  test("receipt 5 JSON line carries a space after the opening backtick and still parses", () => {
    const fixture = loadReceiptFixtures().find((f) => f.id === 5);
    assert.ok(fixture !== undefined);
    // The source line is "` {\"blocks\"..."; after fence removal the text begins with a space.
    assert.ok(fixture.ocrJsonText.startsWith(" "));
    assert.deepEqual(countRawDocument(fixture.ocrDocument), EXPECTED_COUNTS[5]);
  });

  test("transcriptions are preserved verbatim and are not merged into the structured data", () => {
    const fixtures = loadReceiptFixtures();

    const r1 = fixtures.find((f) => f.id === 1);
    assert.ok(r1 !== undefined);
    assert.ok(r1.transcription.startsWith("Name:"));
    assert.ok(r1.transcription.endsWith("75.00"));

    // Receipt 3: the transcription contains a change line "11.00" that the
    // structured OCR JSON dropped entirely (Stage 1 finding). The loader must
    // not paper over that gap: the string exists only in the transcription.
    const r3 = fixtures.find((f) => f.id === 3);
    assert.ok(r3 !== undefined);
    assert.ok(r3.transcription.includes("11.00"));
    assert.ok(!r3.ocrJsonText.includes("11.00"));

    // Receipt 3: Cyrillic transcription vs Latin-approximation OCR text must
    // coexist as separate representations, not be reconciled.
    assert.ok(r3.transcription.includes("Лазаня"));
    assert.ok(r3.ocrJsonText.includes("lasana"));
    assert.notEqual(r3.transcription, r3.ocrJsonText);
  });

  test("the loader fails loudly on structurally broken files", () => {
    const dir = mkdtempSync(join(tmpdir(), "ocr-fixtures-"));

    // No receipt headers at all.
    const noHeaders = join(dir, "no-headers.txt");
    writeFileSync(noHeaders, "just some text\n");
    assert.throws(() => loadReceiptFixtures(noHeaders), /no "RECEIPT N:" headers found/);

    // Transcription header present but OCR data header missing.
    const missingOcr = join(dir, "missing-ocr.txt");
    writeFileSync(missingOcr, "RECEIPT 1:\n`hello`\n");
    assert.throws(() => loadReceiptFixtures(missingOcr), /missing "RECEIPT 1 OCR DATA:" header/);

    // OCR data header present but the JSON line is not valid JSON.
    const badJson = join(dir, "bad-json.txt");
    writeFileSync(badJson, "RECEIPT 1:\n`hello`\n\nRECEIPT 1 OCR DATA:\n`{not json`\n");
    assert.throws(() => loadReceiptFixtures(badJson), /is not valid JSON/);

    // Transcription not backtick-wrapped.
    const noFence = join(dir, "no-fence.txt");
    writeFileSync(noFence, "RECEIPT 1:\nhello\n\nRECEIPT 1 OCR DATA:\n`{\"blocks\":[],\"text\":\"\"}`\n");
    assert.throws(() => loadReceiptFixtures(noFence), /does not start with a backtick/);

    // Duplicate receipt header.
    const duplicate = join(dir, "duplicate.txt");
    writeFileSync(duplicate, "RECEIPT 1:\n`a`\n\nRECEIPT 1:\n`b`\n");
    assert.throws(() => loadReceiptFixtures(duplicate), /duplicate "RECEIPT 1:" header/);
  });
});
