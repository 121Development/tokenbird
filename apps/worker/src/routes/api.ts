import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { countWords, defaultRules } from "@tokenbird/core";
import type { Context } from "hono";
import { VERSION } from "../config.js";
import { ApiError, toApiError } from "../errors.js";
import { CompressOptions, CompressResult, ErrorBody, ExtractResult } from "../schemas.js";
import { compress, extract, logged, type Input, type ServiceDeps } from "../service.js";

export type Vars = { Variables: { deps: ServiceDeps } };

const errorResponses = (codes: number[]) =>
  Object.fromEntries(
    codes.map((s) => [s, { description: "Error", content: { "application/json": { schema: ErrorBody } } }]),
  ) as Record<number, { description: string; content: { "application/json": { schema: typeof ErrorBody } } }>;

const JsonInput = CompressOptions.extend({
  text: z.string().optional().openapi({ description: "Pasted text." }),
  url: z.string().optional().openapi({ description: "A public http or https link." }),
});
const ExtractJson = z.object({ text: z.string().optional(), url: z.string().optional() }).strict();
const Multipart = z.object({
  file: z.any().openapi({ type: "string", format: "binary", description: "A .pdf, .docx, .md or .txt file." }),
  options: z.string().optional().openapi({ description: "Options as JSON, for example {\"level\":\"aggressive\"}." }),
});

const compressRoute = createRoute({
  method: "post",
  path: "/compress",
  operationId: "compress",
  summary: "Extract if needed, then compress",
  description: "Send exactly one input: JSON with `text` or `url`, or multipart/form-data with a `file` part.",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: JsonInput }, "multipart/form-data": { schema: Multipart } },
    },
  },
  responses: {
    200: { description: "Compressed text", content: { "application/json": { schema: CompressResult } } },
    ...errorResponses([400, 401, 413, 415, 422, 429, 502, 503]),
  },
});

const extractRoute = createRoute({
  method: "post",
  path: "/extract",
  operationId: "extract",
  summary: "Extract text only",
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: ExtractJson }, "multipart/form-data": { schema: Multipart.omit({ options: true }) } },
    },
  },
  responses: {
    200: { description: "Extracted text", content: { "application/json": { schema: ExtractResult } } },
    ...errorResponses([400, 401, 413, 415, 422, 429, 502, 503]),
  },
});

const rulesRoute = createRoute({
  method: "get",
  path: "/rules",
  operationId: "getRules",
  summary: "The active rules, read-only",
  responses: { 200: { description: "Rules", content: { "application/json": { schema: z.record(z.string(), z.unknown()) } } } },
});

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  operationId: "health",
  summary: "Version, and whether a judge is configured",
  responses: {
    200: {
      description: "Health",
      content: {
        "application/json": {
          schema: z.object({ version: z.string(), judge: z.boolean(), operations: z.record(z.string(), z.boolean()) }),
        },
      },
    },
  },
});

/** Read exactly one input and the options from a request. */
async function readInput(c: Context, withOptions: boolean): Promise<{ input: Input; options: CompressOptions }> {
  const type = c.req.header("content-type") ?? "";
  const bad = (m: string) => new ApiError("invalid_input", m);
  let raw: Record<string, unknown> = {};
  let file: File | null = null;

  if (type.startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.raw.formData();
    } catch {
      throw bad("The form data couldn't be read.");
    }
    for (const key of form.keys()) if (key !== "file" && key !== "options") throw bad(`Unknown form part "${key}". Send a file part and an optional options part.`);
    const files = form.getAll("file");
    if (files.length !== 1 || typeof files[0] === "string") throw bad("Send exactly one file part.");
    file = files[0] as File;
    const opts = form.get("options");
    if (opts !== null) {
      if (!withOptions) throw bad("extract takes no options.");
      try {
        raw = JSON.parse(String(opts));
      } catch {
        throw bad("The options part isn't valid JSON.");
      }
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("The options part must be a JSON object.");
      if ("text" in raw || "url" in raw) throw bad("Send exactly one input.");
    }
  } else if (type.startsWith("application/json")) {
    try {
      raw = await c.req.json();
    } catch {
      throw bad("The body isn't valid JSON.");
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw bad("The body must be a JSON object.");
  } else {
    throw bad("Send application/json or multipart/form-data.");
  }

  const { text, url, ...rest } = raw as { text?: unknown; url?: unknown };
  const count = (text !== undefined ? 1 : 0) + (url !== undefined ? 1 : 0) + (file ? 1 : 0);
  if (count !== 1) throw bad("Send exactly one input: text, url or file.");
  if (text !== undefined && typeof text !== "string") throw bad("text must be a string.");
  if (url !== undefined && typeof url !== "string") throw bad("url must be a string.");
  if (!withOptions && Object.keys(rest).length) throw bad("extract takes no options.");

  const parsed = CompressOptions.safeParse(rest);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw bad(`Invalid option${issue?.path.length ? ` "${issue.path.join(".")}"` : ""}: ${issue?.message ?? "invalid"}.`);
  }
  const input: Input = file
    ? { kind: "file", name: file.name || "upload", bytes: new Uint8Array(await file.arrayBuffer()) }
    : text !== undefined
      ? { kind: "text", text: text as string }
      : { kind: "url", url: url as string };
  return { input, options: parsed.data };
}

export function errorResponse(e: unknown): Response {
  const err = toApiError(e);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (err.retryAfter) headers["retry-after"] = String(Math.ceil(err.retryAfter));
  return new Response(JSON.stringify(err.toJSON()), { status: err.status, headers });
}

export function apiRoutes(): OpenAPIHono<Vars> {
  const api = new OpenAPIHono<Vars>();

  // Handlers read the body themselves (one input across two content types),
  // so they are registered with plain routes and documented with the same schemas.
  api.openAPIRegistry.registerPath(compressRoute);
  api.openAPIRegistry.registerPath(extractRoute);

  api.post("/compress", async (c) => {
    const deps = c.get("deps");
    try {
      const { input, options } = await readInput(c, true);
      return c.json(await logged(deps, "api:compress", input, () => compress(input, options, deps)));
    } catch (e) {
      return errorResponse(e);
    }
  });

  api.post("/extract", async (c) => {
    const deps = c.get("deps");
    try {
      const { input } = await readInput(c, false);
      const r = await logged(deps, "api:extract", input, () => extract(input, deps));
      return c.json({ ...r, words: countWords(r.text) });
    } catch (e) {
      return errorResponse(e);
    }
  });

  api.openapi(rulesRoute, (c) => c.json(defaultRules().source as unknown as Record<string, unknown>, 200));

  api.openapi(healthRoute, (c) => {
    const deps = c.get("deps");
    return c.json({ version: VERSION, judge: !!deps.judge() && deps.config.enabled.judge, operations: deps.config.enabled }, 200);
  });

  api.doc31("/openapi.json", (c) => ({
    openapi: "3.1.0",
    info: {
      title: "Tokenbird API",
      version: VERSION,
      description:
        "Shortens English text by deleting words and applying fixed replacements. Never rewrites. No key needed; an optional Bearer key raises rate limits.",
    },
    servers: [{ url: `${new URL(c.req.url).origin}/api/v1` }],
  }));

  api.notFound(() => errorResponse(new ApiError("invalid_input", "Unknown endpoint.")));
  return api;
}
