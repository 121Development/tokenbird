import { describe, expect, it } from "vitest";
import { compress, countWords } from "../src/index.js";

// The acceptance target (10,000 words through layers 1, 2 and 4 in under 1 s
// of CPU) is measured on the deployed Worker. This local check guards against
// regressions with a looser bound so it does not flake on slow CI machines.
describe("speed", () => {
  it("compresses 10,000 words through layers 1, 2 and 4 quickly", async () => {
    const para =
      "It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time. ";
    const text = para.repeat(Math.ceil(10000 / 30));
    expect(countWords(text)).toBeGreaterThanOrEqual(10000);
    await compress("warm up the tagger", { level: "aggressive" });
    const t0 = performance.now();
    await compress(text, { level: "aggressive", bold: "markdown" });
    const ms = performance.now() - t0;
    console.log(`10k words, aggressive + bold: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });
});
