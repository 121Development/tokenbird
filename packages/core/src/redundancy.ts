import { change, cleanup } from "./cleanup.js";
import type { SentenceJudge } from "./judge/index.js";
import { alive, type Token } from "./segment.js";
import { sentenceSpans, tagText } from "./tagger.js";

export interface RedundancyOptions {
  threshold: number;
  timeoutMs: number;
  concurrency: number;
}

interface Para {
  start: number;
  end: number;
  text: string;
  hasProtected: boolean;
  prose: boolean;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("judge timeout")), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  });
  await Promise.all(workers);
}

/**
 * Layer 3: drop sentences the judge marks as removable. A judge failure keeps
 * the paragraph unchanged and is counted; it never fails the run.
 * Returns the number of judge failures.
 */
export async function applyRedundancy(tokens: Token[], judge: SentenceJudge, opts: RedundancyOptions): Promise<number> {
  // Current text, with a map from current offset to token index.
  let text = "";
  const owner: number[] = [];
  tokens.forEach((t, i) => {
    for (let c = 0; c < t.text.length; c++) owner.push(i);
    text += t.text;
  });
  const protectedAt = (a: number, b: number) => {
    for (let c = a; c < b; c++) if (tokens[owner[c]!]!.kind === "protected") return true;
    return false;
  };

  // Paragraphs: separated by blank lines.
  const paras: Para[] = [];
  const re = /\S[\s\S]*?(?=\n[ \t]*\n|$(?![\s\S]))/g;
  for (const m of text.matchAll(re)) {
    const s = m.index!;
    const body = m[0].replace(/\s+$/, "");
    const lines = body.split("\n");
    const prose = !lines.some((l) => /^\s*([#>|]|[-*+]\s|\d+[.)]\s|```|~~~)/.test(l));
    paras.push({ start: s, end: s + body.length, text: body, hasProtected: protectedAt(s, s + body.length), prose });
  }

  // Proper nouns and how often each appears in the document.
  const propnCount = new Map<string, number>();
  const tagged = tagText(text);
  for (const t of tagged) if (t.pos === "PROPN") propnCount.set(t.value, (propnCount.get(t.value) ?? 0) + 1);
  const propnIn = (a: number, b: number) => tagged.filter((t) => t.pos === "PROPN" && t.start >= a && t.end <= b);

  let failures = 0;
  const drops: Array<{ start: number; end: number; p: number }> = [];

  const jobs = paras
    .map((p, idx) => ({ p, idx }))
    .filter(({ p }) => p.prose);
  await pool(jobs, opts.concurrency, async ({ p, idx }) => {
    const spans = sentenceSpans(p.text).map(([a, b]) => [a + p.start, b + p.start] as [number, number]);
    if (spans.length < 2) return;
    const sentences = spans.map(([a, b]) => text.slice(a, b));
    const context = idx > 0 ? paras[idx - 1]!.text : "";
    let probs: number[];
    try {
      probs = await withTimeout(judge.judge({ sentences, context }), opts.timeoutMs);
      if (!Array.isArray(probs) || probs.length !== sentences.length || probs.some((x) => typeof x !== "number" || Number.isNaN(x)))
        throw new Error("judge returned a malformed response");
    } catch {
      failures++;
      return;
    }
    const candidates: number[] = [];
    spans.forEach(([a, b], i) => {
      if (probs[i]! < opts.threshold) return;
      const s = sentences[i]!;
      if (/\p{N}/u.test(s)) return; // guard: numerals
      if (protectedAt(a, b)) return; // guard: code, links
      if (propnIn(a, b).some((t) => (propnCount.get(t.value) ?? 0) < 2)) return; // guard: unique proper noun
      candidates.push(i);
    });
    if (candidates.length === spans.length) {
      // Never drop every sentence: keep the one with the lowest probability.
      let keep = 0;
      for (let i = 1; i < spans.length; i++) if (probs[i]! < probs[keep]!) keep = i;
      candidates.splice(candidates.indexOf(keep), 1);
    }
    for (const i of candidates) drops.push({ start: spans[i]![0], end: spans[i]![1], p: probs[i]! });
  });

  const deleted: number[] = [];
  for (const d of drops) {
    const first = owner[d.start]!;
    const last = owner[d.end - 1]!;
    for (let i = first; i <= last; i++) {
      if (alive(tokens[i]!)) change(tokens[i]!, "", 3, `redundant:${d.p.toFixed(2)}`);
    }
    deleted.push(first);
  }
  cleanup(tokens, deleted, 3);
  return failures;
}
