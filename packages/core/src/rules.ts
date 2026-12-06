import { parse } from "yaml";
import { norm } from "./segment.js";

/** Rules as written in rules/<lang>.yaml. */
export interface RulesSource {
  language: string;
  protect: Record<string, string[]>;
  delete: Array<string | { word: string; pos: string }>;
  intensifiers: string[];
  replace: Record<string, string>;
  keep_intensifier_before: string[];
  keep_intensifier_after: string[];
  keep_article_before: string[];
  keep_article_after: string[];
  keep_article_after_of: string[];
  that_verbs: string[];
}

export type RuleKind = "delete" | "intensifier" | "replace";

export interface PhraseRule {
  kind: RuleKind;
  /** Normalised words of the phrase. */
  words: string[];
  phrase: string;
  /** Replacement text for "replace" rules. */
  output?: string;
  /** Required part-of-speech tag, for single-word deletes. */
  pos?: string;
  /** Rule id used in the edit log, e.g. "replace:in order to". */
  id: string;
}

interface TrieNode {
  next: Map<string, TrieNode>;
  rule?: PhraseRule;
}

export interface Rules {
  language: string;
  source: RulesSource;
  protected: Set<string>;
  negations: Set<string>;
  phrases: PhraseRule[];
  trie: TrieNode;
  keepIntensifierBefore: Set<string>;
  keepIntensifierAfter: Set<string>;
  keepArticleBefore: Set<string>;
  keepArticleAfter: Set<string>;
  keepArticleAfterOf: Set<string>;
  thatVerbs: Set<string>;
}

export class RulesError extends Error {}

const words = (s: string) => norm(s).trim().split(/\s+/).filter(Boolean);

/** Parse a rules YAML document and compile it. */
export function parseRules(yamlText: string): Rules {
  return compileRules(parse(yamlText) as RulesSource);
}

/** Validate a rules object and compile it into a matcher. Throws RulesError. */
export function compileRules(src: RulesSource): Rules {
  const need = <K extends keyof RulesSource>(k: K) => {
    if (src[k] === undefined || src[k] === null) throw new RulesError(`rules: missing "${String(k)}"`);
    return src[k];
  };
  const language = need("language");
  const protectSrc = need("protect");
  const protectedWords = new Set<string>();
  for (const list of Object.values(protectSrc)) for (const w of list) protectedWords.add(norm(String(w)));
  const negations = new Set((protectSrc["negations"] ?? []).map((w) => norm(String(w))));

  const phrases: PhraseRule[] = [];
  const seen = new Map<string, string>();
  const add = (r: PhraseRule) => {
    const key = r.words.join(" ");
    if (!key) throw new RulesError(`rules: empty phrase in ${r.kind}`);
    if (seen.has(key)) throw new RulesError(`rules: "${key}" appears in both ${seen.get(key)} and ${r.kind}`);
    seen.set(key, r.kind);
    phrases.push(r);
  };

  for (const entry of need("delete")) {
    const phrase = typeof entry === "string" ? entry : entry.word;
    const pos = typeof entry === "string" ? undefined : entry.pos;
    const w = words(phrase);
    if (w.length === 1 && protectedWords.has(w[0]!))
      throw new RulesError(`rules: delete entry "${phrase}" is a protected word`);
    if (pos && w.length !== 1) throw new RulesError(`rules: pos condition on multi-word entry "${phrase}"`);
    add({ kind: "delete", words: w, phrase, pos, id: `delete:${phrase}` });
  }
  for (const phrase of need("intensifiers")) {
    const w = words(phrase);
    if (w.some((x) => protectedWords.has(x)))
      throw new RulesError(`rules: intensifier "${phrase}" contains a protected word`);
    add({ kind: "intensifier", words: w, phrase, id: `intensifier:${phrase}` });
  }
  for (const [phrase, output] of Object.entries(need("replace"))) {
    add({ kind: "replace", words: words(phrase), phrase, output: String(output), id: `replace:${phrase}` });
  }

  // Build the trie.
  const trie: TrieNode = { next: new Map() };
  for (const r of phrases) {
    let node = trie;
    for (const w of r.words) {
      let n = node.next.get(w);
      if (!n) node.next.set(w, (n = { next: new Map() }));
      node = n;
    }
    node.rule = r;
  }

  // Idempotence: no replacement output may contain another rule's phrase.
  for (const r of phrases) {
    if (r.kind !== "replace") continue;
    const out = words(r.output!);
    for (let i = 0; i < out.length; i++) {
      let node: TrieNode | undefined = trie;
      for (let j = i; j < out.length && node; j++) {
        node = node.next.get(out[j]!);
        if (node?.rule)
          throw new RulesError(`rules: output of "${r.phrase}" ("${r.output}") matches rule "${node.rule.phrase}"`);
      }
    }
  }

  return {
    language,
    source: src,
    protected: protectedWords,
    negations,
    phrases,
    trie,
    keepIntensifierBefore: new Set(need("keep_intensifier_before").map(norm)),
    keepIntensifierAfter: new Set(need("keep_intensifier_after").map(norm)),
    keepArticleBefore: new Set(need("keep_article_before").map(norm)),
    keepArticleAfter: new Set(need("keep_article_after").map(norm)),
    keepArticleAfterOf: new Set(need("keep_article_after_of").map(norm)),
    thatVerbs: new Set(need("that_verbs").map(norm)),
  };
}
