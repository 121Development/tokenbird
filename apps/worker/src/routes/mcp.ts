import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { defaultRules } from "@tokenbird/core";
import { z } from "zod";
import { VERSION } from "../config.js";
import { ApiError, toApiError } from "../errors.js";
import { compress, extract, logged, type Input, type ServiceDeps } from "../service.js";
import { TOOLS } from "../tools.js";

const optionShape = {
  level: z.enum(["light", "aggressive"]).default("light").describe('"light": phrase table only. "aggressive": also deletes articles and connector "that".'),
  bold: z.union([z.literal(false), z.enum(["markdown", "html"])]).default(false).describe("Bold the first letter of each word."),
  judge: z.enum(["none", "jev"]).default("none").describe("Drop redundant sentences with an outside model (sends text to Jev)."),
  threshold: z.number().min(0).max(1).default(0.7).describe("Judge probability at or above which a sentence is dropped."),
  drop_references: z.boolean().default(false).describe('Delete reference sections ("References", "Bibliography", ...) whole.'),
  include_edits: z.boolean().default(false).describe("Include the edit log in structured content."),
};

const fileShape = {
  filename: z.string().min(1).describe("File name with extension: .pdf, .docx, .md or .txt."),
  content_base64: z.string().min(1).describe("File content, base64-encoded."),
};

type Opts = { level: "light" | "aggressive"; bold: false | "markdown" | "html"; judge: "none" | "jev"; threshold: number; drop_references: boolean; include_edits: boolean };

function decodeBase64(s: string, max: number): Uint8Array {
  // Size check before decoding: 4 base64 chars per 3 bytes.
  if (Math.floor((s.replace(/\s/g, "").length * 3) / 4) > max + 3) throw new ApiError("too_large", "Files over MCP are limited to 5 MB.");
  let bin: string;
  try {
    bin = atob(s.replace(/\s/g, ""));
  } catch {
    throw new ApiError("invalid_input", "content_base64 isn't valid base64.");
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (out.byteLength > max) throw new ApiError("too_large", "Files over MCP are limited to 5 MB.");
  return out;
}

const toolError = (e: unknown) => {
  const err = toApiError(e);
  return { isError: true, content: [{ type: "text" as const, text: `${err.code}: ${err.message}` }], structuredContent: err.toJSON() };
};

export function buildMcpServer(deps: ServiceDeps): McpServer {
  const server = new McpServer({ name: "tokenbird", version: VERSION });
  const spec = (name: string) => TOOLS.find((t) => t.name === name)!;

  const runCompress = async (input: Input, o: Opts) => {
    try {
      const r = await logged(deps, "mcp:compress", input, () =>
        compress(input, { level: o.level, bold: o.bold, judge: o.judge, threshold: o.threshold, dropReferences: o.drop_references, includeEdits: o.include_edits, includeOriginal: false }, deps),
      );
      const { text, ...rest } = r;
      return { content: [{ type: "text" as const, text }], structuredContent: rest as Record<string, unknown> };
    } catch (e) {
      return toolError(e);
    }
  };
  const runExtract = async (input: Input) => {
    try {
      const r = await logged(deps, "mcp:extract", input, () => extract(input, deps));
      return { content: [{ type: "text" as const, text: r.text }], structuredContent: { source: r.source } as Record<string, unknown> };
    } catch (e) {
      return toolError(e);
    }
  };
  const fileInput = (a: { filename: string; content_base64: string }): Input => ({
    kind: "file",
    name: a.filename,
    bytes: decodeBase64(a.content_base64, deps.config.maxMcpFileBytes),
    maxBytes: deps.config.maxMcpFileBytes,
  });

  const ro = { readOnlyHint: true, openWorldHint: false };
  server.registerTool(
    "compress_text",
    { description: spec("compress_text").description, inputSchema: z.object({ text: z.string().min(1), ...optionShape }), annotations: ro },
    async (a) => runCompress({ kind: "text", text: a.text }, a),
  );
  server.registerTool(
    "compress_url",
    { description: spec("compress_url").description, inputSchema: z.object({ url: z.string().min(1), ...optionShape }), annotations: { ...ro, openWorldHint: true } },
    async (a) => runCompress({ kind: "url", url: a.url }, a),
  );
  server.registerTool(
    "compress_file",
    { description: spec("compress_file").description, inputSchema: z.object({ ...fileShape, ...optionShape }), annotations: ro },
    async (a) => {
      try {
        return await runCompress(fileInput(a), a);
      } catch (e) {
        return toolError(e);
      }
    },
  );
  server.registerTool(
    "extract_url",
    { description: spec("extract_url").description, inputSchema: z.object({ url: z.string().min(1) }), annotations: { ...ro, openWorldHint: true } },
    async (a) => runExtract({ kind: "url", url: a.url }),
  );
  server.registerTool(
    "extract_file",
    { description: spec("extract_file").description, inputSchema: z.object(fileShape), annotations: ro },
    async (a) => {
      try {
        return await runExtract(fileInput(a));
      } catch (e) {
        return toolError(e);
      }
    },
  );
  server.registerTool("get_rules", { description: spec("get_rules").description, annotations: ro }, async () => {
    const rules = defaultRules().source;
    return { content: [{ type: "text" as const, text: JSON.stringify(rules, null, 2) }], structuredContent: rules as unknown as Record<string, unknown> };
  });
  return server;
}

/** Handle one MCP request (stateless Streamable HTTP). */
export function handleMcp(request: Request, deps: ServiceDeps, ctx: ExecutionContext): Promise<Response> {
  const handler = createMcpHandler(() => buildMcpServer(deps), { route: "/mcp", corsOptions: false });
  return handler(request, {}, ctx);
}

/** MCP Server Card (SEP-2127), served at /mcp/server-card. */
export function serverCard(origin: string) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: "io.github.121development/tokenbird",
    title: "Tokenbird",
    version: VERSION,
    description: "Shortens English text, files and web pages by deleting words. Never rewrites.",
    websiteUrl: `${origin}/`,
    repository: { url: "https://github.com/121Development/tokenbird", source: "github", subfolder: "apps/worker" },
    remotes: [{ type: "streamable-http", url: `${origin}/mcp` }],
  };
}
