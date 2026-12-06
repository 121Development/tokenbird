import { z } from "@hono/zod-openapi";

export const Level = z.enum(["light", "aggressive"]).openapi({ description: '"light": phrase table only. "aggressive": also deletes articles and connector "that".' });
export const Bold = z
  .union([z.literal(false), z.enum(["markdown", "html"])])
  .openapi({ description: "Bold the first letter of each word, as Markdown (**T**eam) or HTML (<b>T</b>eam)." });
export const Judge = z.enum(["none", "jev"]).openapi({ description: "Drop redundant sentences with an outside model. Sends text to Jev; off by default." });

export const CompressOptions = z
  .object({
    level: Level.default("light"),
    bold: Bold.default(false),
    judge: Judge.default("none"),
    threshold: z.number().min(0).max(1).default(0.7).openapi({ description: "Drop a sentence when the judge's probability is at or above this." }),
    dropReferences: z
      .boolean()
      .default(false)
      .openapi({ description: 'Delete reference sections ("References", "Bibliography", ...) whole. The words removed are reported as stats.referencesWords.' }),
    includeEdits: z.boolean().default(false).openapi({ description: "Return the edit log, with offsets in the extracted text." }),
    includeOriginal: z.boolean().default(false).openapi({ description: "Return the extracted text before compression." }),
  })
  .strict();
export type CompressOptions = z.infer<typeof CompressOptions>;

export const Source = z
  .object({
    kind: z.enum(["text", "url", "file"]),
    name: z.string().optional(),
    url: z.string().optional(),
    title: z.string().optional(),
    extraction: z.enum(["direct", "converted", "readability", "rendered"]).optional(),
  })
  .openapi("Source");

export const Stats = z
  .object({
    wordsBefore: z.number(),
    wordsAfter: z.number(),
    ratio: z.number(),
    ms: z.number(),
    referencesWords: z.number().optional().openapi({ description: "Words removed as reference sections; only with dropReferences." }),
  })
  .openapi("Stats");

export const Edit = z
  .object({
    layer: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    rule: z.string(),
    start: z.number(),
    end: z.number(),
    before: z.string(),
    after: z.string(),
  })
  .openapi("Edit");

export const CompressResult = z
  .object({
    text: z.string(),
    source: Source,
    stats: Stats,
    judgeFailures: z.number(),
    edits: z.array(Edit).optional(),
    original: z.string().optional(),
  })
  .openapi("CompressResult");

export const ExtractResult = z
  .object({ text: z.string(), source: Source, words: z.number() })
  .openapi("ExtractResult");

export const ErrorBody = z
  .object({ error: z.object({ code: z.string(), message: z.string() }) })
  .openapi("Error");
