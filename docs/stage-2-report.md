# Stage 2 Report — Data Foundation

**Date:** 2026-12-31
**Stage scope:** TypeScript/ESM scaffolding, fixture extraction with provenance, input validation for the `{blocks, text}` contract, lossless normalization into the canonical model, and `node:test` test suite. No item/price/quantity detection, no row reconstruction, no output JSON (Stage 3+).

## 1. Goal

Build the data foundation so later stages consume a validated, canonical, provenance-preserving view of the real OCR data:

- Scaffold the project (ESM, strict TypeScript, zero build step).
- Extract the five real receipts from root `test-data.txt` at runtime (single source of truth; no duplicated fixture files).
- Validate the observed v1 input contract with located, non-repairing errors.
- Normalize losslessly into the canonical internal model (`OcrDocument`).
- Prove all of the above with tests, including dataset edge cases (negative coords, frame overflows, repeated text, split numeric fragments).

## 2. Files changed / created

| File | Purpose |
|---|---|
| `package.json` | ESM package; scripts `test` (`node --test test/*.test.ts`) and `typecheck` (`tsc --noEmit`); devDeps `typescript` + `@types/node` only. |
| `tsconfig.json` | `strict`, `nodenext`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `noEmit`. Node 26 executes `.ts` directly via native type stripping — no build step. |
| `src/types.ts` | Raw v1 contract types (`OcrRawDocument/Block/Line/Element/Frame`), validation types (`ValidationIssue`, `ValidationOutcome`), canonical model types (`OcrDocument`, `OcrBlock`, `OcrLine`, `OcrToken`, `CoordinateSpace`). |
| `src/validate.ts` | `validateOcrDocument(input: unknown)` — structural validation, collects all issues, never mutates or repairs input. |
| `src/normalize.ts` | `normalizeDocument(input: unknown)` — validates then builds the canonical model; throws `OcrValidationError` carrying every issue on failure. |
| `src/fixtures.ts` | `loadReceiptFixtures()` — parses root `test-data.txt` at runtime; exposes transcription, raw JSON text, parsed document, and 1-based line provenance per receipt. |
| `src/index.ts` | Public entry point re-exporting the above. |
| `test/fixtures.test.ts` | 8 tests: fixture loading, provenance line numbers, Stage 1 count lock-in, broken-file error behavior. |
| `test/validate.test.ts` | 16 tests: valid/invalid input, located paths, issue codes, non-mutation. |
| `test/normalize.test.ts` | 47 tests: losslessness per fixture, dataset edge cases, synthetic input, deep-frozen source. |

**Unchanged:** `test-data.txt` (md5 `887f6ba6f7071d8e689b31383161b444`, 139 lines — verified untouched; the loader only reads).

## 3. Scaffolding decisions

- **No build step.** Node v26.12.0 runs `.ts` files natively (type stripping), verified with a throwaway probe in `/tmp/opencode`. Imports use explicit `.ts` extensions; type-only imports use `import type`; `erasableSyntaxOnly` guarantees nothing non-erasable is ever written.
- **Minimal dependencies:** only `typescript` and `@types/node` (dev). Zero runtime dependencies.
- **Strictness:** `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`. `tsc --noEmit` is clean.

## 4. Validation contract (`src/validate.ts`)

Rules enforced (the observed v1 shape only — no unsupported requirements added):

- Document: `blocks` (array) + `text` (string).
- Block: `frame`, `lines` (array), `text` (string). Line: `frame`, `elements` (array), `text` (string). Element: `frame`, `text` (string).
- Frame: `x`, `y`, `width`, `height` must be finite numbers.

Deliberate non-rules (per confirmed decisions):

- Property order is irrelevant (fields looked up by name; tested with reordered JSON).
- Negative coordinates accepted (real data: receipt 3 block/line frames at `y = -1`).
- Parent/child frame containment **not** checked (real data has ~1px overflows in receipts 2–5).
- Unknown/extra fields accepted and preserved, never rejected or stripped.
- No requirements for confidence, rotation, polygons, image dimensions, or provider ids — the v1 data has none.

Error behavior: every problem is collected (validation continues across siblings) as `{path, code, message}` with JSONPath-like paths locating the field (e.g. `$.blocks[0].frame.x`); codes are `missing_field` / `invalid_type` / `not_finite_number`. On success the original input object is returned by reference — no copy, no repair.

## 5. Canonical model & normalization guarantees (`src/normalize.ts`)

`OcrDocument { text, blocks, lines (flattened), tokens (flattened), coordinateSpace, raw }`:

- **Hierarchy preserved:** blocks → lines → tokens, in source order; flattened collections are block-major traversals of the same objects (tested equal to nested traversal).
- **Text preserved verbatim** at all four levels (document, block, line, element); no correction, translation, or repair anywhere.
- **Frames copied value-for-value**; `coordinateSpace` is explicitly `{units: "unknown", origin: "unknown"}` — no units/origin assumption is baked in (decision #8).
- **Source indices** on every node (`blockIndex`, `lineIndex`, `elementIndex`); internal ids (`b0-l1-e2`) are deterministic and derived from source position, never from OCR-provided ids (none exist in the data).
- **No dedup, no merging, no row reconstruction.** Repeated text survives 1:1 (tested: R1 standalone `"1"` tokens at derived-from-raw positions; R2's seven `"1.000"` tokens).
- **Source object never mutated** (tested with deep-frozen fixtures; `doc.raw` is the identical reference).
- Invalid input throws `OcrValidationError` carrying the full issue list.

## 6. Fixture loading & provenance (`src/fixtures.ts`)

- `test-data.txt` is parsed **at runtime** — it remains the single source of truth; no fixture data is duplicated into the repo.
- Per receipt the loader exposes: `id`, `transcription` (verbatim, contextual reference only — never merged into structured data, decision #7), `ocrJsonText` (exact JSON text, fences removed), `ocrDocument` (parsed, untrusted `unknown`), and `provenance` with 1-based line numbers: header line, transcription first/last line, OCR-data header line, JSON line.
- Structure assumptions are encoded as regexes (`^RECEIPT (\d+):$`, `^RECEIPT (\d+) OCR DATA:$`) and backtick fences; any deviation (missing/duplicate headers, non-JSON, missing fence) throws a descriptive error naming the file and line. The known quirk — receipt 5's JSON line begins with a space after the opening backtick — is handled and asserted.
- Tests lock in the Stage 1 reconnaissance counts (R1 23/29/56, R2 29/53/112, R3 13/18/40, R4 35/46/65, R5 6/32/111 blocks/lines/elements) so any accidental dataset change is caught immediately.

## 7. Tests & results

**`npm test`: 71 tests, 71 pass, 0 fail** (fixtures 8, validate 16, normalize 47). **`npm run typecheck`: clean.**

Coverage highlights:

- All five fixtures load, validate, and normalize; provenance line numbers are verified against the real file content at assertion time.
- Losslessness per fixture: counts, text at every level, exact frame values, source indices, flattened-vs-nested equality, id determinism, raw reachability.
- Edge cases against real data: negative coords preserved (R3), repeated text preserved (R1/R2), transcription-only content does not leak into structured data (R3 `11.00`), split numeric fragments remain separate tokens (R2 `330`+`.00`, `3280`+`00`; R5 `219.`+`40`).
- Validator: located paths and codes for every field class, sibling-collection of all issues, non-mutation of valid and invalid input, property-order independence, extra-field tolerance.
- Loader: fails loudly on no headers, missing OCR header, invalid JSON, missing fence, duplicate headers.

## 8. Unresolved questions / observations

1. **Transcription-vs-OCR disagreements remain unreconciled by design** (R2 amounts 180/280 vs 160/260, R3 damaged amounts, R4 dropped row, R5 dropped quantities). Tests assert against the structured OCR JSON only, per decision #7. No action needed now; relevant when Stage 3+ decides whether human transcription may ever serve as corroborating evidence.
2. **`coordinateSpace` units/origin are formally unknown.** Nothing in the v1 data establishes pixel units or origin; the marker keeps this honest. If image metadata becomes available later, it can be filled in without touching the parser.
3. **Block order is not reading order** in any fixture (confirmed). Stage 3 geometry will need explicit ordering logic; the canonical model deliberately preserves source order rather than guessing.
4. **Fixture counts are locked as characterization, not specification.** If `test-data.txt` legitimately grows, the `EXPECTED_COUNTS` table in `test/fixtures.test.ts` must be updated deliberately.
5. No VCS in the repo yet — worth initializing git before Stage 3 so changes are reviewable per AGENTS.md workflow.

## 9. Recommended next stage

**Stage 3 — geometry layer:** reading-order reconstruction (lines within blocks, blocks within a document), row/column alignment detection from frames, and grouping candidates — still without interpreting numeric roles. The canonical model and validator from Stage 2 are the intended consumers; no changes to them should be needed unless Stage 3 reveals a gap (in which case, stop and raise it rather than silently extending).