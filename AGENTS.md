# Project instructions

## Goal
Build a robust, language-agnostic restaurant receipt parser in JavaScript/TypeScript for Node.js. Input is OCR output; output is a JSON array of purchased-item records containing the recognized item name, individual/unit price (not extended row total), and the item-name bounding box in original image coordinates.

Do not rely on language-specific keywords or translations to identify items or prices. Use layout, geometry, numeric relationships, and evidence. Preserve recognized OCR text; do not silently translate or “correct” it.

## Non-negotiable rules
1. **Real data first:** read root `test-data.txt` before designing heuristics. Do not invent representative receipts or treat assumptions as facts.
2. **Geometry first:** use positions, alignment, spacing, grouping, and repeated layout patterns. Text patterns are supporting evidence, not the primary basis.
3. **Preserve provenance:** retain original OCR hierarchy, raw text, source indices, and original bounding boxes through normalization and parsing.
4. **Distinguish numeric roles:** unit price, quantity, extended row total, tax, discount, subtotal, and bill total are not interchangeable. A row total may corroborate a unit price but cannot automatically replace it.
5. **No fabricated certainty:** if unit price is not supported, follow the agreed uncertainty behavior; do not silently substitute a total.
6. **Expect OCR defects:** split/merged numeric fragments, wrapped names, price lines above or below names, noisy text, unusual ordering, and negative/out-of-image coordinates.
7. **Explain decisions:** retain candidate roles, associations, evidence, and confidence/reason codes for diagnostics.
8. **Avoid overfitting:** the five initial receipts are fixtures, not a complete specification.

## Workflow and approval gates
Work in small, reviewable stages. Before each stage, state its goal and planned changes. After each stage, report changed files, tests, results, unresolved questions, and recommended next stage.

**Stop and ask the user whenever a consequential ambiguity, product decision, or missing requirement appears.** Explain the ambiguity, why it matters, viable options, and your recommendation. Do not guess or enter a long reasoning loop. Wait for explicit approval before starting the next stage.

Stage 1 is reconnaissance only. Do not implement parser logic, normalization, or heuristics. Do not advance to another stage without user approval.

## Initial task
For Stage 1, inspect the repository and root `test-data.txt`; produce `docs/dataset-reconnaissance.md` only. Follow the Stage 1 prompt supplied by the user.

## Reference material
- `docs/ocr-design-notes.md` — observed OCR structures, receipt-specific challenges, proposed architecture, canonical model, and validation questions. Proposals are not final until verified and approved.
- `test-data.txt` — source of truth for the initial real OCR examples.
