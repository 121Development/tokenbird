import type { SentenceJudge } from "./index.js";

/** A Jev decision request (see TypeSafe's Jev docs: state + typed questions). */
export interface JevRequest {
  model: string;
  state: string | Record<string, unknown>;
  questions: Record<string, { type: "noul"; instructions: string; criteria?: { true: string; false: string } }>;
}

/** A Jev decision response. `noul` answers are the probability of "yes", 0 to 1. */
export interface JevResponse {
  model?: string;
  answers: Record<string, { type: string; noul?: number }>;
}

/** Sends one request to Jev. The Worker supplies this (HTTP to TypeSafe's API). */
export type JevTransport = (request: JevRequest) => Promise<JevResponse>;

/** TypeSafe's alias for the current Jev release. */
export const JEV_MODEL = "jev-latest";

const QUESTION =
  "Can sentence [N] be removed from the paragraph without losing information the reader needs? " +
  "Answer yes only if everything it says is already stated elsewhere in the paragraph or the context, or it adds nothing.";

/**
 * Adapter for Jev, TypeSafe AI's decision model. One request per paragraph:
 * the state holds the context paragraph and the numbered sentences, and there
 * is one yes/no ("noul") question per sentence. Jev returns calibrated
 * probabilities and cannot generate text.
 */
export class JevJudge implements SentenceJudge {
  constructor(
    private readonly transport: JevTransport,
    private readonly model: string = JEV_MODEL,
  ) {
    if (typeof transport !== "function") throw new Error("JevJudge: missing transport");
  }

  static buildRequest(input: { sentences: string[]; context: string }, model: string = JEV_MODEL): JevRequest {
    const numbered = input.sentences.map((s, i) => `[${i + 1}] ${s}`).join("\n");
    const state =
      (input.context ? `Context (the paragraph before):\n${input.context}\n\n` : "") + `Paragraph, one numbered sentence per line:\n${numbered}`;
    const questions: JevRequest["questions"] = {};
    input.sentences.forEach((_, i) => {
      questions[`s${i + 1}`] = {
        type: "noul",
        instructions: QUESTION.replace("[N]", `[${i + 1}]`),
        criteria: {
          true: "The sentence is redundant: removing it loses no information.",
          false: "The sentence carries information the reader needs.",
        },
      };
    });
    return { model, state, questions };
  }

  async judge(input: { sentences: string[]; context: string }): Promise<number[]> {
    const res = await this.transport(JevJudge.buildRequest(input, this.model));
    return input.sentences.map((_, i) => {
      const p = res?.answers?.[`s${i + 1}`]?.noul;
      if (typeof p !== "number" || !(p >= 0 && p <= 1)) throw new Error("JevJudge: malformed answer");
      return p;
    });
  }
}
