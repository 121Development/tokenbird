import { segment } from "./segment.js";

export type BoldFormat = "markdown" | "html";

/**
 * Layer 4: bold the first letter of each word. Words inside existing bold or
 * italic markers, numbers, punctuation and protected spans are left alone.
 * Removing the added markers gives back the input exactly.
 */
export function bold(text: string, format: BoldFormat): string {
  const [open, close] = format === "markdown" ? ["**", "**"] : ["<b>", "</b>"];
  const tokens = segment(text);
  // Ranges already emphasised: **x**, __x__, *x*, _x_, <b>/<strong>/<em>/<i>.
  const emph: Array<[number, number]> = [];
  const patterns = [
    /(\*\*|__)(?=\S)[\s\S]*?\S\1/g,
    /(?<![*\w])\*(?=\S)[^*\n]*?\S\*(?!\*)/g,
    /(?<![_\w])_(?=\S)[^_\n]*?\S_(?![_\w])/g,
    /<(b|strong|em|i)\b[^>]*>[\s\S]*?<\/\1>/gi,
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) emph.push([m.index!, m.index! + m[0].length]);
  const inEmph = (i: number) => emph.some(([a, b]) => i >= a && i < b);

  let out = "";
  for (const t of tokens) {
    if (t.kind === "word" && /^\p{L}/u.test(t.text) && !inEmph(t.start)) {
      const first = String.fromCodePoint(t.text.codePointAt(0)!);
      out += open + first + close + t.text.slice(first.length);
    } else {
      out += t.text;
    }
  }
  return out;
}

/** Remove markers added by bold(). */
export function unbold(text: string, format: BoldFormat): string {
  return format === "markdown"
    ? text.replace(/\*\*(\p{L})\*\*/gu, "$1")
    : text.replace(/<b>(\p{L})<\/b>/gu, "$1");
}
