import { describe, expect, it } from "vitest";
import { compress, JevJudge, MockJudge, NullJudge, type SentenceJudge } from "../src/index.js";

const para = "The build failed on Monday. It failed. Nobody was happy about it.";

describe("layer 3: redundancy pass", () => {
  it("drops sentences at or above the threshold", async () => {
    const judge = new MockJudge([[0.1, 0.95, 0.2]]);
    const r = await compress("The build failed. It really failed. Nobody was happy.", { judge });
    expect(r.text).toBe("The build failed. Nobody was happy.");
    expect(r.edits.some((e) => e.layer === 3)).toBe(true);
  });
  it("keeps sentences below the threshold, and honours a custom threshold", async () => {
    const text = "The build failed. It failed. Nobody was happy.";
    expect((await compress(text, { judge: new MockJudge([[0, 0.89, 0]]) })).text).toBe(text);
    expect((await compress(text, { judge: new MockJudge([[0, 0.89, 0]]), threshold: 0.8 })).text).toBe(
      "The build failed. Nobody was happy.",
    );
  });
  it("guard: never drops a sentence with a numeral", async () => {
    const r = await compress(para, { judge: new MockJudge([[0.99, 0, 0]]) });
    expect(r.text).toBe(para);
  });
  it("guard: never drops a sentence with a proper noun found nowhere else", async () => {
    const text = "The build failed. Alice fixed it. Then it passed.";
    expect((await compress(text, { judge: new MockJudge([[0, 0.99, 0]]) })).text).toBe(text);
    const text2 = "Alice saw the build fail. Alice fixed it. Then it passed.";
    expect((await compress(text2, { judge: new MockJudge([[0, 0.99, 0]]) })).text).toBe(
      "Alice saw the build fail. Then it passed.",
    );
  });
  it("guard: never drops every sentence of a paragraph", async () => {
    const r = await compress("One thing broke. Another thing broke. A third thing broke.", {
      judge: new MockJudge([[0.95, 0.91, 0.99]]),
    });
    expect(r.text).toBe("Another thing broke.");
  });
  it("skips one-sentence paragraphs and passes the preceding paragraph as context", async () => {
    const judge = new MockJudge(() => [0, 0]);
    await compress("Intro line.\n\nFirst point. Second point.\n\nSolo.", { judge });
    expect(judge.calls).toEqual([{ sentences: ["First point.", "Second point."], context: "Intro line." }]);
  });
  it("a judge error keeps the paragraph and is counted", async () => {
    const judge: SentenceJudge = { judge: async () => Promise.reject(new Error("boom")) };
    const text = "The build failed. It failed.\n\nThen it passed. It passed again.";
    const r = await compress(text, { judge });
    expect(r.text).toBe(text);
    expect(r.judgeFailures).toBe(2);
  });
  it("a judge timeout keeps the paragraph and is counted", async () => {
    const judge: SentenceJudge = { judge: () => new Promise((res) => setTimeout(() => res([1, 1]), 200)) };
    const text = "The build failed. It failed.";
    const r = await compress(text, { judge, judgeTimeoutMs: 20 });
    expect(r.text).toBe(text);
    expect(r.judgeFailures).toBe(1);
  });
  it("a malformed judge response is a failure", async () => {
    const r = await compress("The build failed. Nobody was happy.", { judge: new MockJudge([[1]]) });
    expect(r.judgeFailures).toBe(1);
  });
  it("NullJudge drops nothing", async () => {
    const r = await compress(para, { judge: new NullJudge() });
    expect(r.text).toBe(para);
  });
  it("JevJudge sends one noul question per sentence and reads the probabilities", async () => {
    const seen: any[] = [];
    const judge = new JevJudge(async (req) => {
      seen.push(req);
      return { answers: { s1: { type: "noul", noul: 0.1 }, s2: { type: "noul", noul: 0.97 }, s3: { type: "noul", noul: 0.2 } } };
    });
    const r = await compress("Intro here.\n\nThe build failed. It really failed. Nobody was happy.", { judge });
    expect(r.text).toBe("Intro here.\n\nThe build failed. Nobody was happy.");
    expect(seen).toHaveLength(1);
    expect(seen[0].model).toBe("typesafe/jev");
    expect(Object.keys(seen[0].questions)).toEqual(["s1", "s2", "s3"]);
    expect(seen[0].questions.s2.type).toBe("noul");
    expect(seen[0].state).toContain("Context (the paragraph before):\nIntro here.");
    expect(seen[0].state).toContain("[2] It failed."); // layer 1 ran first
  });
  it("JevJudge failures keep the text", async () => {
    expect(() => new JevJudge(undefined as never)).toThrow();
    const missing = new JevJudge(async () => ({ answers: { s1: { type: "noul", noul: 0.1 } } }));
    const r = await compress(para, { judge: missing });
    expect(r.text).toBe(para);
    expect(r.judgeFailures).toBe(1);
    const down = new JevJudge(async () => {
      throw new Error("503");
    });
    expect((await compress(para, { judge: down })).judgeFailures).toBe(1);
  });
  it("limits parallel calls", async () => {
    let active = 0;
    let peak = 0;
    const judge: SentenceJudge = {
      judge: async ({ sentences }) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return sentences.map(() => 0);
      },
    };
    const text = Array.from({ length: 20 }, (_, i) => `Point one here. Point two here.`).join("\n\n");
    await compress(text, { judge, judgeConcurrency: 3 });
    expect(peak).toBe(3);
  });
});
