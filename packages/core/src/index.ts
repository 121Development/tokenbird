import { bold as applyBold, type BoldFormat } from "./bold.js";
import { applyGrammar } from "./grammar.js";
import { NullJudge, type SentenceJudge } from "./judge/index.js";
import { applyPhraseTable } from "./phrase-table.js";
import { applyRedundancy } from "./redundancy.js";
import { findReferenceSections } from "./references.js";
import { defaultRules } from "./rules/default.js";
import type { Rules } from "./rules.js";
import { countWords, render, segment, type Token } from "./segment.js";

export type Level = "light" | "aggressive";

export interface Options {
  /** Default "light": layer 1 only; "aggressive" adds layer 2. */
  level?: Level;
  /** Default false. */
  bold?: false | BoldFormat;
  /** Default none: layer 3 is skipped. */
  judge?: SentenceJudge;
  /** Default 0.7. */
  threshold?: number;
  /** Default: built-in English rules. */
  rules?: Rules;
  /** Layer 3 per-call timeout in ms. Default 2000. */
  judgeTimeoutMs?: number;
  /** Layer 3 parallel calls. Default 8. */
  judgeConcurrency?: number;
  /** Delete reference sections ("References", "Bibliography", ...) whole. Default false. */
  dropReferences?: boolean;
}

export interface Edit {
  layer: 1 | 2 | 3;
  /** e.g. "replace:due to the fact that" */
  rule: string;
  /** Offsets in the original text. */
  start: number;
  end: number;
  before: string;
  after: string;
}

export interface Result {
  text: string;
  edits: Edit[];
  judgeFailures: number;
  stats: {
    wordsBefore: number;
    wordsAfter: number;
    ratio: number;
    ms: number;
    /** Words removed as reference sections; present only with dropReferences. */
    referencesWords?: number;
  };
}

const MAX_PASSES = 4;

/** Layers 1 and 2, repeated until nothing changes so the result is idempotent. */
function runLocalLayers(tokens: Token[], level: Level, rules: Rules): void {
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;
    for (let i = 0; i < MAX_PASSES && applyPhraseTable(tokens, rules); i++) changed = true;
    if (level === "aggressive" && applyGrammar(tokens, rules)) changed = true;
    if (!changed) break;
  }
}

/** Build the edit log from the token states. */
export function collectEdits(tokens: Token[]): Edit[] {
  const edits: Edit[] = [];
  for (const t of tokens) {
    if (t.text === t.orig) continue;
    const last = edits[edits.length - 1];
    if (last && last.end === t.start && last.rule === t.rule && last.layer === t.layer) {
      last.end = t.end;
      last.before += t.orig;
      last.after += t.text;
    } else {
      edits.push({ layer: t.layer ?? 1, rule: t.rule ?? "unknown", start: t.start, end: t.end, before: t.orig, after: t.text });
    }
  }
  return edits;
}

/** Apply an edit log to the original text. */
export function applyEdits(original: string, edits: Edit[]): string {
  let out = "";
  let at = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    out += original.slice(at, e.start) + e.after;
    at = e.end;
  }
  return out + original.slice(at);
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export async function compress(text: string, options: Options = {}): Promise<Result> {
  const t0 = now();
  const level = options.level ?? "light";
  const rules = options.rules ?? defaultRules();
  const threshold = options.threshold ?? 0.7;
  if (!(threshold >= 0 && threshold <= 1)) throw new RangeError("threshold must be between 0 and 1");

  const tokens = segment(text);
  runLocalLayers(tokens, level, rules);

  // Before layer 3, so reference lists are never sent to the judge.
  let referencesWords: number | undefined;
  if (options.dropReferences) {
    referencesWords = 0;
    for (const span of findReferenceSections(text)) {
      referencesWords += countWords(text.slice(span.start, span.end));
      // At the end of the text, also drop the blank lines that led into it.
      let start = span.start;
      if (span.end === text.length) while (start > 0 && /\s/.test(text[start - 1]!)) start--;
      for (const t of tokens) {
        if (t.start >= start && t.end <= span.end && t.text !== "") {
          t.text = "";
          t.layer = 1;
          t.rule = "drop:references";
        }
      }
    }
  }

  let judgeFailures = 0;
  if (options.judge && !(options.judge instanceof NullJudge)) {
    judgeFailures = await applyRedundancy(tokens, options.judge, {
      threshold,
      timeoutMs: options.judgeTimeoutMs ?? 2000,
      concurrency: options.judgeConcurrency ?? 8,
    });
  }

  const compressed = render(tokens);
  const edits = collectEdits(tokens);
  const out = options.bold ? applyBold(compressed, options.bold) : compressed;
  const wordsBefore = countWords(text);
  const wordsAfter = countWords(compressed);
  return {
    text: out,
    edits,
    judgeFailures,
    stats: {
      wordsBefore,
      wordsAfter,
      ratio: wordsBefore ? Math.round((wordsAfter / wordsBefore) * 100) / 100 : 1,
      ms: Math.round(now() - t0),
      ...(referencesWords !== undefined ? { referencesWords } : {}),
    },
  };
}

export { bold, unbold, type BoldFormat } from "./bold.js";
export { MockJudge, NullJudge, JevJudge, JEV_MODEL, type JevRequest, type JevResponse, type JevTransport, type SentenceJudge } from "./judge/index.js";
export { compileRules, parseRules, RulesError, type Rules, type RulesSource } from "./rules.js";
export { defaultRules } from "./rules/default.js";
export { countWords, segment } from "./segment.js";
export { findReferenceSections, type Span } from "./references.js";
