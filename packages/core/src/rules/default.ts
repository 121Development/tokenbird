import { compileRules, type Rules } from "../rules.js";
import { en } from "./en.generated.js";

let cached: Rules | null = null;

/** The built-in English rules, compiled once. */
export function defaultRules(): Rules {
  return (cached ??= compileRules(en));
}
