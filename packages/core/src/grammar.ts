import { change, cleanup } from "./cleanup.js";
import type { Rules } from "./rules.js";
import { alive, norm, type Token } from "./segment.js";
import { tagTokens } from "./tagger.js";

const ARTICLES = new Set(["a", "an", "the"]);
const CLAUSE_START = new Set(["DET", "PRON", "PROPN", "NOUN", "ADJ"]);
const SENTENCE_END = new Set([".", "!", "?", ":", ";"]);

/**
 * Layer 2: delete articles and connector "that", using part-of-speech tags.
 * Decisions are made against one tagging of the current text.
 * Returns true if anything changed.
 */
export function applyGrammar(tokens: Token[], rules: Rules): boolean {
  const tags = tagTokens(tokens);
  // Live non-space tokens in order.
  const seq: number[] = [];
  tokens.forEach((t, i) => {
    if (alive(t) && t.kind !== "ws") seq.push(i);
  });
  const tok = (k: number) => (k >= 0 && k < seq.length ? tokens[seq[k]!]! : null);
  const tag = (k: number) => (k >= 0 && k < seq.length ? tags.get(seq[k]!) : undefined);
  const isNum = (k: number) => {
    const t = tok(k);
    return !!t && (tag(k) === "NUM" || /^\p{N}/u.test(t.text));
  };
  const sentenceStart = (k: number) => {
    const p = tok(k - 1);
    if (!p) return true;
    if (p.kind === "punct" && (SENTENCE_END.has(p.text) || /[#>*\-+]/.test(p.text))) return true;
    // A newline directly before the token.
    for (let i = seq[k]! - 1; i > seq[k - 1]!; i--) if (tokens[i]!.text.includes("\n")) return true;
    return false;
  };

  const del: Array<{ i: number; rule: string }> = [];
  for (let k = 0; k < seq.length; k++) {
    const t = tok(k)!;
    if (t.kind !== "word") continue;
    const w = norm(t.text);
    const next = tok(k + 1);
    const prev = tok(k - 1);

    if (ARTICLES.has(w) && tag(k) === "DET") {
      if (!next || next.kind !== "word") continue;
      if (rules.keepArticleBefore.has(norm(next.text))) continue;
      if (prev && prev.kind === "word" && (rules.keepArticleAfter.has(norm(prev.text)) || isNum(k - 1))) continue;
      if (prev && prev.kind === "punct" && /[$€£%]/.test(prev.text)) continue;
      // "most of the votes", "one of the best". The word before "of" may be
      // the end of a multi-word replacement token ("most of" from layer 1).
      if (prev && norm(prev.text).split(/\s+/).pop() === "of") {
        const before = norm(prev.text).split(/\s+/);
        const q = before.length > 1 ? before[before.length - 2] : tok(k - 2)?.kind === "word" ? norm(tok(k - 2)!.text) : "";
        if (q && (rules.keepArticleAfterOf.has(q) || /^\p{N}/u.test(q))) continue;
      }
      // Proper names: "The Hague", "in The Hague".
      if (/^\p{Lu}/u.test(t.text) && !sentenceStart(k)) continue;
      if (/^\p{Lu}/u.test(next.text) && tag(k + 1) === "PROPN") continue;
      del.push({ i: seq[k]!, rule: `article:${w}` });
      continue;
    }

    if (w === "that" && prev?.kind === "word" && next?.kind === "word") {
      const pt = tag(k - 1);
      if (!rules.thatVerbs.has(norm(prev.text)) || (pt !== "VERB" && pt !== "AUX")) continue;
      if (!CLAUSE_START.has(tag(k + 1) ?? "")) continue;
      del.push({ i: seq[k]!, rule: "that:connector" });
    }
  }

  for (const d of del) change(tokens[d.i]!, "", 2, d.rule);
  cleanup(
    tokens,
    del.map((d) => d.i),
    2,
  );
  return del.length > 0;
}
