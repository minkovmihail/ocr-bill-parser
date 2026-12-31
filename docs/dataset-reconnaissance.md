# Dataset & repository reconnaissance (Stage 1)

Date: 2026-12-31. Scope: reconnaissance only; no parser code written, no test data modified.
Sources inspected: `AGENTS.md`, `docs/ocr-design-notes.md`, `opencode.json`, `opencode-stage1-prompt.md`, `test-data.txt` (full file, all 139 lines).
Verification scripts (throwaway, outside the repo): `/tmp/opencode/ocr-recon/audit.js`, `audit2.js` — parse `test-data.txt`, extract all five OCR documents, and audit schema/geometry/arithmetic. Results below were produced by those scripts, not by hand.

Labels: **[observed]** = directly verified in the data; **[inferred]** = reasoned from observations; **[unknown]** = cannot be established from the data alone.

---

## 1. Executive summary

- The repository is an empty skeleton: no `package.json`, no source, no tests, no tooling, no VCS. Node v26.12.0 and npm 11.20.0 are available (bun also installed). There are no existing abstractions to conform to or preserve.
- `test-data.txt` contains five receipts, each as a pair: a human-readable transcription and a single-line structured OCR JSON. All five OCR documents share one schema: `{blocks:[{frame,lines:[{elements:[{frame,text}]}],text}],text}`. Every frame is `{width,y,height,x}` with all-integer numeric values; no frames are missing or null; there is no confidence, polygon, rotation, ID, language, or image-dimension metadata anywhere.
- Parent `text` fields are fully derivable (block text = line texts joined by `\n`; line text = element texts joined by single spaces; top-level text = block texts joined by `\n`) — verified with 0 mismatches across all 5 documents. Elements are the minimal source of truth.
- Geometry is approximate: parent frames do not strictly contain children (1px overflows in 4 of 5 receipts), one receipt has negative coordinates (`y=-1`), and the `blocks` array is never sorted in reading order. Coordinate units and image dimensions are **[unknown]** from the data alone.
- The five receipts exhibit five genuinely different numeric layouts (details in §5). Only receipt 2 prints an explicit unit-price column; receipt 4 never prints unit prices (recoverable only as total÷quantity); quantity markers are dropped by the OCR in receipts 1 and 5. "Unit price" therefore has four distinct evidence patterns across the sample, which is the central product decision (§8, D2/D3).
- The structured OCR and the transcriptions disagree on individual tokens in receipts 2, 3, and 4 (e.g. `180.00` vs `160.00`, `227.85` vs `227.65`, `5216168` vs `5216160`); in receipt 3 the transcription is numerically cleaner than the OCR JSON. The transcription carries no geometry and cannot be the runtime input, but it shows OCR error rates high enough that the parser must treat OCR text as fallible evidence, never truth.
- The proposed canonical model in `docs/ocr-design-notes.md` fits the data well; two corrections are needed (top-level `text` key exists; frame key order is actually uniform in this dataset) and several fields must stay optional/unknown until the user confirms them (§7).

---

## 2. Repository findings

**[observed]**

| Aspect | Finding |
|---|---|
| Files at root | `AGENTS.md`, `opencode.json`, `opencode-stage1-prompt.md`, `test-data.txt` |
| Files in `docs/` | `ocr-design-notes.md` only (before this report) |
| `package.json` / lockfiles | absent — no declared language, runtime, module system, or dependencies |
| Source / tests / tooling | none — no `src/`, no test runner, no lint/format config, no `node_modules`, no `.git` |
| Available runtimes | Node v26.12.0, npm 11.20.0, bun (all on PATH) |
| `opencode.json` | provider/agent config for the OpenCode session itself; not application config |

Consequences:
- There are no existing conventions to preserve beyond what `AGENTS.md` and `docs/ocr-design-notes.md` state. Stage 2 will establish the project skeleton (module system, test runner, TS or JS) — these are open decisions (§8, D9).
- `test-data.txt` is plain UTF-8 text with LF endings and no trailing whitespace; its longest line is 15,765 characters (line 66). Any fixture-extraction tooling must handle very long lines and backtick fences inside the file.

---

## 3. Actual OCR schema and representative excerpts

### 3.1 File structure of `test-data.txt` **[observed]**

Per receipt, in order:
1. Header line `RECEIPT N:` (lines 1, 31, 70, 92, 119)
2. Human-readable transcription, multi-line, wrapped in backticks (first line begins with `` ` ``, last line ends with `` ` ``): R1 lines 2–24, R2 32–63, R3 71–85, R4 93–112, R5 120–136
3. Header line `RECEIPT N OCR DATA:` (lines 26, 65, 87, 114, 138)
4. The OCR JSON on a single line, wrapped in backticks: lines 27, 66, 88, 115, 139 (line 139 has a space after the opening backtick)

Receipts are separated by a lone `*****` line (lines 29, 68, 90, 117). There is no other machine-readable pairing metadata; pairing is by the header lines. Transcriptions vary in fidelity: R1/R2 are close to the physical receipts, R3/R4/R5 contain Cyrillic text that the structured OCR rendered as Latin-letter approximations (§5).

### 3.2 Structured OCR schema (identical across all five documents) **[observed]**

```
top level : { "blocks": Block[], "text": string }
Block     : { "frame": Frame, "lines": Line[], "text": string }
Line      : { "elements": Element[], "frame": Frame, "text": string }
Element   : { "frame": Frame, "text": string }
Frame     : { "width": number, "y": number, "height": number, "x": number }
```

Verified properties (all 5 docs, 106 blocks / 178 lines / 384 elements / 668 frames):
- Key sets are exactly as above at every level — no extra fields anywhere. No `confidence`, no polygons, no rotation, no IDs, no language tags, no page/image metadata.
- Key **order is uniform** in this dataset: blocks `frame,lines,text`; lines `elements,frame,text`; elements `frame,text`; frames `width,y,height,x` (all 668 frames). The design notes' claim that "property order varied" is **not borne out** for these files — but order must still not be relied upon (JSON spec does not guarantee it).
- Every frame is present, non-null, all-integer, width/height > 0. No empty or non-string `text` values.
- Text derivations hold with 0 mismatches: `block.text === lines.map(l => l.text).join("\n")`; `line.text === elements.map(e => e.text).join(" ")`; top-level `text === blocks.map(b => b.text).join("\n")`.
- `blocks` array order is **not** sorted by `y` in any receipt.

Representative excerpt — R1, line 27 (note identical frames at all three levels and the `width,y,height,x` order):

```json
{"blocks":[{"frame":{"width":60,"y":5,"height":22,"x":316},"lines":[{"elements":[{"frame":{"width":60,"y":5,"height":22,"x":316},"text":"Name:"}],"frame":{"width":60,"y":5,"height":22,"x":316},"text":"Name:"}],"text":"Name:"}, ...
```

Top-level `text` excerpt — R1, line 27 (a redundant, fully derivable rollup of all block texts):

```
"text":"Name:\nTable $: 33 Person t: 1,2\nTime: 7:05:53 PM Date: 03/08/2023\n...\n18.00\n26.00\n10.00\n3.00\n13.00\n15.00\n-10.00\n-10.00\n0.00\n75.00"
```

### 3.3 Schema consistency across samples

**[observed]** No differences: all five documents share the exact same shape, field names, and types. Differences between receipts are content/layout only (§5), not schema. The design notes' example (lines 22–42 of `docs/ocr-design-notes.md`) shows only `{blocks:[...]}`; the real documents also carry the top-level `text` key (§3.2). That is the only discrepancy found between the notes and the data.

---

## 4. Coordinate and bounding-box audit

- **Units / origin / image dimensions: [unknown].** No image dimensions appear anywhere in `test-data.txt`. Coordinate extents differ per receipt: R1 x[314..849] y[5..736]; R2 x[170..1394] y[290..2463]; R3 x[56..514] y[-1..349]; R4 x[190..647] y[4..576]; R5 x[9..525] y[17..416]. **[inferred]** Top-left origin with y increasing downward (reading order tracks increasing y within every receipt), integer pixel-like units — but this cannot be confirmed without the source images or provider docs.
- **Negative coordinates: [observed], R3 only.** The first block frame is `{"width":270,"y":-1,"height":57,"x":64}` and its first line frame has `y=-1` (line 88). Boxes can sit slightly outside the image; the parser must not assume `y >= 0`.
- **Out-of-bounds: [unknown]** — cannot be evaluated without image dimensions.
- **Parent-child containment is approximate: [observed].** Strict containment (`child` inside `parent`) fails with 1px overflows: R2 2 blocks, R3 2 blocks + 1 line, R4 1 line, R5 2 blocks + 1 line; R1 has 0 violations. Example: R2 block `(376,355,800,409)` does not contain line `(378,358,799,69)` (right edge 1177 > 1176). Never rely on frames being nested exactly; treat block frames as loose groupings.
- **Overlapping boxes: [observed], expected.** Sibling element frames on one line overlap/abut heavily (e.g. R1 "Ycu' re an Asshale" elements at y=321..324 with differing heights); this is normal for text fragments, not an error signal.
- **No confidence, polygons, rotation, or IDs: [observed].** Any confidence in output would be parser-generated, not OCR-provided (decision D4).

---

## 5. Receipt-by-receipt findings

Counts below are blocks/lines/elements. "Transcription" = the human-readable block in `test-data.txt`; "OCR JSON" = the structured line.

### Receipt 1 — US diner style, English (lines 1–27) — 23/29/56

**[observed]** Layout: quantity column at x≈320 (left of names), name column x≈408–625, price column x≈771–784. One block contains two name lines (`FRIED CHICKEN TIT` + `CARBONARA`; `Side Ice Cream` + `Lenalicious`) — confirms the design-notes claim. Prices are separate blocks/lines aligned by y with name lines: name y = 165, 198, 229, 262, 293, 321 vs price y = 165, 197, 225, 260, 292, 323 (|Δ| ≤ 4px).

- Quantity: transcription shows `1` on all six item rows; the OCR JSON retains only **two** `1` elements (one at x=320 y=232, one at x=706 y=521 on the discount row). 5 of 6 item quantity markers were dropped by the OCR.
- Arithmetic (transcription): items sum 85.00; discount −10.00 appears twice (`Birthday Comp`, `Discounts Sub-Total`); `SUB TOTAL 75.00`; tax 0.00; `TOTAL: 75.00`. 85 − 10 = 75 ✓ consistent.
- OCR-vs-transcription errors: `Table #: `→`Table $: `, `Person #:`→`Person t:`, `326195`→`S26195`, `You're an Asshole`→`Ycu' re an Asshale`.
- **Challenge:** the printed price column is the only per-row amount; whether it is a unit price or a row total depends on quantity, and the OCR dropped most quantity markers. Unit price is not independently provable from the OCR JSON alone (decision D3).

### Receipt 2 — Indian restaurant, 4 columns (lines 31–66) — 29/53/112

**[observed]** Columns: name x≈170–650, price x≈705–890, qty x≈971–995, total x≈1114–1212. Largest coordinate space of the five. The `LONG ISLAND ELEC 340.00 2.000 680.00` row exists and is the only row where unit price ≠ row total (340 × 2 = 680 ✓).

- Block grouping crosses columns: the ASSORTED SATAY row is a single block/line whose three elements span price+qty+total — `"280.00 1.000 260.00"` (elements at x=709, 981, 1192; line 66). The price column is split across two blocks (4 + 3 lines); qty/total across three blocks (1 + 3 + 3 lines). Column blocks have different line counts → rows must be associated by y, never by block.
- Split numbers across elements: `"330 .00"` → elements `330` + `.00`; `"3280 00"` → `3280` + `00`. Merged multi-number elements: seven `"1.000 X"` lines plus the 3-number line above.
- **Internal inconsistency [observed]:** the price column reads `180.00` for CRUNCHY SALAD while the total column reads `160.00` for the same row; the merged block reads `280.00` vs total `260.00` for ASSORTED SATAY. The transcription says 160.00/260.00. Summing the total column gives 2580.00 = printed `Gross Total` ✓; using the OCR's corrupted price column gives 2620 ≠ 2580. Row arithmetic (price × qty = total, and Σtotals = gross) flags the corruption — but only if the parser does not trust either column blindly.
- Quantity column is complete here (8 values summing 9.000 = printed `Total Quantity` ✓).
- OCR-vs-transcription errors: `A6615`/`AB615`, TIN `...6093`/`...8093`, header `Qty Total Rs`→`Qty Tolai Rs`, VAT `227.65`→`227.85`, Service Tax `158.93`→`150.S3`, `LONG ISLAND`→`LONG 1SLAND`.

### Receipt 3 — Bulgarian, Cyrillic (lines 70–88) — 13/18/40

**[observed]** The only receipt with negative coordinates (§4). Layout: name lines x≈56–260; numeric lines x≈402–500. Confirmed: `N x unit` lines sit **above** the name lines (qty y = 84, 126/127, 170, 214/216 vs name y = 97, 146, 196, 247/250), and the row amount is a **separate line** whose position relative to the name line varies (row 1: amount y=107 below name y=97; row 4: amount y=243 *above* name y=247). Row pitch is ~43–50px; a three-part row is split across up to three OCR lines with varying internal order → association must cluster by y within the row pitch, not by fixed ordering.

- OCR numeric damage vs transcription **[observed]**: `39.8` vs `39.00`; row amount `39.88` vs `39.00`; `38.00` vs `30.00`; `15.88` vs `15.00`; `15.08` vs `15.00`; receipt number `5216168` vs `5216160`. Here the **transcription is cleaner than the OCR JSON** — but the transcription has no geometry.
- The change line `11.00` (transcription, line 85) is **absent** from the OCR JSON (verified: string `11.00` occurs nowhere in it).
- Trailing `Г`/`Б` markers in the transcription mostly vanish in the OCR JSON; survivors are misread (`T`, `5`).
- Names are Latin-letter approximations of Cyrillic in the OCR JSON (`lasana"5onOHe3e"` = Лазаня "Болонезе"); preserve raw text, do not normalize (AGENTS.md rule).
- Numeric-looking tokens occur **inside** name regions: `MMH. B. "CaH 5eHe"0.75` — `0.75` is part of the item name, not a price. Name/price association must not treat every numeric-looking token as a price candidate.
- Transcription arithmetic: 1×39=39, 2×30=60, 1×13=13, 1×15=15; Σ=127 = `ОБЩА СУМА 127.00` ✓; 127−116=11 (the missing change line).

### Receipt 4 — Bulgarian, Cyrillic; unit price never printed (lines 92–115) — 35/46/65

**[observed]** Most blocks are single-line (29 of 35). Two numeric columns only: quantity and row total. **Unit price is not printed anywhere** — it is recoverable only as total÷quantity. All 17 parseable rows have exact unit prices to the cent (13 integral; four at 2.50/5.20).

- The first transcription row `ДЖОНИ УОКЪР 4.0????? 20?.0` (line 93, damaged in the transcription itself) has **no counterpart in the OCR JSON** (17 name lines vs 18 item rows). The printed total implies the missing row's total was 3210.20 − 2902.20 = **308.00 [inferred]**. Ground truth needed (D7).
- Quantity tokens are sometimes merged **into name blocks/lines**: the line `MAPAOHE BMA ECMEPANA 2.0` carries `2.0` (x=467) inside a name block whose frame extends into the numeric column's x-range, while other quantities are standalone blocks. Column boundaries are fuzzy; block frames cannot be used as column masks.
- Grouped numeric fragments confirmed: `14.0 96.00`, `113.0 1695.00`, `14.0 420.00`, `4.0 10.00`, `16.0 112.00`, `2.0 10.00` — one element/line containing two numbers.
- OCR-vs-transcription: РЕД БУЛ total `96.00` (OCR) vs `98.00` (transcription); all names are Latin approximations (`PEA 6YN`, `MMHEPAHA BOJA`, `MAPAOHE BMA ECMEPANA`...). Transcription row `Салфетки 113.0 1695.00` implies unit 15.00 — arithmetic-consistent but not printed.

### Receipt 5 — Bulgarian, Cyrillic; inline `qty бр. x unit= total` (lines 119–139) — 6/32/111

**[observed]** One block holds all 13 numeric lines (x≈305–525); name column x≈9–281. Token-level fragmentation confirmed: each numeric line is split into per-token elements, e.g. line 139 row 1 = elements `3`@x335, `6p.`@x352, `x`@x388, `2.30=`@x406, `6.90`@x461, `6`@x507.

- Unit price is merged with the `=` separator (`2.30=`); trailing OCR artifacts `6`/`5` (misread `Б`) appear on 11 of 13 numeric lines; one line uses uppercase `X` instead of `x`.
- **Quantity loss [observed]:** 5 of 13 numeric lines dropped the leading quantity digit (lines beginning `6p. x ...`); the transcription has quantities on all 13 rows.
- Split number confirmed: the bill total appears as `219.`@x402 + `40`@x484 on one line, and as a single element `219.40` on the next.
- Arithmetic: every row satisfies qty × unit = total; Σ totals = 219.40 = `ОБЩА СУМА ЕВРО` ✓.
- Numeric-looking tokens inside name regions: `leBAH 1.2` (`1.2`), `HanHBHO 69n0 BHHO 1n` (`1n` = 1л) — same association hazard as R3.
- Footer/metadata lines (`#Maca: 42`, `#Оператор`, totals) share the name-column block group; name-block frames again extend across the column boundary (block at x=9 width=320 overlaps the numeric column's x-range).

---

## 6. Cross-sample patterns and failure modes

**[observed unless noted]**

1. **One schema, five layouts.** The container schema is identical across receipts, but the numeric layout differs fundamentally: R1 name+price columns with lost quantity; R2 four columns split across blocks of unequal line counts, one row merged across columns; R3 three-part rows in varying vertical order; R4 quantity+total only (unit price absent); R5 token-level fragmentation with lost quantities and `=`-merged unit prices.
2. **Blocks ≠ rows ≠ columns.** No receipt's `blocks` array is in reading order; blocks group arbitrary line sets, sometimes spanning columns (R2, R4, R5). Row reconstruction must be geometric (y-clustering within row pitch), with x used for column membership.
3. **Numeric fragmentation goes both ways.** One number can be split across elements (`330`+`.00`, `219.`+`40`, `3280`+`00`) and one element can contain several numbers (`14.0 96.00`, `280.00 1.000 260.00`). Any token/number extraction must handle both.
4. **Numeric-looking tokens inside names** (R3 `0.75`, R5 `1.2`, `1n`) must not be treated as price candidates by text alone; geometry (column membership) is the discriminator.
5. **Quantity presence is unreliable**: R1 keeps 1 of 6 markers, R5 keeps 8 of 13, R2/R3 complete in their respective patterns, R4 complete in the transcription but with unit price absent. Whether a printed amount is a unit price or a row total depends on quantity evidence that may not survive OCR.
6. **OCR error rate is material**: every receipt except R1 (roughly) shows corrupted tokens vs the transcription (R2: 180/280/227.85/150.S3/AB615/TIN digit; R3: five damaged amounts + receipt number; R4: 96 vs 98 + a wholly dropped row; R5: dropped quantities, artifacts). In R3 the transcription is *cleaner* than the OCR JSON. The parser must treat OCR text as fallible evidence and use arithmetic/geometry as corroboration — never assume either representation is truth.
7. **Geometry is approximate**: 1px containment overflows, negative coordinates (R3), no image bounds available. Out-of-bounds checking is impossible until image dimensions are provided (D8).
8. **No confidence anywhere**: any confidence/uncertainty in the output would be parser-generated (D4).
9. **Language/script is not a parsing signal**: R3–R5 are Bulgarian rendered as Latin approximations; per AGENTS.md the parser must not rely on language-specific keywords, and must preserve recognized text verbatim.

---

## 7. Assessment of the proposed canonical model

Assessment of `docs/ocr-design-notes.md` lines 98–143 against the actual data:

- **Fits well.** The three-level hierarchy maps 1:1 onto `sourcePath {blockIndex, lineIndex, elementIndex}`; all elements have frames in this dataset, so requiring a box on `OcrToken` is safe here (keep validation tolerant anyway, since frames *could* be absent in other providers).
- **Corrections needed:**
  1. The top-level document is `{blocks, text}`, not just `{blocks}` (all five documents). Keep the raw document verbatim; the `text` rollups are derivable and must not be double-counted as independent observations.
  2. The notes say "property order varied" — in this dataset key order is actually uniform (frames always `width,y,height,x`). Still ignore key order; JSON gives no guarantee.
- **Fields to keep optional/unknown:** `confidence` (no source in data — parser-generated only), `coordinateSpace.units/origin` (unknown until D8 is answered), `image` dimensions (absent).
- **What must be preserved to map output boxes back to the original image:** the raw input document (or a lossless copy), original element frames, and the block/line/element index path for every derived entity. Output name boxes should be expressible as unions of original element frames plus their source indices.
- **Smallest useful Stage 2 scope** is proposed in §9; the model should not be frozen before D1–D8 are answered.

---

## 8. Open decisions and questions for the user

**D1. Runtime input contract.** What does the parser receive in production — exactly this `{blocks,text}` shape? Is one OCR engine/provider guaranteed, or must an input adapter handle variants? *Why it matters:* defines the Stage 2 validator and whether a provider-abstraction layer is needed now. *Options:* (a) validate/accept only this shape; (b) build a tolerant adapter with a variant registry. *Recommendation:* (a) now, with the validator structured so (b) can be added later; please confirm the provider and whether other shapes exist.

**D2. Unit price when it is not independently printed (R4 pattern: only qty + row total).** *Why it matters:* the product target is unit price, but R4 never prints it; AGENTS.md rules 4–5 forbid silently substituting a total. *Options:* (a) emit `null` + reason code whenever no unit-price evidence exists; (b) derive `total ÷ qty` only when a quantity token is detected and the division is exact to the cent, flagged as derived with lower confidence; (c) never derive. *Recommendation:* (b) with explicit provenance/reason codes and (a) as fallback — but this is a product decision.

**D3. Quantity absence (R1: 5 of 6 markers dropped; R5: 5 of 13 dropped).** May the parser assume qty = 1 when no quantity token is found, treating the printed per-row amount as the unit price? *Why it matters:* determines whether R1-style rows yield unit prices at all. *Options:* assume 1; require positive quantity evidence; emit both candidate roles with evidence and let a downstream consumer choose. *Recommendation:* never assume silently — emit the role ambiguity as evidence; if the product accepts "unit price = row amount when qty unknown", say so explicitly.

**D4. Confidence/uncertainty representation.** No OCR confidence exists. *Options:* reason codes only; numeric confidence (parser-generated); both. *Recommendation:* reason codes first (stable, explainable), numeric confidence later if needed.

**D5. Diagnostic evidence placement.** Inline in each item record vs a separate debug result. *Recommendation:* separate debug output keyed by record, keeping the primary contract stable.

**D6. Name-box semantics.** All five receipts have one-line item names; wrapped names are unobserved. Confirm the intended semantics: union of the element boxes of an item's name line(s), excluding numeric columns — and whether multi-line wrapped names should be merged into one box when more samples arrive.

**D7. Ground truth for ambiguous rows.** Please confirm: R4's dropped first row (implied total 308.00 — is the transcription's `4.0????? 20?.0` row real, and what is its true total?); R3's missing `11.00` change line (out of scope for item output, but confirms OCR loss); R2's corrupted price column (`180.00`/`280.00` vs totals `160.00`/`260.00`); R5's dropped quantity digits. Also: where transcription and OCR JSON disagree, which is authoritative for fixture ground truth? (My read: the structured OCR is the runtime input, so fixtures should assert against it, with the transcription as context only.)

**D8. Image dimensions and coordinate semantics.** To validate out-of-bounds boxes and to honestly claim "original image coordinates", we need image dimensions (or provider documentation) for the five samples, and confirmation that coordinates are pixels with a top-left origin. Currently **[unknown]** (§4).

**D9. Project scaffolding.** No `package.json` exists. Stage 2 needs: TypeScript vs JavaScript, ESM vs CJS, test runner (node:test vs vitest), lint/format. *Recommendation:* TypeScript + ESM + node:test (zero dependencies) unless you prefer otherwise.

---

## 9. Recommended Stage 2 scope

Smallest useful increment, pending the decisions above:

1. **Fixture extraction:** a script that parses `test-data.txt` into per-receipt files (structured OCR JSON + transcription + provenance line numbers), so tests run against real data without re-parsing the mega-file. Does not modify `test-data.txt`.
2. **Schema validation + lossless normalization:** validate the `{blocks,text}` shape; produce the canonical token/line representation with `sourcePath` indices and original frames; preserve the raw document verbatim. Characterization tests locking the invariants found here (text derivations, key sets, frame presence, containment statistics) as *observed behavior*, not as correctness claims.
3. **Ground-truth annotation file** for the ambiguous rows in D7, filled in only after the user confirms.

Explicitly deferred to later stages: geometric row reconstruction, numeric candidate extraction, role inference, name/price association, output schema finalization, diagnostics. No parser heuristics until D1–D3 are answered.
