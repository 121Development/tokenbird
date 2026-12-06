import { describe, expect, it } from "vitest";
import { ApiError } from "../src/errors.js";
import { detectType, extractFile } from "../src/extract/file.js";
import { checkUrl, isPrivateIp } from "../src/extract/url-safety.js";
import { ARTICLE, setup } from "./helpers.js";

const enc = (s: string) => new TextEncoder().encode(s);
const zipWith = (entry: string) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc(`....${entry}....`)]);
const convert = async (name: string) => `# Title\n\nText from ${name}.`;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ApiError ? e.code : String(e);
  }
};

describe("file extraction", () => {
  it("detects types from signature and extension", () => {
    expect(detectType("a.pdf", enc("%PDF-1.7 ..."))).toBe("pdf");
    expect(detectType("a.docx", zipWith("word/document.xml"))).toBe("docx");
    expect(detectType("a.md", enc("# hi"))).toBe("md");
    expect(detectType("a.txt", enc("hi"))).toBe("txt");
  });
  it("fixtures produce the expected text", async () => {
    expect((await extractFile("a.pdf", enc("%PDF-1.7 x"), 1e6, convert)).text).toBe("# Title\n\nText from document.pdf.\n");
    expect((await extractFile("a.docx", zipWith("word/document.xml"), 1e6, convert)).text).toBe("# Title\n\nText from document.docx.\n");
    expect((await extractFile("a.md", enc("﻿# Hi\n\nBody"), 1e6, convert)).text).toBe("# Hi\n\nBody");
    expect((await extractFile("a.txt", enc("Body text"), 1e6, convert)).text).toBe("Body text");
  });
  it("a PDF with no text layer returns no_text", async () => {
    expect(await code(extractFile("a.pdf", enc("%PDF-1.7"), 1e6, async () => "  \n"))).toBe("no_text");
  });
  it("a renamed binary returns unsupported_type", async () => {
    expect(await code(extractFile("a.pdf", enc("MZ\x90\x00binary"), 1e6, convert))).toBe("unsupported_type");
    expect(await code(extractFile("a.txt", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1]), 1e6, convert))).toBe("unsupported_type");
    expect(await code(extractFile("a.docx", zipWith("xl/workbook.xml"), 1e6, convert))).toBe("unsupported_type");
    expect(await code(extractFile("a.txt", new Uint8Array([0x68, 0, 0x69]), 1e6, convert))).toBe("unsupported_type");
    expect(await code(extractFile("a.txt", new Uint8Array([0xff, 0xfe, 0xfd]), 1e6, convert))).toBe("unsupported_type");
    expect(await code(extractFile("a.doc", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 1e6, convert))).toBe("unsupported_type");
  });
  it("an oversized file returns too_large", async () => {
    expect(await code(extractFile("a.txt", enc("x".repeat(101)), 100, convert))).toBe("too_large");
  });
});

describe("URL safety", () => {
  const resolve = async (h: string) => (h === "evil.example.com" ? ["10.0.0.5"] : h === "v6.example.com" ? ["::ffff:127.0.0.1"] : ["93.184.215.14"]);
  for (const url of [
    "http://localhost",
    "http://127.0.0.1",
    "http://169.254.169.254",
    "http://[::1]",
    "file:///etc/hosts",
    "http://0x7f.1/",
    "http://2130706433/",
    "http://intranet/",
    "http://printer.local/",
    "https://example.com:8443/",
    "ftp://example.com/",
    "https://user:pw@example.com/",
    "http://evil.example.com/",
    "http://v6.example.com/",
  ]) {
    it(`refuses ${url}`, async () => {
      expect(await code(checkUrl(url, resolve))).toBe("blocked_url");
    });
  }
  it("allows a public URL", async () => {
    expect((await checkUrl("https://example.com/a?b=1", resolve)).hostname).toBe("example.com");
  });
  it("classifies private addresses", () => {
    for (const ip of ["10.1.2.3", "172.31.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "fd00::1", "fe80::1", "::", "64:ff9b::a00:1"]) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "93.184.215.14", "2606:4700::1111", "172.32.0.1"]) expect(isPrivateIp(ip), ip).toBe(false);
  });
});

describe("link extraction", () => {
  it("keeps title and body, drops navigation, header, sidebar and footer", async () => {
    const { post } = setup({ sites: { "https://news.example.com/a": { body: ARTICLE } } });
    const r = (await (await post("/api/v1/extract", { url: "https://news.example.com/a" })).json()) as Record<string, any>;
    expect(r.source).toMatchObject({ title: "Launch delayed", extraction: "readability" });
    expect(r.text).toContain("Paragraph 12.");
    for (const junk of ["NAVIGATION-TEXT", "HEADER-TEXT", "SIDEBAR-TEXT", "FOOTER-TEXT"]) expect(r.text).not.toContain(junk);
  });
  it("refuses a public URL that redirects to a private address", async () => {
    const { post, fetched } = setup({
      sites: { "https://short.example.com/x": { location: "http://169.254.169.254/latest/meta-data" } },
    });
    const r = await post("/api/v1/extract", { url: "https://short.example.com/x" });
    expect(((await r.json()) as any).error.code).toBe("blocked_url");
    expect(fetched).toEqual(["https://short.example.com/x"]);
  });
  it("refuses a redirect to a host that resolves privately", async () => {
    const { post } = setup({
      sites: { "https://short.example.com/x": { location: "https://inside.example.com/" } },
      dns: { "inside.example.com": ["192.168.0.10"] },
    });
    expect(((await (await post("/api/v1/extract", { url: "https://short.example.com/x" })).json()) as any).error.code).toBe("blocked_url");
  });
  it("follows at most 3 redirects", async () => {
    const sites: Record<string, { location: string }> = {};
    for (let i = 0; i < 5; i++) sites[`https://r.example.com/${i}`] = { location: `https://r.example.com/${i + 1}` };
    const { post, fetched } = setup({ sites });
    const r = await post("/api/v1/extract", { url: "https://r.example.com/0" });
    expect(((await r.json()) as any).error.code).toBe("fetch_failed");
    expect(fetched.length).toBe(4);
  });
  it("routes a PDF link to the PDF path and plain text directly", async () => {
    const { post } = setup({
      sites: {
        "https://x.example.com/a.pdf": { type: "application/pdf", body: "%PDF-1.7" },
        "https://x.example.com/a.txt": { type: "text/plain", body: "Just text." },
      },
    });
    expect(((await (await post("/api/v1/extract", { url: "https://x.example.com/a.pdf" })).json()) as any).source.extraction).toBe("converted");
    expect(((await (await post("/api/v1/extract", { url: "https://x.example.com/a.txt" })).json()) as any).text).toBe("Just text.");
  });
  it("refuses other content types", async () => {
    const { post } = setup({ sites: { "https://x.example.com/a.png": { type: "image/png", body: "x" } } });
    expect(((await (await post("/api/v1/extract", { url: "https://x.example.com/a.png" })).json()) as any).error.code).toBe("unsupported_type");
  });
  it("caps the page size", async () => {
    const { post } = setup({ sites: { "https://x.example.com/big": { body: "x".repeat(2000) } }, config: { maxPageBytes: 1000 } });
    expect(((await (await post("/api/v1/extract", { url: "https://x.example.com/big" })).json()) as any).error.code).toBe("too_large");
  });
  it("falls back to the rendered page when readability finds under 200 words", async () => {
    const page = "<html><head><title>App</title></head><body><div id=root></div><script>render()</script></body></html>";
    const { post } = setup({
      sites: { "https://app.example.com/": { body: page } },
      render: async () => ({ markdown: "# App\n\n" + "Rendered words here. ".repeat(80), title: "App", finalUrl: "https://app.example.com/" }),
    });
    const r = (await (await post("/api/v1/extract", { url: "https://app.example.com/" })).json()) as any;
    expect(r.source.extraction).toBe("rendered");
    expect(r.text).toContain("Rendered words here.");
  });
  it("returns no_text when neither extraction finds text", async () => {
    const page = "<html><body><div id=root></div></body></html>";
    const { post } = setup({ sites: { "https://app.example.com/": { body: page } }, render: async () => ({ markdown: "" }) });
    expect(((await (await post("/api/v1/extract", { url: "https://app.example.com/" })).json()) as any).error.code).toBe("no_text");
  });
  it("sends a descriptive User-Agent", async () => {
    let ua = "";
    const s = setup();
    const { createApp } = await import("../src/app.js");
    const app = createApp({
      fetch: (async (_u: string, init?: RequestInit) => {
        ua = new Headers(init?.headers).get("user-agent") ?? "";
        return new Response("hello there", { headers: { "content-type": "text/plain" } });
      }) as unknown as typeof fetch,
      resolve: async () => ["93.184.215.14"],
      log: () => {},
    });
    await app.fetch(new Request("https://tokenbird.test/api/v1/extract", { method: "POST", body: JSON.stringify({ url: "https://x.example.com/" }), headers: { "content-type": "application/json" } }), s.env);
    expect(ua).toMatch(/^TokenbirdBot\/0\.1\.0 \(\+https:\/\/tokenbird\.test\/llms\.txt\)$/);
  });
});
