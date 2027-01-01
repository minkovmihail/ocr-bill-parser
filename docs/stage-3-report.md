# Stage 3 Report — Geometry Reconstruction

**Date:** 2026-12-31
**Stage scope:** Geometry-only spatial analysis of the Stage 2 canonical model: measurements, alignment candidates, candidate rows/columns, multiline groups, and reading-order hypotheses. No item/price/quantity detection, no numeric role classification, no final parser output, no visualizer, no image access.

## 1. Files created or modified

| File | Purpose |
|---|---|
| `src/geometry/types.ts` | Geometry model: `SpatialRef`, alignment/group/reading-order candidates, `GeometryConfig`, `GeometryResult`. |
| `src/geometry/config.ts` | `DEFAULT_GEOMETRY_CONFIG` + `resolveGeometryConfig`; all tolerances documented and data-derived (see §3). |
| `src/geometry/measurements.ts` | Pure frame measurements: centres, edges, overlaps, gaps, containment, intersection, union, median. |
| `src/geometry/analyze.ts` | Ref construction, horizontal/vertical alignment, row/column/multiline grouping, reading-order hypotheses, `analyzeGeometry`. |
| `src/geometry/index.ts` | Geometry barrel export. |
| `src/index.ts` | Re-exports `./geometry/index.ts` (Stage 2 exports unchanged). |
| `test/geometry.test.ts` | 34 tests: measurements (negative/zero frames, partial overlap), direct horizontal/vertical alignment tests, row/column grouping, singleton/unassigned handling, source-index hypothesis association, determinism/provenance, multiline, ambiguity, and characterization over all five real fixtures. |
| `docs/stage-3-report.md` | This report. |

**Unchanged:** `test-data.txt`, all Stage 2 sources (`src/types.ts`, `validate.ts`, `normalize.ts`, `fixtures.ts`) and Stage 2 tests. The only pre-existing dirty file at start (`opencode.json`, harness model change) was left untouched.

## 2. Geometry model and API

Entry point: `analyzeGeometry(doc: OcrDocument, overrides?: Partial<GeometryConfig>): GeometryResult`.

- **Spatial references** (`SpatialRef`): `kind` (`block`/`line`/`token`), stable canonical id (`b2-l1`), a *copy* of the original frame, and `blockIndex`/`lineIndex`/`elementIndex`. No text is carried — geometry cannot leak into semantic classification.
- **Alignment candidates** (`AlignmentCandidate`): `axis` (`horizontal` = similar vertical position; `vertical` = similar horizontal position), member refs, the tolerance actually used, measured centre difference and overlap ratio, evidence codes (`vertical_overlap`, `center_y_close`, …), and an `ambiguous` flag when support rests on a single weak signal.
- **Group candidates** (`GroupCandidate`): type (`row` | `column` | `multiline_block`), members, union bounds in original coordinates, tolerance, evidence codes, `ambiguous` flag, and explanatory notes. Every line lands in exactly one row group or in `unassigned`; columns are successive-gap left-edge clusters with a minimum size — clusters below the minimum are dropped rather than forcing lines into a column.
- **Reading-order hypotheses** (`ReadingOrderHypothesis`): three strategies per level (line and block): `row_group_then_x`, `position_then_x`, `source_order`. Each carries evidence codes; `ambiguous` is true when another hypothesis at the same level orders any pair differently. Block-to-line association for `row_group_then_x` uses explicit `blockIndex`/`lineIndex` source indices only — never ID naming conventions.
- **Uncertainty is explicit**: `GeometryResult.unassigned` holds only lines no row candidate can support — degenerate frames (`width <= 0` or `height <= 0`) and singleton bands taller than 2× the reference height. A normal singleton stays in `rowGroups` as a single-member candidate with `single_member` evidence (flagged `ambiguous` when its isolation rests on the band anchor alone). `unassigned` is empty on all five fixtures, but the path is now exercised by synthetic tests. Ambiguous alignments/groups/hypotheses and reason-code evidence (instead of numeric confidence scores) complete the picture.
- **Provenance**: every output object is built from `SpatialRef`s traceable to Stage 2 source indices; `analyzeGeometry` never mutates the document (tested against a frozen/snapshot input) and is deterministic (deep-equal across repeated runs).

## 3. Algorithms and thresholds

Measurements are pure and handle negative and zero-sized frames (overlap ratio is 0 for degenerate extents; no NaN).

- **Rows**: lines sorted by centre-y, then x. A line joins the current band only if it overlaps / is centre-close / has a small gap *relative to the band's first member* (anchor). Comparing against a growing union bottom was tried first and chained whole receipts into one band; the anchor prevents drift.
- **Columns**: lines sorted by x; a line joins a cluster whose anchor left edge is within tolerance; clusters below `minColumnMembers` are discarded. Members much wider than the cluster median are flagged `ambiguous` (may span columns).
- **Alignments**: all line pairs, judged by overlap ratio and/or centre closeness against the *pair's own* smaller extent (a wide line must not make every narrow token "aligned" merely because it overlaps it).
- **Multiline groups**: blocks with more than one line, exposed as groups of their line refs.

**Configuration** (`DEFAULT_GEOMETRY_CONFIG`): all tolerances are fractions of a data-derived reference size (median line height/width of the document being analysed), because the five receipts span line heights 18–93 and coordinate ranges of ~400–2200 units — no absolute threshold fits all five. Original coordinates are never scaled or clipped; the reference only scales tolerances.

| Parameter | Default | Meaning |
|---|---|---|
| `verticalOverlapRatio` | 0.30 | Overlap / min height needed for horizontal alignment or row membership. |
| `horizontalOverlapRatio` | 0.30 | Overlap / min width needed for vertical alignment. |
| `centerToleranceHeightRatio` | 0.45 | Centre-y tolerance as fraction of the smaller height (row/centre evidence). |
| `centerToleranceWidthRatio` | 0.35 | Centre-x tolerance as fraction of the smaller width. |
| `rowGapRatio` | 0.25 | Max vertical gap (fraction of median line height) joining a row. |
| `columnLeftToleranceRatio` | 0.30 | Left-edge tolerance as fraction of median line width. |
| `minColumnMembers` | 2 | Minimum cluster size for a column candidate. |
| `spanningWidthRatio` | 2.0 | Member width ≥ this × cluster median width flags a spanning member. |

These were checked against all five fixtures (row counts in §4) and are deliberately conservative: they recover obvious bands without collapsing distinct ones. They are not tuned per receipt; overrides are supported via `resolveGeometryConfig`.

## 4. Results for each of the five receipts

Measured by running `analyzeGeometry(normalizeDocument(...))` on the fixtures loaded from `test-data.txt` (geometry only; no semantic interpretation):

| Receipt | Lines | Ref H / W | Row groups (sizes) | Column clusters | H-align | V-align | Multiline blocks | Row-order ≠ source? |
|---|---|---|---|---|---|---|---|---|
| 1 | 29 | 24 / 76 | 14 (1,2,1,2,3,2,2,2,2,2,4,2,2,2) | 4 (7, 9, 2, 8) | 18 | 161 | 5 | yes |
| 2 | 53 | 67 / 364 | 16 (2,2,2,1,3,1,3,6,6,5,6,3,3,5,3,2) | 6 (18, 3, 5, 11, 9, 7) | 37 | 553 | 9 | yes |
| 3 | 18 | 22.5 / 83 | 8 (2,3,3,3,2,1,3,1) | 3 (8, 5, 5) | 8 | 73 | 5 | yes |
| 4 | 46 | 28.5 / 77.5 | 13 (4,3,4,4,4,4,4,4,3,5,4,1,2) | 6 (18, 10, 6, 8, 2, 2) | 60 | 415 | 6 | yes |
| 5 | 32 | 27 / 158.5 | 9 (4,4,4,4,4,4,3,3,2) | 2 (16, 13) | 18 | 241 | 6 | yes |

Observations (geometric only): every receipt has multiple row bands and column clusters; row-group order disagrees with source order on all five, confirming Stage 1's finding that block/line array order is not reading order. Receipt 3's negative-coordinate frames are preserved verbatim. These counts are characterization of the algorithm's behaviour, **not** claims about true receipt structure.

## 5. Ambiguities and limitations

- **Vertical alignments are over-inclusive by design**: horizontal overlap of a narrow token inside a wide line counts as alignment. They are pairwise candidates with evidence, not column assignments; downstream stages must combine them with column clusters and row bands.
- **Row bands are anchor-based**: a row whose members drift gradually in y (e.g. a slanted receipt) may split; a single tall line may attract neighbours it should not. `ambiguous` is set for bands containing a member taller than 2× the reference height.
- **Columns are left-edge only**: right-edge or centre-aligned columns, and columns with jitter above `columnLeftToleranceRatio`, will fragment. Spanning members are flagged, not resolved.
- **No global optimization**: rows, columns, alignments, and reading orders are independent passes; they can contradict each other. Hypotheses preserve disagreement via `ambiguous` instead of forcing one order.
- **Reference size is a median**: heavily skewed documents (e.g. mostly tiny tokens) shift all tolerances. The config is explicit so a later stage can pass document-specific overrides with justification.
- **Empty/single-line documents** degrade gracefully (single-member rows, no columns) but have not been stress-tested beyond the synthetic cases.

## 6. How future visualization can consume the geometry output

`GeometryResult` is plain JSON-serializable data (no functions, no class instances). A future visualizer can draw, keyed by stable id: original blocks/lines/tokens from `refs.*` (frames are original coordinates), alignment candidates from `horizontalAlignments`/`verticalAlignments`, `rowGroups`, `columnGroups`, `multilineGroups`, and `readingOrders` (drawn as numbered sequences per hypothesis), plus `unassigned` and `ambiguous` flags with their `evidence` codes. Because every group member is a `SpatialRef` with source indices, any rendered shape can be traced back to the exact OCR block/line/element. No visualizer was built in this stage.

## 7. Test and type-check results

- `npm test`: **105 tests pass, 0 fail** (71 pre-existing Stage 2 tests unchanged and passing; 34 Stage 3 geometry tests).
- `npm run typecheck`: **clean** (`tsc --noEmit`).
- New tests cover: centre/overlap/gap math, negative and zero-sized frames, partial overlap, exact and approximate alignment, non-aligned objects, differing box sizes, multiline blocks, multiple blocks/lines in one probable row, spanning members, ambiguous arrangements, determinism, source-reference preservation, input non-mutation, and characterization invariants for all five real fixtures (partitioning, frame fidelity, hypothesis completeness). Tests assert geometric relationships and evidence only — no item/price/quantity labels.

## 8. Confirmation: no semantic detection implemented

No item-name detection, price/quantity detection, numeric extraction, unit-price derivation, numeric role classification, item-to-price association, OCR correction, translation, or language detection was implemented. The geometry layer never reads `text`; `SpatialRef` carries no text field, and all decisions use frames only. `src/geometry/` contains no numeric-looking-text logic.

## 9. Git baseline and commit information

Git was already initialized; Stage 2 was already committed as baseline `9f40ca9` ("initial commit") before this stage began. The only pre-existing working-tree modification (`opencode.json`, harness model change) was left untouched and is not part of this stage. Stage 3 changes are left uncommitted for user review at the approval gate (no commit was requested for this stage).

## 10. Image-file confirmation

Original receipt image files were not opened, inspected, decoded, or processed. All Stage 3 analysis and testing used the supplied OCR data exclusively.

## 11. Targeted correction — singleton ambiguity (anchor vs non-anchor)

After the Stage 3 report, the singleton ambiguity check in `findRowGroups()`
(`src/geometry/analyze.ts`) was corrected: it previously tested every member
of neighbouring bands, including their anchors. It now flags a singleton as
`ambiguous` with `ambiguous_overlap` evidence only when, for a neighbouring
band, the singleton fits a **non-anchor** member (`m !== other.anchor`) **and
does not fit that band's anchor**. Fitting a neighbouring band's anchor alone
does not trigger the condition. Singleton handling and evidence codes
(`single_member`, `same_row_band`) are otherwise unchanged.

Regression tests added to `test/geometry.test.ts` (geometry suite now 34
tests):

- Case A — anchor match only: under a centre-close regime
  (`centerToleranceHeightRatio: 2.0`, `refHeight: 50`) a singleton fits a
  neighbouring band's anchor via centre closeness but fits no non-anchor
  member; it is not flagged ambiguous and carries no `ambiguous_overlap`
  evidence. This test failed (`ambiguous: true`) before the correction.
- Case B — non-anchor match: under the default config a singleton fits a
  neighbouring band's non-anchor member (overlap) but not its anchor; it is
  flagged ambiguous with `single_member` and `ambiguous_overlap` evidence
  and the non-anchor note.

Verification after the correction: `npm test` — **105 tests pass, 0 fail**;
`npm run typecheck` — **clean**. No Stage 2 behaviour or fixtures,
`test-data.txt`, or `opencode.json` were modified by this correction, and no
image files were opened or processed.
