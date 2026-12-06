import { change, cleanup } from "./cleanup.js";
import type { Rules } from "./rules.js";
import { alive, norm, type Token } from "./segment.js";
import { tagTokens } from "./tagger.js";

const isNegation = (rules: Rules, w: string) => rules.negations.has(w) || w.endsWith("n't") || w === "cannot";

function matchCase(source: string, output: string): string {
  if (/^\p{Lu}/u.test(source) && output) return output[0]!.toUpperCase() + output.slice(1);
  return output;
}

/**
 * Layer 1: one left-to-right pass of the phrase table over live word tokens.
 * Matches are case-insensitive, whole tokens, longest first, non-overlapping.
 * Returns true if anything changed.
 */
export function applyPhraseTable(tokens: Token[], rules: Rules): boolean {
  // Live word tokens, with the token indices between them, so phrases match
  // only across whitespace (or text already deleted).
  const words: number[] = [];
  const joinable: boolean[] = []; // joinable[k]: words[k] and words[k+1] are separated by whitespace only
  let lastWord = -1;
  let onlyWs = false;
  tokens.forEach((t, i) => {
    if (!alive(t)) return;
    if (t.kind === "word") {
      if (lastWord >= 0) joinable[words.length - 1] = onlyWs;
      words.push(i);
      lastWord = i;
      onlyWs = true;
    } else if (t.kind !== "ws") {
      onlyWs = false;
    }
  });

  let tags: Map<number, string> | null = null;
  const tagOf = (i: number) => (tags ??= tagTokens(tokens)).get(i);

  // Collect matches first, decide on all of them against the same text.
  const actions: Array<{ from: number; to: number; rule: (typeof rules.phrases)[number] }> = [];
  for (let k = 0; k < words.length; ) {
    let node = rules.trie.next.get(norm(tokens[words[k]!]!.text));
    let best: { end: number; rule: NonNullable<typeof node>["rule"] } | null = null;
    let j = k;
    while (node) {
      if (node.rule) best = { end: j, rule: node.rule };
      if (j + 1 >= words.length || !joinable[j]) break;
      j++;
      node = node.next.get(norm(tokens[words[j]!]!.text));
    }
    if (best?.rule) {
      const r = best.rule;
      let ok = true;
      if (r.kind === "intensifier") {
        // Kept after a negation ("not quite finished"), before "a"/"much"
        // ("quite a few", "very much"), after "the" ("the very end"), and
        // when no word follows it in the same phrase ("Really?").
        const prev = k > 0 && joinable[k - 1] ? norm(tokens[words[k - 1]!]!.text) : null;
        const next = joinable[best.end] ? norm(tokens[words[best.end + 1]!]!.text) : null;
        if (prev && (isNegation(rules, prev) || rules.keepIntensifierAfter.has(prev))) ok = false;
        if (!next || rules.keepIntensifierBefore.has(next)) ok = false;
        // Stacked across a comma ("very, very good"): keep both.
        const before: Token[] = [];
        for (let i = words[k]! - 1; i >= 0 && before.length < 2; i--) {
          const t = tokens[i]!;
          if (alive(t) && t.kind !== "ws") before.unshift(t);
        }
        const comma = before[1];
        const w0 = before[0];
        if (comma?.text === "," && w0?.kind === "word" && norm(w0.text) === r.words[0]) ok = false;
      }
      if (ok && r.pos && tagOf(words[k]!) !== r.pos) ok = false;
      if (ok) {
        actions.push({ from: words[k]!, to: words[best.end]!, rule: r });
        k = best.end + 1;
        continue;
      }
    }
    k++;
  }

  const deleted: number[] = [];
  for (const { from, to, rule } of actions) {
    if (rule.kind === "replace") {
      change(tokens[from]!, matchCase(tokens[from]!.text, rule.output!), 1, rule.id);
      for (let i = from + 1; i <= to; i++) change(tokens[i]!, "", 1, rule.id);
      if (rule.output === "") deleted.push(from);
    } else {
      for (let i = from; i <= to; i++) change(tokens[i]!, "", 1, rule.id);
      deleted.push(from);
    }
  }
  cleanup(tokens, deleted, 1);
  return actions.length > 0;
}
