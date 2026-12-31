/**
 * Fixture loading for the real OCR receipts in the root `test-data.txt`.
 *
 * File format (verified against the actual file, see docs/dataset-reconnaissance.md §3.1):
 * - A header line `RECEIPT N:` introduces a receipt.
 * - The human-readable transcription follows, wrapped in backticks across
 *   multiple lines (first line begins with a backtick, last non-blank line ends
 *   with one).
 * - A header line `RECEIPT N OCR DATA:` introduces the structured OCR JSON,
 *   which occupies the single line immediately below it, wrapped in backticks
 *   (receipt 5's JSON line has a space between the opening backtick and the JSON).
 * - Receipts are separated by lone `*****` lines (ignored here).
 *
 * The loader reads `test-data.txt` as-is and never modifies it. The transcription
 * is exposed as contextual reference only; it is never converted into OCR tokens
 * or used to fill gaps in the structured data (confirmed decision #7).
 *
 * Any deviation from the expected structure throws with a descriptive error
 * rather than guessing.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RECEIPT_HEADER_RE = /^RECEIPT (\d+):$/;
const OCR_DATA_HEADER_RE = /^RECEIPT (\d+) OCR DATA:$/;

/** Where a fixture came from inside `test-data.txt` (1-based line numbers). */
export interface FixtureProvenance {
  readonly receiptId: number;
  /** Absolute path of the source file the fixture was loaded from. */
  readonly sourceFile: string;
  /** Line of the `RECEIPT N:` header. */
  readonly headerLine: number;
  /** First line of the backtick-wrapped transcription. */
  readonly transcriptionFirstLine: number;
  /** Last line of the backtick-wrapped transcription. */
  readonly transcriptionLastLine: number;
  /** Line of the `RECEIPT N OCR DATA:` header. */
  readonly ocrDataHeaderLine: number;
  /** Line holding the structured OCR JSON. */
  readonly ocrJsonLine: number;
}

/** One independently accessible receipt fixture. */
export interface ReceiptFixture {
  readonly id: number;
  readonly provenance: FixtureProvenance;
  /** Human-readable transcription, verbatim (contextual reference only). */
  readonly transcription: string;
  /** Exact structured OCR JSON text as it appears in the source file (fences removed). */
  readonly ocrJsonText: string;
  /** Parsed structured OCR document. Untrusted (`unknown`) until validated. */
  readonly ocrDocument: unknown;
}

function defaultFixturePath(): string {
  // src/fixtures.ts -> repository root (one level up from src/)
  return fileURLToPath(new URL("../test-data.txt", import.meta.url));
}

/**
 * Loads the receipt fixtures from `test-data.txt` (default: the root file).
 * Returns fixtures in ascending receipt-id order.
 */
export function loadReceiptFixtures(filePath: string = defaultFixturePath()): readonly ReceiptFixture[] {
  const content = readFileSync(filePath, "utf8");
  const lines = content.split("\n");
  // A trailing newline produces one empty final element; drop it so provenance
  // line numbers stay 1-based and exact.
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const transcriptionHeaders = new Map<number, number>(); // receiptId -> 0-based line index
  const ocrHeaders = new Map<number, number>();
  lines.forEach((line, index) => {
    const match = RECEIPT_HEADER_RE.exec(line);
    if (match !== null) {
      const id = Number(match[1]);
      if (transcriptionHeaders.has(id)) {
        throw new Error(`duplicate "RECEIPT ${id}:" header at line ${index + 1} in ${filePath}`);
      }
      transcriptionHeaders.set(id, index);
      return;
    }
    const ocrMatch = OCR_DATA_HEADER_RE.exec(line);
    if (ocrMatch !== null) {
      const id = Number(ocrMatch[1]);
      if (ocrHeaders.has(id)) {
        throw new Error(`duplicate "RECEIPT ${id} OCR DATA:" header at line ${index + 1} in ${filePath}`);
      }
      ocrHeaders.set(id, index);
    }
  });

  const ids = [...transcriptionHeaders.keys()].sort((a, b) => a - b);
  if (ids.length === 0) {
    throw new Error(`no "RECEIPT N:" headers found in ${filePath}`);
  }
  return ids.map((id) => {
    const headerIndex = transcriptionHeaders.get(id);
    const ocrHeaderIndex = ocrHeaders.get(id);
    if (headerIndex === undefined) {
      throw new Error(`missing "RECEIPT ${id}:" header in ${filePath}`); // unreachable: ids come from the map
    }
    if (ocrHeaderIndex === undefined) {
      throw new Error(`missing "RECEIPT ${id} OCR DATA:" header in ${filePath}`);
    }
    if (ocrHeaderIndex <= headerIndex) {
      throw new Error(`"RECEIPT ${id} OCR DATA:" header must follow its "RECEIPT ${id}:" header in ${filePath}`);
    }
    return loadReceipt(lines, id, headerIndex, ocrHeaderIndex, filePath);
  });
}

function loadReceipt(
  lines: readonly string[],
  id: number,
  headerIndex: number,
  ocrHeaderIndex: number,
  filePath: string,
): ReceiptFixture {
  const { text: transcription, lastLineIndex } = extractTranscription(lines, id, headerIndex, ocrHeaderIndex, filePath);
  const { text: ocrJsonText, document: ocrDocument } = extractOcrJson(lines, id, ocrHeaderIndex, filePath);

  return {
    id,
    provenance: {
      receiptId: id,
      sourceFile: filePath,
      headerLine: headerIndex + 1,
      transcriptionFirstLine: headerIndex + 2,
      transcriptionLastLine: lastLineIndex + 1,
      ocrDataHeaderLine: ocrHeaderIndex + 1,
      ocrJsonLine: ocrHeaderIndex + 2,
    },
    transcription,
    ocrJsonText,
    ocrDocument,
  };
}

interface TranscriptionExtraction {
  readonly text: string;
  /** 0-based index of the transcription's last line. */
  readonly lastLineIndex: number;
}

function extractTranscription(
  lines: readonly string[],
  id: number,
  headerIndex: number,
  ocrHeaderIndex: number,
  filePath: string,
): TranscriptionExtraction {
  // The transcription region is everything between the two header lines, with
  // trailing blank lines trimmed. It must be backtick-wrapped: the first line
  // begins with a backtick and the last (non-blank) line ends with one.
  let last = ocrHeaderIndex - 1;
  while (last > headerIndex && lines[last] === "") {
    last--;
  }
  if (last <= headerIndex) {
    throw new Error(`empty transcription region for RECEIPT ${id} in ${filePath}`);
  }
  const firstLine = lines[headerIndex + 1];
  const finalLine = lines[last];
  if (firstLine === undefined || !firstLine.startsWith("`")) {
    throw new Error(
      `expected backtick-wrapped transcription for RECEIPT ${id}; line ${headerIndex + 2} does not start with a backtick in ${filePath}`,
    );
  }
  if (finalLine === undefined || !finalLine.endsWith("`")) {
    throw new Error(
      `expected backtick-wrapped transcription for RECEIPT ${id}; line ${last + 1} does not end with a backtick in ${filePath}`,
    );
  }
  const region = lines.slice(headerIndex + 1, last + 1);
  const opening = region[0];
  const closing = region[region.length - 1];
  if (opening === undefined || closing === undefined) {
    throw new Error(`empty transcription region for RECEIPT ${id} in ${filePath}`); // unreachable given the checks above
  }
  region[0] = opening.slice(1); // remove opening fence
  region[region.length - 1] = closing.slice(0, -1); // remove closing fence
  return { text: region.join("\n"), lastLineIndex: last };
}

function extractOcrJson(
  lines: readonly string[],
  id: number,
  ocrHeaderIndex: number,
  filePath: string,
): { text: string; document: unknown } {
  const jsonLineIndex = ocrHeaderIndex + 1;
  const line = jsonLineIndex < lines.length ? lines[jsonLineIndex] : undefined;
  if (line === undefined || !line.startsWith("`") || !line.endsWith("`") || line.length < 2) {
    throw new Error(
      `expected backtick-wrapped OCR JSON for RECEIPT ${id} at line ${jsonLineIndex + 1} in ${filePath}`,
    );
  }
  const text = line.slice(1, -1);
  try {
    const document: unknown = JSON.parse(text);
    return { text, document };
  } catch (cause) {
    throw new Error(
      `OCR JSON for RECEIPT ${id} at line ${jsonLineIndex + 1} in ${filePath} is not valid JSON: ${String(cause)}`,
    );
  }
}
