/**
 * Validation for the v1 OCR input contract `{ blocks, text }`.
 *
 * Rules (confirmed Stage 2 scope):
 * - The document has `blocks` (array) and `text` (string).
 * - Each block has `frame`, `lines` (array), and `text` (string).
 * - Each line has `frame`, `elements` (array), and `text` (string).
 * - Each element has `frame` and `text` (string).
 * - Each frame has numeric `x`, `y`, `width`, `height` (finite numbers).
 *
 * Deliberate non-rules:
 * - Property order is irrelevant (fields are looked up by name).
 * - Negative coordinates are accepted; they occur in the real data (receipt 3).
 * - Parent/child frame containment is not checked; the real data contains
 *   ~1px overflows and frames must not be rejected for that.
 * - Unknown/extra fields are accepted and preserved (no repair, no rejection).
 * - No requirements are added for confidence, rotation, polygons, image
 *   dimensions, or OCR ids, because the v1 data has none of them.
 *
 * Validation never mutates and never repairs the input.
 */

import type {
  OcrRawDocument,
  ValidationIssue,
  ValidationIssueCode,
  ValidationOutcome,
} from "./types.ts";

const FRAME_KEYS = ["x", "y", "width", "height"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

class IssueCollector {
  readonly issues: ValidationIssue[] = [];

  add(path: string, code: ValidationIssueCode, message: string): void {
    this.issues.push({ path, code, message });
  }
}

/**
 * Validates an untrusted input value against the v1 contract.
 *
 * On success the returned `document` is the original input object (same
 * reference). On failure every detected problem is reported with a path that
 * locates it (e.g. `$.blocks[2].lines[0].elements[1].frame.y`); validation
 * continues across siblings so all problems in a document are collected.
 */
export function validateOcrDocument(input: unknown): ValidationOutcome {
  const collector = new IssueCollector();
  validateDocument(input, "$", collector);
  if (collector.issues.length > 0) {
    return { ok: false, issues: collector.issues };
  }
  // The structure has now been fully checked field by field; the cast marks the
  // single justified boundary where validated-unknown becomes the raw contract type.
  return { ok: true, document: input as OcrRawDocument };
}

function validateDocument(value: unknown, path: string, collector: IssueCollector): void {
  if (!isPlainObject(value)) {
    collector.add(path, "invalid_type", `expected an object with "blocks" and "text", got ${describeValue(value)}`);
    return;
  }
  validateRequiredArray(value["blocks"], `${path}.blocks`, collector, validateBlock);
  validateRequiredString(value["text"], `${path}.text`, collector);
}

function validateBlock(value: unknown, path: string, collector: IssueCollector): void {
  if (!isPlainObject(value)) {
    collector.add(path, "invalid_type", `expected a block object, got ${describeValue(value)}`);
    return;
  }
  validateFrame(value["frame"], `${path}.frame`, collector);
  validateRequiredArray(value["lines"], `${path}.lines`, collector, validateLine);
  validateRequiredString(value["text"], `${path}.text`, collector);
}

function validateLine(value: unknown, path: string, collector: IssueCollector): void {
  if (!isPlainObject(value)) {
    collector.add(path, "invalid_type", `expected a line object, got ${describeValue(value)}`);
    return;
  }
  validateFrame(value["frame"], `${path}.frame`, collector);
  validateRequiredArray(value["elements"], `${path}.elements`, collector, validateElement);
  validateRequiredString(value["text"], `${path}.text`, collector);
}

function validateElement(value: unknown, path: string, collector: IssueCollector): void {
  if (!isPlainObject(value)) {
    collector.add(path, "invalid_type", `expected an element object, got ${describeValue(value)}`);
    return;
  }
  validateFrame(value["frame"], `${path}.frame`, collector);
  validateRequiredString(value["text"], `${path}.text`, collector);
}

function validateFrame(value: unknown, path: string, collector: IssueCollector): void {
  if (value === undefined) {
    collector.add(path, "missing_field", `missing required field "frame"`);
    return;
  }
  if (!isPlainObject(value)) {
    collector.add(path, "invalid_type", `expected a frame object, got ${describeValue(value)}`);
    return;
  }
  for (const key of FRAME_KEYS) {
    const fieldValue = value[key];
    const fieldPath = `${path}.${key}`;
    if (fieldValue === undefined) {
      collector.add(fieldPath, "missing_field", `missing required field "${key}"`);
      continue;
    }
    if (typeof fieldValue !== "number") {
      collector.add(fieldPath, "invalid_type", `expected a number, got ${describeValue(fieldValue)}`);
      continue;
    }
    if (!Number.isFinite(fieldValue)) {
      collector.add(fieldPath, "not_finite_number", `expected a finite number, got ${String(fieldValue)}`);
    }
  }
}

function validateRequiredString(value: unknown, path: string, collector: IssueCollector): void {
  if (value === undefined) {
    collector.add(path, "missing_field", "missing required string field");
    return;
  }
  if (typeof value !== "string") {
    collector.add(path, "invalid_type", `expected a string, got ${describeValue(value)}`);
  }
}

function validateRequiredArray(
  value: unknown,
  path: string,
  collector: IssueCollector,
  validateChild: (value: unknown, path: string, collector: IssueCollector) => void,
): void {
  if (value === undefined) {
    collector.add(path, "missing_field", "missing required array field");
    return;
  }
  if (!Array.isArray(value)) {
    collector.add(path, "invalid_type", `expected an array, got ${describeValue(value)}`);
    return;
  }
  value.forEach((child, index) => {
    validateChild(child, `${path}[${index}]`, collector);
  });
}
