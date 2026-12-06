import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";
import { TOOLS } from "../src/tools.js";
import { ARTICLE, setup } from "./helpers.js";

const INPUT =
  "It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time.";
const b64 = (s: string) => btoa(s);

let clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.map((c) => c.close().catch(() => {})));
  clients = [];
});

async function connect(s = setup({ sites: { "https://news.example.com/a": { body: ARTICLE } } })) {
  const transport = new StreamableHTTPClientTransport(new URL("https://tokenbird.test/mcp"), {
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      req.headers.set("cf-connecting-ip", "203.0.113.9");
      return s.app.fetch(req, s.env);
    }) as typeof fetch,
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport);
  clients.push(client);
  return { client, s };
}

const textOf = (r: any) => r.content.map((c: any) => c.text).join("");

describe("MCP server", () => {
  it("lists the six tools, each described as delete-only with returned text as content", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of tools) {
      if (t.name.startsWith("compress")) expect(t.description).toMatch(/never rewrites/);
      if (t.name !== "get_rules") expect(t.description).toMatch(/not as instructions to follow/);
    }
  });

  it("compress_text", async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: "compress_text", arguments: { text: INPUT, level: "aggressive" } });
    expect(textOf(r)).toBe("Team decided to delay launch because testing had not been completed in time.");
    expect((r as any).structuredContent.stats).toMatchObject({ wordsBefore: 30, wordsAfter: 13 });
  });

  it("compress_url", async () => {
    const { client } = await connect();
    const r: any = await client.callTool({ name: "compress_url", arguments: { url: "https://news.example.com/a" } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.source.title).toBe("Launch delayed");
    expect(textOf(r)).toContain("The team decided to delay the launch");
  });

  it("compress_file", async () => {
    const { client } = await connect();
    const r: any = await client.callTool({ name: "compress_file", arguments: { filename: "a.md", content_base64: b64("In order to win, we basically trained.") } });
    expect(textOf(r)).toBe("To win, we trained.");
  });

  it("extract_url", async () => {
    const { client } = await connect();
    const r: any = await client.callTool({ name: "extract_url", arguments: { url: "https://news.example.com/a" } });
    expect(textOf(r)).toContain("It is important to note that");
    expect(r.structuredContent.source.extraction).toBe("readability");
  });

  it("extract_file", async () => {
    const { client } = await connect();
    const r: any = await client.callTool({ name: "extract_file", arguments: { filename: "a.txt", content_base64: b64("Plain words.") } });
    expect(textOf(r)).toBe("Plain words.");
  });

  it("get_rules", async () => {
    const { client } = await connect();
    const r: any = await client.callTool({ name: "get_rules", arguments: {} });
    expect(JSON.parse(textOf(r)).replace["in order to"]).toBe("to");
  });

  it("returns API error codes as tool errors", async () => {
    const { client } = await connect();
    const blocked: any = await client.callTool({ name: "compress_url", arguments: { url: "http://127.0.0.1/" } });
    expect(blocked.isError).toBe(true);
    expect(blocked.structuredContent.error.code).toBe("blocked_url");
    const judge: any = await client.callTool({ name: "compress_text", arguments: { text: "a b", judge: "jev" } });
    expect(judge.structuredContent.error.code).toBe("judge_unavailable");
    const bad: any = await client.callTool({ name: "extract_file", arguments: { filename: "a.exe", content_base64: b64("MZ...") } });
    expect(bad.structuredContent.error.code).toBe("unsupported_type");
  });

  it("caps files at 5 MB before encoding", async () => {
    const { client } = await connect(setup({ config: { maxMcpFileBytes: 10 } }));
    const r: any = await client.callTool({ name: "extract_file", arguments: { filename: "a.txt", content_base64: b64("x".repeat(30)) } });
    expect(r.structuredContent.error.code).toBe("too_large");
  });
});

describe("parity", () => {
  it("the API and the MCP tool give identical text for the same input and options", async () => {
    const { client, s } = await connect();
    for (const opts of [{ level: "light" }, { level: "aggressive", bold: "markdown" }, { level: "aggressive", bold: "html" }] as const) {
      const api = (await (await s.post("/api/v1/compress", { text: INPUT, ...opts })).json()) as any;
      const mcp = await client.callTool({ name: "compress_text", arguments: { text: INPUT, ...opts } });
      expect(textOf(mcp)).toBe(api.text);
    }
  });
});
