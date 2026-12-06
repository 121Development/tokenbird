import winkNLP from "wink-nlp";
import model from "wink-eng-lite-web-model";
import type { Token } from "./segment.js";

type Nlp = ReturnType<typeof winkNLP>;
let nlp: Nlp | null = null;

/** The wink-nlp instance, loaded on first use. */
export function getNlp(): Nlp {
  if (!nlp) nlp = winkNLP(model);
  return nlp;
}

export interface Tagged {
  value: string;
  pos: string;
  start: number;
  end: number;
}

/** Tag text and map each wink token back to its offset in the text. */
export function tagText(text: string): Tagged[] {
  const n = getNlp();
  const doc = n.readDoc(text);
  const values = doc.tokens().out(n.its.value) as string[];
  const pos = doc.tokens().out(n.its.pos) as string[];
  const out: Tagged[] = [];
  let cursor = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    const at = text.indexOf(v, cursor);
    if (at < 0) continue;
    out.push({ value: v, pos: pos[i]!, start: at, end: at + v.length });
    cursor = at + v.length;
  }
  // Correction: an adverb directly before a noun is adjectival ("a just decision",
  // "just decision"). Treat it as ADJ so adverb-only deletions leave it alone.
  for (let i = 0; i + 1 < out.length; i++) {
    if (out[i]!.pos === "ADV" && (out[i + 1]!.pos === "NOUN" || out[i + 1]!.pos === "PROPN")) out[i]!.pos = "ADJ";
  }
  return out;
}

/**
 * Tag the document's current text. Returns, per token index, the tag of the
 * wink token that starts where the token starts (live word tokens only).
 */
export function tagTokens(tokens: Token[]): Map<number, string> {
  let text = "";
  const startOf = new Map<number, number>();
  tokens.forEach((t, i) => {
    if (t.kind === "word" && t.text) startOf.set(text.length, i);
    text += t.kind === "protected" ? " ".repeat(t.text.length) : t.text;
  });
  const result = new Map<number, string>();
  for (const tg of tagText(text)) {
    const idx = startOf.get(tg.start);
    if (idx !== undefined) result.set(idx, tg.pos);
  }
  return result;
}

/** Split text into sentences; returns [start, end) offsets. */
export function sentenceSpans(text: string): Array<[number, number]> {
  const n = getNlp();
  const sents = n.readDoc(text).sentences().out() as string[];
  const spans: Array<[number, number]> = [];
  let cursor = 0;
  for (const s of sents) {
    const probe = s.trim();
    const at = text.indexOf(probe, cursor);
    if (at < 0) continue;
    spans.push([at, at + probe.length]);
    cursor = at + probe.length;
  }
  return spans;
}
