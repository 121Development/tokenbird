import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { applyEdits, compress, defaultRules, unbold, type Level } from "../src/index.js";
import { norm } from "../src/segment.js";

const golden = parse(readFileSync(new URL("./golden/en.yaml", import.meta.url), "utf8")) as Array<{ input: string }>;

const corpus = [
  ...golden.map((g) => g.input),
  `# Release notes

Basically, the new version is very fast. It is important to note that, in fact, the
majority of users will not notice the change. In order to upgrade, run \`npm install tokenbird@2\`
and read https://example.com/docs/in-order-to?basically=1 before you start.

- The cache is quite a lot smaller than before.
- We just made a decision to drop support for Node 16, because it is no longer maintained.
- "Actually," she said, "the very first build was really slow."

\`\`\`sh
# in order to build, basically run:
make all
\`\`\`

<p>The <b>very</b> old API</p> remains available. Each and every call is logged, and
we found that the logs were never read. Due to the fact that disks fill up, we rotate them
on a daily basis. Can't we do better? We cannot, unless we utilize more servers.`,
];

const levels: Level[] = ["light", "aggressive"];

/** Phrases of multi-word rules: protected words inside them may go. */
function ruleSpans(text: string): Array<[number, number]> {
  const rules = defaultRules();
  const spans: Array<[number, number]> = [];
  const lower = norm(text);
  for (const r of rules.phrases) {
    if (r.words.length < 2) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}'])${r.words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}(?![\\p{L}\\p{N}])`, "gu");
    for (const m of lower.matchAll(re)) spans.push([m.index!, m.index! + m[0].length]);
  }
  return spans;
}

const wordsOf = (s: string) => [...s.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)].map((m) => ({ w: norm(m[0]), i: m.index! }));

describe("properties", () => {
  for (const level of levels) {
    it(`protected words survive outside rule phrases (${level})`, async () => {
      const protectedWords = defaultRules().protected;
      for (const text of corpus) {
        const spans = ruleSpans(text);
        const expected = wordsOf(text)
          .filter(({ w, i }) => (protectedWords.has(w) || w.endsWith("n't")) && !spans.some(([a, b]) => i >= a && i < b))
          .map(({ w }) => w);
        const out = wordsOf((await compress(text, { level })).text).map(({ w }) => w);
        // Every expected protected word appears, in order, in the output.
        let j = 0;
        for (const w of out) if (j < expected.length && w === expected[j]) j++;
        expect(expected.slice(j), text.slice(0, 60)).toEqual([]);
      }
    });

    it(`protected spans come out byte-identical (${level})`, async () => {
      const text = corpus[corpus.length - 1]!;
      const out = (await compress(text, { level })).text;
      for (const span of [
        "`npm install tokenbird@2`",
        "https://example.com/docs/in-order-to?basically=1",
        "```sh\n# in order to build, basically run:\nmake all\n```",
        "<p>",
        "<b>",
      ])
        expect(out).toContain(span);
    });

    it(`is idempotent (${level})`, async () => {
      for (const text of corpus) {
        const once = (await compress(text, { level })).text;
        const twice = (await compress(once, { level })).text;
        expect(twice, text.slice(0, 60)).toBe(once);
      }
    });

    it(`is deterministic (${level})`, async () => {
      for (const text of corpus) {
        const a = await compress(text, { level });
        const b = await compress(text, { level });
        expect(a.text).toBe(b.text);
        expect(a.edits).toEqual(b.edits);
      }
    });

    it(`edit log reproduces the text (${level})`, async () => {
      for (const text of corpus) {
        const r = await compress(text, { level });
        expect(applyEdits(text, r.edits)).toBe(r.text);
        for (const e of r.edits) expect(text.slice(e.start, e.end)).toBe(e.before);
      }
    });

    for (const format of ["markdown", "html"] as const) {
      it(`bolding invariant, ${format} (${level})`, async () => {
        for (const text of corpus) {
          const plain = (await compress(text, { level })).text;
          const bolded = (await compress(text, { level, bold: format })).text;
          expect(unbold(bolded, format)).toBe(plain);
        }
      });
    }
  }

  it("edit log names layer and rule", async () => {
    const r = await compress("In order to win, the team basically trained.", { level: "aggressive" });
    expect(r.edits).toContainEqual(expect.objectContaining({ layer: 1, rule: "replace:in order to", before: "In order to", after: "To" }));
    expect(r.edits).toContainEqual(expect.objectContaining({ layer: 1, rule: "delete:basically", before: "basically" }));
    expect(r.edits).toContainEqual(expect.objectContaining({ layer: 2, rule: "article:the", before: "the" }));
  });
});
