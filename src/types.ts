/**
 * Type definitions for the v1 OCR input contract and the canonical internal model.
 *
 * Coordinate contract (confirmed decision #8): original coordinate values are
 * preserved without scaling, clipping, rounding, or reinterpretation. Units and
 * origin are not assumed; see {@link CoordinateSpace}.
 */

// ---------------------------------------------------------------------------
// Raw input shape — the v1 contract: `{ blocks, text }`
//
// These types describe the shape *after* validation. The validation boundary
// accepts `unknown` (see `validateOcrDocument`) and never mutates or repairs
// the input.
// ---------------------------------------------------------------------------

/** A frame exactly as provided by the OCR provider. Values are preserved as-is. */
export interface OcrRawFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Minimal recognized text unit produced by the OCR provider. */
export interface OcrRawElement {
  frame: OcrRawFrame;
  text: string;
}

/** A text line grouping one or more elements. */
export interface OcrRawLine {
  frame: OcrRawFrame;
  elements: OcrRawElement[];
  text: string;
}

/** A block grouping one or more lines. Block order is not necessarily reading order. */
export interface OcrRawBlock {
  frame: OcrRawFrame;
  lines: OcrRawLine[];
  text: string;
}

/** Top-level OCR document: `{ blocks, text }`. */
export interface OcrRawDocument {
  blocks: OcrRawBlock[];
  text: string;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Stable machine-readable category of a validation problem. */
export type ValidationIssueCode = "missing_field" | "invalid_type" | "not_finite_number";

/**
 * A single validation problem. `path` locates the offending field using a
 * JSONPath-like notation: `"$"` for the document root, `"$" + ".blocks[0].frame.x"`
 * for a frame coordinate.
 */
export interface ValidationIssue {
  readonly path: string;
  readonly code: ValidationIssueCode;
  readonly message: string;
}

/**
 * Result of validating an untrusted input value. On success, `document` is the
 * original input object (same reference; nothing is copied or repaired).
 */
export type ValidationOutcome =
  | { readonly ok: true; readonly document: OcrRawDocument }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

// ---------------------------------------------------------------------------
// Canonical internal model
//
// Built by `normalizeDocument` from validated input. Every node carries its
// source position so any derived entity can be mapped back to the original OCR
// structure. Frames hold the original coordinate values unchanged.
// ---------------------------------------------------------------------------

/**
 * Bounding box in the provider's coordinate space. Values are never modified
 * by this library: no scaling, clipping, rounding, or unit reinterpretation.
 */
export interface OcrFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Source position of a block within the raw document. */
export interface BlockSourceIndex {
  readonly blockIndex: number;
}

/** Source position of a line within the raw document. */
export interface LineSourceIndex {
  readonly blockIndex: number;
  readonly lineIndex: number;
}

/** Source position of an element (token) within the raw document. */
export interface ElementSourceIndex {
  readonly blockIndex: number;
  readonly lineIndex: number;
  readonly elementIndex: number;
}

/**
 * A flattened recognized text element (token). `id` is deterministic and derived
 * from source position (`b<blockIndex>-l<lineIndex>-e<elementIndex>`); it does
 * not come from the OCR provider (none exist in the current data).
 */
export interface OcrToken {
  readonly id: string;
  /** Original element text, preserved verbatim (no correction or translation). */
  readonly text: string;
  /** Original frame values, unchanged. */
  readonly frame: OcrFrame;
  readonly sourceIndex: ElementSourceIndex;
}

/**
 * A normalized line. `text` is the original line text; `tokens` are the
 * original elements in source order (duplicates are preserved).
 */
export interface OcrLine {
  readonly id: string;
  readonly text: string;
  readonly frame: OcrFrame;
  readonly tokens: readonly OcrToken[];
  readonly sourceIndex: LineSourceIndex;
}

/**
 * A normalized block. `text` is the original block text; `lines` are the
 * original lines in source order.
 */
export interface OcrBlock {
  readonly id: string;
  readonly text: string;
  readonly frame: OcrFrame;
  readonly lines: readonly OcrLine[];
  readonly sourceIndex: BlockSourceIndex;
}

/**
 * Explicit marker that coordinate semantics are not assumed. Units and origin
 * remain unknown until the provider/image metadata is confirmed (decision #8).
 */
export interface CoordinateSpace {
  readonly units: "unknown";
  readonly origin: "unknown";
}

/**
 * Canonical internal representation of one OCR document.
 *
 * The original hierarchy is preserved (`blocks` → `lines` → `tokens`), with
 * flattened `lines` and `tokens` collections (source order) for geometric
 * processing. `raw` holds the original validated input object unchanged, so the
 * exact source data remains available for debugging and future investigation.
 */
export interface OcrDocument {
  /** Original top-level rollup text, verbatim. */
  readonly text: string;
  readonly blocks: readonly OcrBlock[];
  /** Flattened lines in source order (block order, then line order). */
  readonly lines: readonly OcrLine[];
  /** Flattened tokens in source order (block, line, then element order). */
  readonly tokens: readonly OcrToken[];
  readonly coordinateSpace: CoordinateSpace;
  /** The original input object, unmodified. */
  readonly raw: OcrRawDocument;
}
