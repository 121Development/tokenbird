import { compress as coreCompress, countWords, type SentenceJudge } from "@tokenbird/core";
import type { Config } from "./config.js";
import { ApiError } from "./errors.js";
import type { Converter } from "./extract/convert.js";
import { extractFile } from "./extract/file.js";
import { extractUrl, type UrlDeps } from "./extract/url.js";
import type { Limits } from "./limits.js";
import type { CompressOptions } from "./schemas.js";

export type Input =
  | { kind: "text"; text: string }
  | { kind: "url"; url: string }
  | { kind: "file"; name: string; bytes: Uint8Array; maxBytes?: number };

export interface Source {
  kind: "text" | "url" | "file";
  name?: string;
  url?: string;
  title?: string;
  extraction?: "direct" | "converted" | "readability" | "rendered";
}

export interface ServiceDeps {
  config: Config;
  limits: Limits;
  convert: Converter;
  url: Omit<UrlDeps, "convert" | "allowRender" | "onHost" | "timeoutMs" | "maxRedirects" | "maxBytes" | "minWords">;
  /** Returns the configured judge, or undefined when none is configured. */
  judge: () => SentenceJudge | undefined;
  /** Receives metrics only: sizes, timings, codes. Never document text. */
  log: (entry: Record<string, string | number | boolean>) => void;
}

/** Turn an input into Markdown text. Shared by the API and MCP. */
export async function extract(input: Input, deps: ServiceDeps): Promise<{ text: string; source: Source }> {
  const { config, limits } = deps;
  let text: string;
  let source: Source;
  if (input.kind === "text") {
    await limits.check("text");
    if (!input.text.trim()) throw new ApiError("no_text");
    text = input.text;
    source = { kind: "text" };
  } else if (input.kind === "file") {
    await limits.check("file");
    const r = await extractFile(input.name, input.bytes, input.maxBytes ?? config.maxFileBytes, deps.convert);
    text = r.text;
    source = { kind: "file", name: input.name, extraction: r.extraction };
  } else {
    await limits.check("url");
    const r = await extractUrl(input.url, {
      ...deps.url,
      convert: deps.convert,
      onHost: (h) => limits.host(h),
      allowRender: async () => {
        await limits.check("render");
        return true;
      },
      timeoutMs: config.fetchTimeoutMs,
      maxRedirects: config.maxRedirects,
      maxBytes: config.maxPageBytes,
      minWords: config.renderMinWords,
    });
    text = r.text;
    source = { kind: "url", url: r.url, title: r.title || undefined, extraction: r.extraction };
  }
  if (countWords(text) > config.maxWords) throw new ApiError("too_large", `The text is over ${config.maxWords.toLocaleString("en")} words.`);
  return { text, source };
}

export interface CompressOutput {
  text: string;
  source: Source;
  stats: { wordsBefore: number; wordsAfter: number; ratio: number; ms: number; referencesWords?: number };
  judgeFailures: number;
  edits?: Array<{ layer: 1 | 2 | 3; rule: string; start: number; end: number; before: string; after: string }>;
  original?: string;
}

export async function compress(input: Input, options: CompressOptions, deps: ServiceDeps): Promise<CompressOutput> {
  const t0 = Date.now();
  let judge: SentenceJudge | undefined;
  if (options.judge === "jev") {
    if (!deps.config.enabled.judge) throw new ApiError("disabled");
    judge = deps.judge();
    if (!judge) throw new ApiError("judge_unavailable");
  }
  const { text, source } = await extract(input, deps);
  if (judge) await deps.limits.check("judge");
  const r = await coreCompress(text, {
    level: options.level,
    bold: options.bold,
    judge,
    threshold: options.threshold,
    judgeTimeoutMs: deps.config.judgeTimeoutMs,
    judgeConcurrency: deps.config.judgeConcurrency,
    dropReferences: options.dropReferences,
  });
  const out: CompressOutput = {
    text: r.text,
    source,
    stats: { ...r.stats, ms: Date.now() - t0 },
    judgeFailures: r.judgeFailures,
  };
  if (options.includeEdits) out.edits = r.edits;
  if (options.includeOriginal) out.original = text;
  return out;
}

/** Wrap an operation with metrics logging (no content). */
export async function logged<T>(deps: ServiceDeps, op: string, input: Input, fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  const size = input.kind === "text" ? input.text.length : input.kind === "file" ? input.bytes.byteLength : 0;
  try {
    const r = await fn();
    deps.log({ op, input: input.kind, size, ms: Date.now() - t0, code: "ok" });
    return r;
  } catch (e) {
    deps.log({ op, input: input.kind, size, ms: Date.now() - t0, code: e instanceof ApiError ? e.code : "internal" });
    throw e;
  }
}
