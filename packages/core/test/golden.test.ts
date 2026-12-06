import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { compress } from "../src/index.js";

interface Golden {
  family: string;
  input: string;
  light: string;
  aggressive: string;
}

const golden = parse(readFileSync(new URL("./golden/en.yaml", import.meta.url), "utf8")) as Golden[];

describe("golden pairs", () => {
  it("has at least 30 pairs", () => expect(golden.length).toBeGreaterThanOrEqual(30));
  for (const g of golden) {
    it(`[${g.family}] light: ${g.input.slice(0, 50)}`, async () => {
      expect((await compress(g.input)).text).toBe(g.light);
    });
    it(`[${g.family}] aggressive: ${g.input.slice(0, 50)}`, async () => {
      expect((await compress(g.input, { level: "aggressive" })).text).toBe(g.aggressive);
    });
  }
});

describe("plan examples", () => {
  const input =
    "It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time.";
  it("counts words as the plan does", async () => {
    const r = await compress(input);
    expect(r.stats.wordsBefore).toBe(30);
    expect(r.stats.wordsAfter).toBe(16);
    expect((await compress(input, { level: "aggressive" })).stats.wordsAfter).toBe(13);
  });
  it("bolds the aggressive output in Markdown", async () => {
    const r = await compress(input, { level: "aggressive", bold: "markdown" });
    expect(r.text).toBe(
      "**T**eam **d**ecided **t**o **d**elay **l**aunch **b**ecause **t**esting **h**ad **n**ot **b**een **c**ompleted **i**n **t**ime.",
    );
  });
  it("matches the API example", async () => {
    const r = await compress("It is important to note that the team basically made a decision to delay the launch.");
    expect(r.text).toBe("The team decided to delay the launch.");
    expect(r.stats).toMatchObject({ wordsBefore: 16, wordsAfter: 7, ratio: 0.44 });
    expect(r.judgeFailures).toBe(0);
  });
});
