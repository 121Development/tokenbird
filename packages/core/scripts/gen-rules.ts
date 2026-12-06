// Generates src/rules/en.generated.ts from rules/en.yaml, so the library
// receives rules as a parsed object and never needs file access.
// Run: pnpm gen:rules (tests fail if the generated file is stale).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { compileRules } from "../src/rules.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export function generate(): string {
  const src = parse(readFileSync(join(root, "rules/en.yaml"), "utf8"));
  compileRules(src); // validate
  return (
    "// Generated from rules/en.yaml by scripts/gen-rules.ts. Do not edit.\n" +
    'import type { RulesSource } from "../rules.js";\n\n' +
    `export const en: RulesSource = ${JSON.stringify(src, null, 2)};\n`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(root, "src/rules/en.generated.ts"), generate());
  console.log("wrote src/rules/en.generated.ts");
}
