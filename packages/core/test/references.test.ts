import { describe, expect, it } from "vitest";
import { applyEdits, compress, findReferenceSections, MockJudge } from "../src/index.js";

const paper = [
  "# A paper",
  "",
  "Body text that stays.",
  "",
  "## 7\\. Conclusion",
  "",
  "It works.",
  "",
  "## References",
  "",
  "- (1) D. McIlroy. Unix pipes. 1978. https://example.com/pipes",
  "- (2) B. Kernighan and R. Pike. The Unix Programming Environment. 1984.",
  "",
  "## Appendix A",
  "",
  "Appendix text stays.",
].join("\n");

describe("findReferenceSections", () => {
  it("spans a heading to the next heading at the same level", () => {
    const [s] = findReferenceSections(paper);
    const cut = paper.slice(s!.start, s!.end);
    expect(cut.startsWith("## References")).toBe(true);
    expect(cut).toContain("Kernighan");
    expect(cut).not.toContain("Appendix");
  });
  it("accepts numbered and other titles", () => {
    for (const h of ["## 8. References", "## 8\\. References", "# VII Bibliography", "### Works Cited", "## References:"]) {
      expect(findReferenceSections(`Text.\n\n${h}\n\nSmith 2020.`)).toHaveLength(1);
    }
  });
  it("accepts a bare or bold title on its own paragraph and runs to the end", () => {
    const t = "Body.\n\n**References**\n\n[1] Smith. 2020.\n[2] Jones. 2021.";
    expect(findReferenceSections(t)).toEqual([{ start: 7, end: t.length }]);
  });
  it("leaves the word alone inside prose and in other headings", () => {
    expect(findReferenceSections("See the\nreferences below.\n\n## References to prior work in this field are rare")).toEqual([]);
    expect(findReferenceSections("Body.\n\n## Related references and notes on method\n\nText.")).toEqual([]);
  });
});

describe("compress with dropReferences", () => {
  it("is off by default", async () => {
    const r = await compress(paper);
    expect(r.text).toContain("Kernighan");
    expect(r.stats.referencesWords).toBeUndefined();
  });
  it("drops the section, keeps the rest and reports the words separately", async () => {
    const r = await compress(paper, { dropReferences: true });
    expect(r.text).not.toContain("References");
    expect(r.text).not.toContain("example.com");
    expect(r.text).toContain("Appendix text stays.");
    expect(r.text).toContain("It works.");
    expect(r.stats.referencesWords).toBe(19);
    expect(r.edits.some((e) => e.rule === "drop:references")).toBe(true);
    expect(applyEdits(paper, r.edits)).toBe(r.text);
  });
  it("reports 0 when there is no reference section", async () => {
    expect((await compress("Just text.", { dropReferences: true })).stats.referencesWords).toBe(0);
  });
  it("never sends a dropped section to the judge", async () => {
    const refs = "Body sentence one. Body sentence two.\n\n## References\n\nSmith wrote a book. Jones wrote another.";
    const judge = new MockJudge((i) => i.sentences.map(() => 0));
    await compress(refs, { dropReferences: true, judge });
    expect(judge.calls.flatMap((c) => c.sentences).join(" ")).not.toMatch(/Smith|Jones/);
  });
});
