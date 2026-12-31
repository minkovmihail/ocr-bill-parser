# OCR receipt parser — data observations and design notes

This is a working reference, not a final specification. Verify every detail against the current root `test-data.txt`; if it differs, report the discrepancy and ask before changing the design.

## Product target
Input: restaurant-receipt OCR output. OCR recognition may be English-only, but parsing must work across languages without language-specific item/price words.

Output: a JSON array of purchased-item records with:
- recognized item name;
- individual/unit price, not extended row total;
- bounding box for the item-name region in original image coordinates.

Name boxes should cover wrapped name lines where appropriate, but exclude separate quantity/price columns. Ignore unrelated metadata such as address, phone, and whole-bill total. Do not infer unit price from row total unless the evidence and agreed schema explicitly permit it.

## Initial input representations
Each of the five supplied receipts had two representations:
1. An indented, human-readable transcription from a local model. Useful for apparent row layout and content, but not dependable for per-fragment geometry.
2. Structured OCR-library output with nested blocks, lines, and elements. Use this for bounding boxes.

Recurring structure:

```json
{
  "blocks": [
    {
      "frame": { "x": 408, "y": 165, "width": 219, "height": 55 },
      "text": "FRIED CHICKEN TIT\\nCARBONARA",
      "lines": [
        {
          "frame": { "x": 410, "y": 165, "width": 217, "height": 23 },
          "text": "FRIED CHICKEN TIT",
          "elements": [
            { "frame": { "x": 410, "y": 165, "width": 65, "height": 23 }, "text": "FRIED" },
            { "frame": { "x": 486, "y": 165, "width": 91, "height": 23 }, "text": "CHICKEN" },
            { "frame": { "x": 590, "y": 165, "width": 37, "height": 23 }, "text": "TIT" }
          ]
        }
      ]
    }
  ]
}
```

Property order varied; never rely on it. Parent block text, line text, and element text overlap as representations of the same OCR content; do not count them as independent observations. Preserve hierarchy and source indices while exposing flattened tokens for geometry.

## Receipt-specific observations to verify
### Receipt 1
- One name block can contain two item-name lines, e.g. `FRIED CHICKEN TIT` and `CARBONARA`.
- Prices may be separate blocks aligned by y with name lines.
- A standalone quantity-like `1` may appear separately.
- Blocks are not logical item rows; reconstruct from line-level geometry.

### Receipt 2
- Apparent columns include item name, price, quantity, and total.
- Names may wrap; numeric values may be separate blocks.
- A readable row resembles `LONG ISLAND ELEC 340.00 2.000 680.00`: unit price differs from extended total.
- Block ordering is not reliable for row association.

### Receipt 3
- A quantity-times-unit-price line may appear above the item-name/amount line.
- Examples include `1 x 39.00` above `Лазаня"Болонезе" 39.00`, and `2 x 30.00` above an item with `60.00`.
- Value after the multiplication marker is unit price; the item-row amount may be extended total.
- Name box should exclude separate quantity/price line.
- At least one frame had negative y; do not assume all boxes are inside image bounds.

### Receipt 4
- Item and numeric regions may be separate.
- Numeric fragments may be grouped, e.g. `14.0 420.00`, `4.0 10.00`, or `16.0 112.00`.
- OCR may be damaged, e.g. a line resembling `ДЖОНИ УОКЪР 4.0????? 20?.0`.
- Do not assume one element equals one numeric value or that numeric text is clean.

### Receipt 5
- Item-name blocks may be separate from numeric blocks.
- Numeric fragments may include quantity/unit markers and punctuation, e.g. `3`, `бр.`, `x`, `2.30=`, `6.90`, plus trailing OCR artifacts.
- Quantity × unit price = extended total can corroborate candidate roles.
- Some Bulgarian text was recognized in Latin-looking approximations. Preserve recognized OCR string; do not translate or silently repair it.

## Cross-cutting constraints
- Numeric-looking strings can be dates, identifiers, phone numbers, quantities, percentages, discounts, taxes, subtotals, totals, or item prices.
- Blocks may combine multiple lines; lines may contain multiple elements; numbers may be split across elements or merged in one element.
- Name and price columns may be separate. Textual JSON order is not necessarily spatial/reading order.
- Human-readable transcription and structured OCR may differ in tokenization, order, and recognition. Use transcription as context only; structured OCR geometry is the basis for boxes.
- Do not assume coordinate units, origin, image dimensions, frame edge semantics, confidence fields, or optional metadata without checking. Investigate missing/null frames, polygons/rotation, parent-child box consistency, and out-of-range values.
- Five examples cannot establish universal rules.

## Proposed architecture
Treat this as a proposal to validate and refine with the user.

1. **Input adapter/schema validation:** identify actual providers and variants; validate blocks/lines/elements; preserve unknown fields; handle malformed geometry.
2. **Normalization with provenance:** preserve raw input and original coordinates; create canonical line/token representations; retain block/line/element source indices and parent relationships.
3. **Geometric reconstruction:** infer reading order, columns, line groups, candidate rows, and wrapped name groups. Support prices above or below names; do not equate blocks with rows.
4. **Numeric candidate extraction:** detect candidates even when values are split or merged; preserve fragments and assembly provenance; avoid dependence on currency symbols or language words.
5. **Numeric role inference:** distinguish unit price, quantity, extended total, discount, tax, subtotal, and bill total using alignment, repeated columns, row structure, and arithmetic together. Arithmetic is corroboration, not the sole signal.
6. **Item-name/price association:** associate name regions with plausible unit-price candidates; support wrapped names and price lines above/below; keep name boxes separate from numeric regions.
7. **Output and diagnostics:** emit agreed JSON schema; provide optional debug evidence; do not force unsupported results.
8. **Evaluation:** build fixtures from real examples; add expected annotations only after user confirms ambiguous ground truth; measure name extraction, unit-price selection, and box quality separately.

## Illustrative canonical model
Starting point only; adapt to actual repository and OCR schema.

```ts
interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OcrToken {
  id: string;
  text: string;
  box: BoundingBox;
  confidence?: number;
  sourcePath: {
    blockIndex: number;
    lineIndex: number;
    elementIndex: number;
  };
  raw?: unknown;
}

interface OcrLine {
  id: string;
  text: string;
  box: BoundingBox;
  tokens: OcrToken[];
  sourceBlockIndex: number;
  sourceLineIndex: number;
}

interface OcrDocument {
  tokens: OcrToken[];
  lines: OcrLine[];
  image?: { width?: number; height?: number };
  coordinateSpace: {
    units: "unknown" | "pixels" | "normalized";
    origin: "unknown" | "top-left";
  };
  raw: unknown;
}
```

Do not flatten away the original hierarchy. Make geometry easy to query while preserving a lossless path back to source OCR. Consider an explicit coordinate-space type if multiple providers/transforms exist.

## Diagnostic visualization
Plan an optional overlay showing original OCR boxes; reconstructed rows/columns; numeric candidates and inferred roles; merged/wrapped name regions; name-to-price associations; confidence and evidence. Keep machine-readable test assertions as the source of evaluation.

## Stage 1 verification questions
Inspect `test-data.txt` and the repository. Do not assume:
- exact top-level shape or whether multiple providers/variants exist;
- image dimensions, coordinate units/origin, or box edge semantics;
- whether boxes are always `{x,y,width,height}` or include polygons, rotation, confidence, IDs;
- whether frames can be missing, null, negative, or out of bounds;
- whether parent boxes contain children;
- how transcription and structured OCR are paired;
- current runtime, module system, interfaces, dependencies, and test runner;
- which rows have unambiguous unit prices;
- behavior when unit price is absent/ambiguous;
- whether diagnostics should be separate or internal.

## Suggested stage boundaries
1. dataset/repository reconnaissance;
2. schema validation and lossless normalization;
3. geometric primitives and reconstruction;
4. numeric candidate extraction;
5. numeric role inference;
6. name/price association;
7. integrated output and diagnostics;
8. evaluation and refinement.

Change the sequence only with evidence, explain why, and obtain user approval. Stage 1 is reconnaissance only. Later stages are separately approved.
