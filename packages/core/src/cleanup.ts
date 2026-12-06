import { alive, type Token } from "./segment.js";

export type Layer = 1 | 2 | 3;

export function change(t: Token, text: string, layer: Layer, rule: string): void {
  if (t.text === text) return;
  t.text = text;
  t.layer = layer;
  t.rule = rule;
}

const CLOSING = new Set([",", ".", ";", ":", "!", "?", ")", "]", "}", "…"]);
const OPENING = new Set(["(", "[", "{", '"', "“", "‘", "'"]);
const isUpper = (s: string) => /^\p{Lu}/u.test(s);
const isLower = (s: string) => /^\p{Ll}/u.test(s);

/**
 * Clean up around the given deleted tokens: collapse whitespace, drop
 * orphaned commas and spaces before punctuation, and re-capitalise a
 * sentence start whose first word was deleted. Only text next to a deletion
 * is touched, so text the layers did not change stays byte-identical.
 */
export function cleanup(tokens: Token[], deleted: number[], layer: Layer): void {
  const done = new Set<number>();
  for (const d of deleted) {
    if (done.has(d)) continue;
    // Expand over deleted tokens and whitespace to find the gap.
    let lo = d;
    while (lo > 0 && (tokens[lo - 1]!.kind === "ws" || !alive(tokens[lo - 1]!))) lo--;
    let hi = d;
    while (hi + 1 < tokens.length && (tokens[hi + 1]!.kind === "ws" || !alive(tokens[hi + 1]!))) hi++;
    for (let i = lo; i <= hi; i++) done.add(i);
    const L = lo - 1; // surviving non-space token before, or -1
    let R = hi + 1; // surviving non-space token after, or tokens.length

    const gap = () => {
      const out: number[] = [];
      for (let i = L + 1; i < R; i++) out.push(i);
      return out;
    };
    const left = L >= 0 ? tokens[L]! : null;
    let right = R < tokens.length ? tokens[R]! : null;

    // The first word deleted in the gap tells us if it began a sentence.
    const firstDeleted = gap()
      .map((i) => tokens[i]!)
      .find((t) => t.kind === "word" && !alive(t));
    const gapHasNewline = gap().some((i) => tokens[i]!.kind === "ws" && tokens[i]!.text.includes("\n"));
    const leftIsBoundary = !left || left.kind === "punct" || gapHasNewline;

    // Orphaned commas.
    if (left?.text === "," && right?.text === "," && firstDeleted) {
      // ", of course," -> drop both commas.
      change(left, "", layer, "cleanup:comma");
      change(right, "", layer, "cleanup:comma");
    } else if (right?.text === "," && firstDeleted && (leftIsBoundary || !left)) {
      // "Basically, it works" -> "It works"
      change(right, "", layer, "cleanup:comma");
    } else if (left?.text === "," && right && CLOSING.has(right.text) && firstDeleted) {
      // "It works, basically." -> "It works."
      change(left, "", layer, "cleanup:comma");
    }
    // Recompute the right edge if a comma was removed.
    if (right && !alive(right)) {
      R++;
      while (R < tokens.length && (tokens[R]!.kind === "ws" || !alive(tokens[R]!))) R++;
      right = R < tokens.length ? tokens[R]! : null;
    }
    let newL = L;
    if (left && !alive(left)) {
      newL--;
      while (newL >= 0 && (tokens[newL]!.kind === "ws" || !alive(tokens[newL]!))) newL--;
    }

    // Whitespace: at most one run survives; none before closing punctuation
    // or at the very start/end of the text.
    const ws: number[] = [];
    for (let i = newL + 1; i < R; i++) if (tokens[i]!.kind === "ws" && alive(tokens[i]!)) ws.push(i);
    const leftTok = newL >= 0 ? tokens[newL]! : null;
    const dropAll = !right || !leftTok || CLOSING.has(right.text) || OPENING.has(leftTok.text);
    let keep = -1;
    if (!dropAll && ws.length) keep = ws.find((i) => tokens[i]!.text.includes("\n")) ?? ws[0]!;
    if (newL < 0 || !right) {
      // At the start or end of the text keep newlines, drop the rest.
      keep = ws.find((i) => tokens[i]!.text.includes("\n")) ?? -1;
      if (newL < 0) keep = -1;
    }
    for (const i of ws) if (i !== keep) change(tokens[i]!, "", layer, "cleanup:space");

    // Capitalise a sentence start.
    if (firstDeleted && isUpper(firstDeleted.orig) && right?.kind === "word" && isLower(right.text)) {
      change(right, right.text[0]!.toUpperCase() + right.text.slice(1), layer, "cleanup:capitalize");
    }
  }
}
