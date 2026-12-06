import type { SentenceJudge } from "./index.js";

/**
 * Adapter for Jev, TypeSafe AI's decision model.
 *
 * STUB. The public announcement does not document the query schema,
 * authentication or rate limits, and the plan says not to guess the API
 * shape. Until the Jev docs and an API key are available this adapter throws,
 * which the redundancy pass records as a judge failure and keeps the text.
 *
 * Intended query: the state is the paragraph with numbered sentences plus the
 * context paragraph; one boolean question per sentence, "Can this sentence be
 * removed without losing information the reader needs?"
 */
export class JevJudge implements SentenceJudge {
  constructor(private readonly apiKey: string) {
    if (!apiKey) throw new Error("JevJudge: missing API key");
  }
  async judge(_input: { sentences: string[]; context: string }): Promise<number[]> {
    throw new Error("JevJudge: not implemented until the Jev API is documented");
  }
}
