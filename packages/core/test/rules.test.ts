import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { compileRules, defaultRules, parseRules, RulesError, type RulesSource } from "../src/index.js";
import { generate } from "../scripts/gen-rules.js";

const yamlText = readFileSync(new URL("../rules/en.yaml", import.meta.url), "utf8");
const base = () => parse(yamlText) as RulesSource;

describe("rules", () => {
  it("built-in rules load and have 150-300 entries", () => {
    const n = defaultRules().phrases.length;
    expect(n).toBeGreaterThanOrEqual(150);
    expect(n).toBeLessThanOrEqual(300);
  });
  it("generated rules module is up to date (run pnpm gen:rules)", () => {
    const current = readFileSync(new URL("../src/rules/en.generated.ts", import.meta.url), "utf8");
    expect(current).toBe(generate());
  });
  it("parses YAML", () => expect(parseRules(yamlText).language).toBe("en"));
  it("rejects a delete entry that is a protected word", () => {
    const src = base();
    src.delete.push("never");
    expect(() => compileRules(src)).toThrow(RulesError);
  });
  it("rejects a replacement whose output matches another rule", () => {
    const src = base();
    src.replace["at once"] = "basically";
    expect(() => compileRules(src)).toThrow(/matches rule/);
  });
  it("rejects a phrase listed twice", () => {
    const src = base();
    src.intensifiers.push("basically");
    expect(() => compileRules(src)).toThrow(/appears in both/);
  });
  it("rejects missing sections", () => {
    const src = base() as Partial<RulesSource>;
    delete src.replace;
    expect(() => compileRules(src as RulesSource)).toThrow(/missing "replace"/);
  });
  it("custom rules are used instead of the built-in ones", async () => {
    const { compress } = await import("../src/index.js");
    const src = base();
    src.replace["the launch"] = "launch day";
    const r = await compress("We moved the launch.", { rules: compileRules(src) });
    expect(r.text).toBe("We moved launch day.");
  });
});
