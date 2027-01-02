/**
 * Public entry point for the Stage 2 data foundation:
 * fixture loading, input validation, and lossless normalization.
 */

export * from "./types.ts";
export { validateOcrDocument } from "./validate.ts";
export { normalizeDocument, OcrValidationError } from "./normalize.ts";
export { loadReceiptFixtures } from "./fixtures.ts";
export type { FixtureProvenance, ReceiptFixture } from "./fixtures.ts";
export * from "./geometry/index.ts";
export * from "./numeric/index.ts";
