#!/usr/bin/env node
// Small CLI for local use: tokenbird [--aggressive] [--bold markdown|html] [--edits] [file]
// Reads the file, or stdin when no file is given, and prints the compressed text.
import { readFileSync } from "node:fs";
import { compress, type Level } from "./index.js";

const args = process.argv.slice(2);
let level: Level = "light";
let bold: false | "markdown" | "html" = false;
let showEdits = false;
let file: string | undefined;
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--aggressive") level = "aggressive";
  else if (a === "--bold") {
    const v = args[++i];
    if (v !== "markdown" && v !== "html") throw new Error("--bold takes markdown or html");
    bold = v;
  } else if (a === "--edits") showEdits = true;
  else if (a === "-h" || a === "--help") {
    console.log("usage: tokenbird [--aggressive] [--bold markdown|html] [--edits] [file]");
    process.exit(0);
  } else file = a;
}

const input = readFileSync(file ?? 0, "utf8");
const r = await compress(input, { level, bold });
process.stdout.write(r.text.endsWith("\n") ? r.text : r.text + "\n");
const { wordsBefore, wordsAfter, ratio, ms } = r.stats;
console.error(`${wordsBefore} → ${wordsAfter} words (ratio ${ratio}, ${ms} ms)`);
if (showEdits) for (const e of r.edits) console.error(`L${e.layer} ${e.rule}: ${JSON.stringify(e.before)} → ${JSON.stringify(e.after)}`);
