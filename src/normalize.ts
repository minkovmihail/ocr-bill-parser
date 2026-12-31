/**
 * Lossless normalization from the validated raw v1 input to the canonical
 * internal model.
 *
 * Guarantees:
 * - Every block, line, and element of the source document is represented.
 * - Original text is preserved verbatim at every hierarchy level
 *   (document, block, line, element). No correction, translation, or repair.
 * - Original frame values are copied unchanged (no scaling, clipping, rounding,
 *   or reinterpretation; coordinates are not assumed to be pixels).
 * - Source indices on every node identify the exact original position.
 * - Repeated text is preserved; nothing is deduplicated or merged.
 * - The source object is not mutated (the canonical model holds references to
 *   the original strings/numbers and keeps the raw document reachable).
 * - Internal ids are deterministic and derived from source position, never from
 *   OCR-provided ids (the current data has none).
 */

import { validateOcrDocument } from "./validate.ts";
import type {
  OcrBlock,
  OcrDocument,
  OcrFrame,
  OcrLine,
  OcrRawDocument,
  OcrRawFrame,
  OcrToken,
  ValidationIssue,
} from "./types.ts";

/** Thrown by {@link normalizeDocument} when the input fails validation. */
export class OcrValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[]) {
    super(
      `OCR document failed validation with ${issues.length} issue(s): ` +
        issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
    );
    this.name = "OcrValidationError";
    this.issues = issues;
  }
}

/**
 * Validates and normalizes an untrusted input value into the canonical model.
 * Throws {@link OcrValidationError} (carrying all validation issues) when the
 * input does not satisfy the v1 contract.
 */
export function normalizeDocument(input: unknown): OcrDocument {
  const outcome = validateOcrDocument(input);
  if (!outcome.ok) {
    throw new OcrValidationError(outcome.issues);
  }
  return buildCanonicalDocument(outcome.document);
}

function buildCanonicalDocument(raw: OcrRawDocument): OcrDocument {
  const blocks: OcrBlock[] = [];
  const lines: OcrLine[] = [];
  const tokens: OcrToken[] = [];

  raw.blocks.forEach((rawBlock, blockIndex) => {
    const blockLines: OcrLine[] = [];

    rawBlock.lines.forEach((rawLine, lineIndex) => {
      const lineTokens: OcrToken[] = [];

      rawLine.elements.forEach((rawElement, elementIndex) => {
        const token: OcrToken = {
          id: `b${blockIndex}-l${lineIndex}-e${elementIndex}`,
          text: rawElement.text,
          frame: copyFrame(rawElement.frame),
          sourceIndex: { blockIndex, lineIndex, elementIndex },
        };
        lineTokens.push(token);
        tokens.push(token);
      });

      const line: OcrLine = {
        id: `b${blockIndex}-l${lineIndex}`,
        text: rawLine.text,
        frame: copyFrame(rawLine.frame),
        tokens: lineTokens,
        sourceIndex: { blockIndex, lineIndex },
      };
      blockLines.push(line);
      lines.push(line);
    });

    const block: OcrBlock = {
      id: `b${blockIndex}`,
      text: rawBlock.text,
      frame: copyFrame(rawBlock.frame),
      lines: blockLines,
      sourceIndex: { blockIndex },
    };
    blocks.push(block);
  });

  return {
    text: raw.text,
    blocks,
    lines,
    tokens,
    coordinateSpace: { units: "unknown", origin: "unknown" },
    raw,
  };
}

/** Copies a frame's primitive values into a new object; values are unchanged. */
function copyFrame(frame: OcrRawFrame): OcrFrame {
  return { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
}
