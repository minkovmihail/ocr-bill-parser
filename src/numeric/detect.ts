/**
 * Atomic numeric-candidate detection. Text only: no geometry, no roles.
 * A candidate is a maximal digit core with optional single leading/trailing
 * separator or leading sign; separator roles are never assumed.
 */
import type { OcrDocument, OcrToken } from "../types.ts";
import type { NumericCandidate, NumericEvidenceCode } from "./types.ts";

const SEPARATORS = new Set([".", ",", ":", "/"]);

const isDigit = (ch: string): boolean => /\p{Nd}/u.test(ch);
const isLetter = (ch: string): boolean => /\p{L}/u.test(ch);
const isSeparator = (ch: string): boolean => SEPARATORS.has(ch);

function adjacentKind(text: string, index: number): "letter" | "punctuation" | null {
  if (index < 0 || index >= text.length) return null;
  const ch = text[index]!;
  if (isDigit(ch) || isSeparator(ch) || /\s/u.test(ch)) return null;
  return isLetter(ch) ? "letter" : "punctuation";
}

export function detectNumericCandidates(doc: OcrDocument): NumericCandidate[] {
  const lineIdByToken = new Map<string, string>();
  for (const line of doc.lines) {
    for (const token of line.tokens) lineIdByToken.set(token.id, line.id);
  }
  const out: NumericCandidate[] = [];
  for (const token of doc.tokens) {
    scanToken(token, lineIdByToken.get(token.id) ?? "", out);
  }
  return out;
}

function scanToken(token: OcrToken, lineId: string, out: NumericCandidate[]): void {
  const text = token.text;
  let i = 0;
  while (i < text.length) {
    if (!isDigit(text[i]!)) {
      i += 1;
      continue;
    }
    let start = i;
    const prev = text[start - 1];
    if (prev !== undefined && isSeparator(prev) && (start - 1 === 0 || !isDigit(text[start - 2]!))) {
      start -= 1; // leading separator, e.g. ".00"
    } else if (prev !== undefined && (prev === "-" || prev === "+") && (start - 1 === 0 || (!isLetter(text[start - 2]!) && !isDigit(text[start - 2]!)))) {
      start -= 1; // leading sign, not after a letter/digit
    }
    let end = i;
    while (end < text.length && isDigit(text[end]!)) end += 1;
    while (end + 1 < text.length && isSeparator(text[end]!) && isDigit(text[end + 1]!)) {
      end += 2;
      while (end < text.length && isDigit(text[end]!)) end += 1;
    }
    if (end < text.length && isSeparator(text[end]!)) end += 1; // trailing separator
    out.push(buildCandidate(token, lineId, start, end));
    i = end;
  }
}

function buildCandidate(token: OcrToken, lineId: string, start: number, end: number): NumericCandidate {
  const text = token.text.slice(start, end);
  const separatorTypes: string[] = [];
  const counts = new Map<string, number>();
  for (const ch of text) {
    if (isSeparator(ch)) {
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
      if (!separatorTypes.includes(ch)) separatorTypes.push(ch);
    }
  }
  const leadingSeparator = start < end && isSeparator(text[0]!);
  const trailingSeparator = start < end && isSeparator(text[text.length - 1]!);
  const leadingSign = text[0] === "-" || text[0] === "+";
  const isWholeToken = start === 0 && end === token.text.length;
  const evidence: NumericEvidenceCode[] = [];
  evidence.push(isWholeToken ? "whole_token" : "embedded_substring");
  if (leadingSign) evidence.push("leading_sign");
  if (leadingSeparator) evidence.push("leading_separator");
  if (trailingSeparator) evidence.push("trailing_separator");
  if (separatorTypes.length > 0) evidence.push("separator_present");
  if (separatorTypes.length > 1) evidence.push("multiple_separator_types");
  if ([...counts.values()].some((n) => n >= 2)) evidence.push("repeated_separator");
  if (adjacentKind(token.text, start - 1) === "letter" || adjacentKind(token.text, end) === "letter") {
    evidence.push("adjacent_letter");
  }
  if (adjacentKind(token.text, start - 1) === "punctuation" || adjacentKind(token.text, end) === "punctuation") {
    evidence.push("adjacent_punctuation");
  }
  if ([...text].every(isDigit)) evidence.push("digit_only");
  evidence.push("token_box_only");
  const ambiguous =
    leadingSeparator || trailingSeparator || separatorTypes.length > 1 ||
    evidence.includes("adjacent_letter") || evidence.includes("adjacent_punctuation");
  return {
    id: `${token.id}#${start}-${end}`,
    text,
    tokenId: token.id,
    tokenText: token.text,
    lineId,
    sourceIndex: { ...token.sourceIndex },
    frame: { ...token.frame },
    charRange: { start, end },
    isWholeToken,
    separatorTypes,
    completeness: leadingSeparator || trailingSeparator ? "incomplete" : "complete",
    ambiguous,
    evidence,
  };
}
