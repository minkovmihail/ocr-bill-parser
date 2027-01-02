# Stage 4 Report — Numeric Candidates & Fragment Hypotheses

## Goal

Detect atomic numeric candidates and generate fragment-reconstruction
hypotheses from normalized OCR (Stages 2–3 outputs), without assigning any
semantic role (price, quantity, total, tax, …). Geometry/text evidence only;
no image access, no language-specific keywords or currency assumptions.

## Changed files

- `src/numeric/types.ts` — candidate, fragment-ref, hypothesis, config, and
  result model; evidence/completeness codes.
- `src/numeric/config.ts` — `DEFAULT_NUMERIC_CONFIG` / `resolveNumericConfig`.
- `src/numeric/detect.ts` — atomic candidate detection (text only).
- `src/numeric/hypotheses.ts` — same-line and cross-line fragment hypotheses.
- `src/numeric/index.ts` — numeric-layer public API.
- `src/index.ts` — one line: re-export `./numeric/index.ts`.
- `test/numeric.test.ts` — unit + five-fixture characterization tests.

Unchanged: `test-data.txt`, `src/types.ts`, `src/normalize.ts`,
`src/validate.ts`, `src/fixtures.ts`, `src/geometry/**`, Stage 2/3 tests.
No commit made.

## Model / API

```ts
analyzeNumeric(doc: OcrDocument, overrides?: Partial<NumericConfig>,
               geometry?: GeometryResult): NumericResult
detectNumericCandidates(doc: OcrDocument): NumericCandidate[]
```

`NumericResult`: `candidates`, `hypotheses`, `ungroupedCandidates`,
`referenceHeight` (Stage 3 median), `config`.

- **Candidate**: stable id `${tokenId}#${start}-${end}`, exact substring
  `text`, `tokenId`/`tokenText`, `lineId`, copied `sourceIndex` and token
  `frame`, `charRange`, `isWholeToken`, `separatorTypes`, `completeness`
  (`complete` | `incomplete`), `ambiguous`, `evidence` codes.
- **Hypothesis**: stable id from fragment candidate ids, ordered
  `fragments` (full `FragmentRef`s preserving text/frame/char range/source
  index), `reconstructedText` (exact concatenation — no separator invented),
  `separator` (`embedded` with text, or `uncertain` with `""`; `none` is
  reserved), `combinedFrame` (union, `null` if any frame degenerate),
  per-link `measurements`, `evidence`, `ambiguous`, and
  `competingHypothesisIds` (hypotheses sharing a fragment).
- Overlapping hypotheses are allowed; pairs and ≥3-chains are both emitted.
- No numeric value is parsed, rounded, or normalized; raw strings only.
  No confidence scores — evidence codes only.

## Recognition rules (atomic detection)

- Digit groups (`\p{Nd}`) joined by single internal separators
  `. , : /`; optional leading sign `-`/`+` (not after a letter/digit) and
  optional leading/trailing separator, preserved verbatim.
- Leading/trailing separator ⇒ `completeness: "incomplete"`;
  `ambiguous` when edge separator, multiple separator types, or an adjacent
  letter/punctuation character (e.g. `1n`, `2.30=`, `BANGALORE-560`).
- Embedded substrings use the token frame only — no fabricated sub-token
  boxes. Space-separated numbers in one token are distinct candidates.
- OCR text is never corrected: `150.S3` → `150.` + `3`; `10.00%` → `10.00`.

## Grouping rules (fragment hypotheses)

All thresholds are fractions of pair heights/widths or the document median
line height (never absolute units); they gate hypotheses only, never
detection. Same-line links require: distinct tokens, consecutive source
elements, horizontal gap within height/width ratios (looser for incomplete
fragments: 0.6 height / 1.0 width; stricter for complete+complete:
0.3 / 0.5), vertical overlap ≥ 0.3, centre-Y difference ≤ 0.45 × min
height, height ratio ≥ 0.5, and second fragment ≥ 2 chars. Complete+complete
links additionally require both fragments digit-only (a separator-bearing
fragment is a self-contained number). Cross-line links require the upper
fragment to end in a separator, vertical gap ≤ 0.75 × reference height, and
horizontal overlap ≥ 0.3. Geometry evidence is recorded per link
(`same_row_group` from Stage 3 row groups when applicable).

## Per-receipt results (real fixtures)

| Receipt | Candidates | Hypotheses | Ungrouped |
|---------|------------:|-----------:|----------:|
| R1 | 19 | 0 | 19 |
| R2 | 51 | 3 | 45 |
| R3 | 26 | 0 | 26 |
| R4 | 42 | 0 | 42 |
| R5 | 73 | 1 | 71 |

Recovered splits: `330` + `.00` → `330.00` (R2), `3280` + `00` →
`328000` (separator uncertain, R2), `219.` + `40` → `219.40` (R5).
One cross-line hypothesis, `150.` + `258.00` → `150.258.00` (R2), is
flagged ambiguous with an uncertain separator and may be a false positive —
it is a hypothesis, not a claim. Distinct adjacent numbers (e.g. `14.0`
`96.00`, quantity + price pairs) produce no hypotheses.

## Ambiguity / provenance

Candidates are never dropped: those in no hypothesis appear in
`ungroupedCandidates`. Original fragments are preserved in every hypothesis
alongside `reconstructedText`. Input documents are not mutated (verified by
test). Stage 3 geometry is reused via `analyzeGeometry`, optionally
precomputed by the caller.

## False-positive / false-negative risks

- Complete+complete splits with a wide gap or a separator in either part are
  missed by design (conservative; separator-uncertain hypotheses are
  ambiguous, not asserted).
- Cross-line links depend on the trailing-separator signal; wrapped numbers
  without one are missed.
- Embedded substrings inside names (e.g. `560` in `BANGALORE-560`) are
  reported as candidates — later stages must disambiguate by geometry.
- Unicode digit detection (`\p{Nd}`) may catch non-ASCII digits in names.

## Verification

- `npm test`: 126 pass, 0 fail (105 pre-existing + 21 Stage 4).
- `npm run typecheck`: clean.
- Slice invariant verified on all fixtures: every candidate `text` equals
  `tokenText.slice(charRange.start, charRange.end)` with the token's frame.

## Unresolved decisions (for next stage)

1. Should the `150.258.00` cross-line hypothesis be treated as evidence or
   noise by role-assignment? (Recommendation: keep as low-evidence
   hypothesis; decide in Stage 5.)
2. Whether complete+complete digit-only splits should require an even
   tighter gap than 0.3 × height, given the `328000` case.
3. Whether `separator: "none"` should be used for digit-only pairs instead
   of `uncertain` (currently `uncertain` — safer, since a separator may
   have been lost by OCR).

No semantic classification was performed and no receipt images were
opened, decoded, previewed, or processed.
