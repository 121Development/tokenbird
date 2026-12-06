/** Scores sentences for removal. One call per paragraph. */
export interface SentenceJudge {
  /** Returns, per sentence, the probability that it can be dropped. */
  judge(input: { sentences: string[]; context: string }): Promise<number[]>;
}

/** Default judge: nothing can be dropped. */
export class NullJudge implements SentenceJudge {
  async judge(input: { sentences: string[] }): Promise<number[]> {
    return input.sentences.map(() => 0);
  }
}

export type MockScript =
  | number[][]
  | ((input: { sentences: string[]; context: string }) => number[] | Promise<number[]>);

/** Test judge: returns scripted probabilities, one array per call in order, or from a function. */
export class MockJudge implements SentenceJudge {
  calls: Array<{ sentences: string[]; context: string }> = [];
  constructor(private script: MockScript) {}
  async judge(input: { sentences: string[]; context: string }): Promise<number[]> {
    this.calls.push(input);
    if (typeof this.script === "function") return this.script(input);
    const next = this.script[this.calls.length - 1];
    if (!next) throw new Error("MockJudge: no scripted response");
    return next;
  }
}

export { JevJudge, JEV_MODEL, type JevRequest, type JevResponse, type JevTransport } from "./jev.js";
