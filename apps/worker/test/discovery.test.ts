import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TOOLS } from "../src/tools.js";
import { setup } from "./helpers.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../web/index.html"), "utf8");
const assets = {
  fetch: async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path === "/" || path === "/index.html") return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("Not found", { status: 404 });
  },
};
const s = () => setup({ env: { ASSETS: assets as unknown as Fetcher } });

describe("agent discovery", () => {
  it("a plain fetch of / contains the visible For AI agents section", async () => {
    const r = await s().req("/");
    const html = await r.text();
    expect(r.headers.get("content-type")).toMatch(/text\/html/);
    expect(html).toContain('<section id="for-ai-agents"');
    expect(html).toContain("<h2 id=\"agents-heading\">For AI agents</h2>");
    expect(html).toContain("https://tokenbird.test/mcp");
    expect(html).toContain('href="/llms.txt"');
    expect(html).not.toContain("<!--AGENT_SECTION-->");
    expect(r.headers.get("link")).toBe('</llms.txt>; rel="llms-txt"; type="text/markdown"');
    expect(r.headers.get("vary")).toBe("Accept");
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'self'/);
  });

  it("the page head advertises /llms.txt", () => {
    expect(page).toContain('<link rel="llms-txt" href="/llms.txt"');
  });

  it("/llms.txt is Markdown in the llms.txt format", async () => {
    const r = await s().req("/llms.txt");
    expect(r.headers.get("content-type")).toMatch(/^text\/markdown/);
    const md = await r.text();
    const lines = md.split("\n");
    expect(lines[0]).toMatch(/^# \S/); // H1 title
    expect(lines.find((l) => l.startsWith(">"))).toMatch(/^> .+/); // blockquote summary
    expect(md).toMatch(/^## /m);
    expect(md).toContain("https://tokenbird.test/mcp");
    expect(md).toContain("https://tokenbird.test/api/v1/openapi.json");
    for (const section of ["Access", "MCP server", "HTTP API", "Options", "Errors", "Privacy"]) expect(md).toContain(`## ${section}`);
    expect(md).toMatch(/never rewrites/);
  });

  it("/ with Accept: text/markdown returns the guide with Vary: Accept", async () => {
    const r = await s().req("/", { headers: { accept: "text/markdown, text/html;q=0.9" } });
    expect(r.headers.get("content-type")).toMatch(/^text\/markdown/);
    expect(r.headers.get("vary")).toBe("Accept");
    expect(await r.text()).toBe(await (await s().req("/llms.txt")).text());
    const browser = await s().req("/", { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
    expect(browser.headers.get("content-type")).toMatch(/text\/html/);
  });

  it("tools in the guide, the MCP server and the OpenAPI document match", async () => {
    const app = s();
    const md = await (await app.req("/llms.txt")).text();
    const guideTools = [...md.matchAll(/^- `([a-z_]+)`: /gm)].map((m) => m[1]).filter((n) => TOOLS.some((t) => t.name === n));
    const transport = new StreamableHTTPClientTransport(new URL("https://tokenbird.test/mcp"), {
      fetch: ((i: RequestInfo | URL, init?: RequestInit) => app.app.fetch(new Request(i, init), app.env)) as typeof fetch,
    });
    const client = new Client({ name: "t", version: "1" });
    await client.connect(transport);
    const mcpTools = (await client.listTools()).tools.map((t) => t.name);
    await client.close();
    const doc = (await (await app.req("/api/v1/openapi.json")).json()) as any;
    const ops = new Set<string>();
    for (const p of Object.values(doc.paths) as any[]) for (const op of Object.values(p) as any[]) ops.add(op.operationId);

    expect(guideTools.sort()).toEqual(TOOLS.map((t) => t.name).sort());
    expect(mcpTools.sort()).toEqual(TOOLS.map((t) => t.name).sort());
    // Every tool maps to an OpenAPI operation, and every data operation has a tool.
    expect([...new Set(TOOLS.map((t) => t.operation))].sort()).toEqual([...ops].filter((o) => o !== "health").sort());
  });

  it("the MCP Server Card has the required fields", async () => {
    const r = await s().req("/mcp/server-card");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const card = await r.json();
    // Required fields per SEP-2127 / experimental-ext-server-card schema.ts.
    const Card = z
      .object({
        $schema: z.literal("https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json"),
        name: z.string().min(3).max(200).regex(/^[^/]+\/[^/]+$/),
        version: z.string().max(255).regex(/^\d+\.\d+\.\d+/),
        description: z.string().min(1).max(100),
        title: z.string().min(1).max(100).optional(),
        websiteUrl: z.string().url().optional(),
        repository: z.object({ url: z.string().url(), source: z.string(), subfolder: z.string().optional() }).optional(),
        remotes: z.array(z.object({ type: z.enum(["streamable-http", "sse"]), url: z.string().regex(/^https?:\/\//) })).optional(),
      })
      .strict();
    expect(Card.safeParse(card).success).toBe(true);
    expect((card as any).remotes[0]).toEqual({ type: "streamable-http", url: "https://tokenbird.test/mcp" });
  });

  it("robots.txt allows the home page and the guide", async () => {
    const t = await (await s().req("/robots.txt")).text();
    expect(t).toContain("Allow: /$");
    expect(t).toContain("Allow: /llms.txt");
  });

  it("an agent given only the site URL can find the guide and complete a compress_text call", async () => {
    const app = s();
    // 1. Fetch the home page as an agent would (prefers Markdown) and find the MCP URL.
    const md = await (await app.req("/", { headers: { accept: "text/markdown" } })).text();
    const mcpUrl = md.match(/Endpoint: (\S+\/mcp)/)?.[1];
    expect(mcpUrl).toBe("https://tokenbird.test/mcp");
    // 2. Connect and call the tool.
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl!), {
      fetch: ((i: RequestInfo | URL, init?: RequestInit) => app.app.fetch(new Request(i, init), app.env)) as typeof fetch,
    });
    const client = new Client({ name: "agent", version: "1" });
    await client.connect(transport);
    const r: any = await client.callTool({ name: "compress_text", arguments: { text: "In order to win, we basically trained." } });
    await client.close();
    expect(r.content[0].text).toBe("To win, we trained.");
  });

  it("guide pages never include user text", async () => {
    const app = s();
    await app.post("/api/v1/compress", { text: "SECRET-DOCUMENT-WORDS here" });
    for (const p of ["/llms.txt", "/"]) expect(await (await app.req(p)).text()).not.toContain("SECRET-DOCUMENT-WORDS");
  });
});

describe("privacy", () => {
  it("logs from requests contain no document text, file names or link query strings", async () => {
    const app = setup({ sites: { "https://x.example.com/p?token=QUERYSECRET": { type: "text/plain", body: "PAGE-SECRET words" } } });
    await app.post("/api/v1/compress", { text: "TEXT-SECRET words here" });
    await app.upload("/api/v1/compress", "FILENAME-SECRET.txt", "FILE-SECRET words");
    await app.post("/api/v1/compress", { url: "https://x.example.com/p?token=QUERYSECRET" });
    await app.post("/api/v1/compress", { url: "http://localhost/?q=QUERYSECRET" });
    const all = JSON.stringify(app.logs);
    expect(app.logs.length).toBe(4);
    for (const secret of ["TEXT-SECRET", "FILE-SECRET", "FILENAME-SECRET", "PAGE-SECRET", "QUERYSECRET"]) expect(all).not.toContain(secret);
  });

  it("errors never include stack traces", async () => {
    const app = setup({ convert: async () => { throw new Error("internal detail at foo.ts:12"); } });
    const r = await app.upload("/api/v1/compress", "a.pdf", "%PDF-1.7 x");
    const body = await r.text();
    expect(r.status).toBe(500);
    expect(body).not.toContain("foo.ts");
    expect(JSON.parse(body)).toEqual({ error: { code: "internal", message: "Something went wrong. Try again." } });
  });
});
