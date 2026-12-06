import { describe, expect, it } from "vitest";
import { MockJudge } from "@tokenbird/core";
import { ARTICLE, setup } from "./helpers.js";

const INPUT = "It is important to note that the team basically made a decision to delay the launch.";

const err = async (r: Response) => ((await r.json()) as { error: { code: string } }).error.code;

describe("POST /api/v1/compress", () => {
  it("compresses pasted text (plan example)", async () => {
    const { post } = setup();
    const r = await post("/api/v1/compress", { text: INPUT, level: "light" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, any>;
    expect(body.text).toBe("The team decided to delay the launch.");
    expect(body.source).toEqual({ kind: "text" });
    expect(body.stats).toMatchObject({ wordsBefore: 16, wordsAfter: 7, ratio: 0.44 });
    expect(body.judgeFailures).toBe(0);
    expect(body.edits).toBeUndefined();
  });

  it("applies options: aggressive, bold, edits, original", async () => {
    const { post } = setup();
    const r = await post("/api/v1/compress", { text: INPUT, level: "aggressive", bold: "markdown", includeEdits: true, includeOriginal: true });
    const body = (await r.json()) as Record<string, any>;
    expect(body.text).toBe("**T**eam **d**ecided **t**o **d**elay **l**aunch.");
    expect(body.edits.length).toBeGreaterThan(0);
    expect(body.original).toBe(INPUT);
  });

  it("drops the reference list only when asked, and counts its words", async () => {
    const { post } = setup();
    const text = `${INPUT}\n\n## References\n\n1. Smith. A book. 2020.`;
    const off = (await (await post("/api/v1/compress", { text })).json()) as Record<string, any>;
    expect(off.text).toContain("Smith");
    expect(off.stats.referencesWords).toBeUndefined();
    const on = (await (await post("/api/v1/compress", { text, dropReferences: true })).json()) as Record<string, any>;
    expect(on.text).toBe("The team decided to delay the launch.");
    expect(on.stats.referencesWords).toBe(6);
  });

  it("compresses an uploaded file with options", async () => {
    const { upload } = setup();
    const r = await upload("/api/v1/compress", "notes.md", "# Notes\n\nIn order to win, we basically trained.", { level: "light" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, any>;
    expect(body.text).toBe("# Notes\n\nTo win, we trained.");
    expect(body.source).toEqual({ kind: "file", name: "notes.md", extraction: "direct" });
  });

  it("compresses a link", async () => {
    const { post } = setup({ sites: { "https://news.example.com/a": { body: ARTICLE } } });
    const r = await post("/api/v1/compress", { url: "https://news.example.com/a" });
    expect(r.status).toBe(200);
    const body = (await r.json()) as Record<string, any>;
    expect(body.source).toMatchObject({ kind: "url", url: "https://news.example.com/a", title: "Launch delayed", extraction: "readability" });
    expect(body.text).toContain("The team decided to delay the launch because the testing had not been completed in time");
  });

  it("drops sentences with a configured judge", async () => {
    const { post } = setup({ judge: () => new MockJudge(() => [0, 0.95, 0]) });
    const r = await post("/api/v1/compress", { text: "The build failed. It really failed. Nobody was happy.", judge: "jev" });
    expect(((await r.json()) as { text: string }).text).toBe("The build failed. Nobody was happy.");
  });

  const cases: Array<[string, () => Promise<Response>, number, string]> = [
    ["no input", () => setup().post("/api/v1/compress", { level: "light" }), 400, "invalid_input"],
    ["two inputs", () => setup().post("/api/v1/compress", { text: "a", url: "https://x.example.com" }), 400, "invalid_input"],
    ["bad option", () => setup().post("/api/v1/compress", { text: "a b", level: "max" }), 400, "invalid_input"],
    ["unknown option", () => setup().post("/api/v1/compress", { text: "a b", colour: "red" }), 400, "invalid_input"],
    ["bad json", () => setup().req("/api/v1/compress", { method: "POST", body: "{", headers: { "content-type": "application/json" } }), 400, "invalid_input"],
    ["wrong content type", () => setup().req("/api/v1/compress", { method: "POST", body: "hi", headers: { "content-type": "text/plain" } }), 400, "invalid_input"],
    ["blocked url", () => setup().post("/api/v1/compress", { url: "http://localhost/" }), 400, "blocked_url"],
    ["judge unavailable", () => setup().post("/api/v1/compress", { text: "a b", judge: "jev" }), 400, "judge_unavailable"],
    ["unknown key", () => setup().post("/api/v1/compress", { text: "a b" }, { authorization: "Bearer nope" }), 401, "unauthorized"],
    ["too large file", () => setup({ config: { maxFileBytes: 10 } }).upload("/api/v1/compress", "a.txt", "hello world, this is long"), 413, "too_large"],
    ["too many words", () => setup({ config: { maxWords: 3 } }).post("/api/v1/compress", { text: "one two three four" }), 413, "too_large"],
    ["unsupported type", () => setup().upload("/api/v1/compress", "a.exe", "MZ binary"), 415, "unsupported_type"],
    ["no text", () => setup().post("/api/v1/compress", { text: "   " }), 422, "no_text"],
    ["rate limited", async () => {
      const s = setup({ limits: { text: 10 } });
      await s.post("/api/v1/compress", { text: "a b" });
      return s.post("/api/v1/compress", { text: "a b" });
    }, 429, "rate_limited"],
    ["fetch failed", () => setup().post("/api/v1/compress", { url: "https://gone.example.com/x" }), 502, "fetch_failed"],
    ["disabled", () => setup({ config: { enabled: { text: true, file: false, url: true, render: true, judge: true } } }).upload("/api/v1/compress", "a.txt", "hi there"), 503, "disabled"],
  ];
  for (const [name, run, status, code] of cases) {
    it(`error: ${name} → ${code}`, async () => {
      const r = await run();
      expect(r.status).toBe(status);
      expect(await err(r)).toBe(code);
    });
  }
});

describe("POST /api/v1/extract", () => {
  it("extracts text without compressing", async () => {
    const { post } = setup();
    const r = await post("/api/v1/extract", { text: INPUT });
    expect(await r.json()).toEqual({ text: INPUT, source: { kind: "text" }, words: 16 });
  });
  it("extracts a file", async () => {
    const { upload } = setup();
    const r = await upload("/api/v1/extract", "a.txt", "Plain text here.");
    expect(((await r.json()) as { text: string }).text).toBe("Plain text here.");
  });
  const cases: Array<[string, () => Promise<Response>, number, string]> = [
    ["options rejected", () => setup().post("/api/v1/extract", { text: "a", level: "light" }), 400, "invalid_input"],
    ["blocked url", () => setup().post("/api/v1/extract", { url: "file:///etc/hosts" }), 400, "blocked_url"],
    ["unknown key", () => setup().post("/api/v1/extract", { text: "a" }, { authorization: "Bearer nope" }), 401, "unauthorized"],
    ["too large", () => setup({ config: { maxFileBytes: 4 } }).upload("/api/v1/extract", "a.txt", "hello"), 413, "too_large"],
    ["unsupported", () => setup().upload("/api/v1/extract", "a.doc", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0])), 415, "unsupported_type"],
    ["no text", () => setup().upload("/api/v1/extract", "a.pdf", "%PDF-1.7 NO_TEXT"), 422, "no_text"],
    ["rate limited", async () => {
      const s = setup({ limits: { url: 10 } });
      await s.post("/api/v1/extract", { url: "https://gone.example.com/1" });
      return s.post("/api/v1/extract", { url: "https://gone.example.com/2" });
    }, 429, "rate_limited"],
    ["fetch failed", () => setup().post("/api/v1/extract", { url: "https://gone.example.com/" }), 502, "fetch_failed"],
    ["disabled", () => setup({ config: { enabled: { text: true, file: true, url: false, render: true, judge: true } } }).post("/api/v1/extract", { url: "https://x.example.com/" }), 503, "disabled"],
  ];
  for (const [name, run, status, code] of cases) {
    it(`error: ${name} → ${code}`, async () => {
      const r = await run();
      expect(r.status).toBe(status);
      expect(await err(r)).toBe(code);
    });
  }
});

describe("GET endpoints", () => {
  it("rules", async () => {
    const r = await setup().req("/api/v1/rules");
    const body = (await r.json()) as Record<string, any>;
    expect(body.language).toBe("en");
    expect(body.replace["in order to"]).toBe("to");
  });
  it("health", async () => {
    expect(await (await setup().req("/api/v1/health")).json()).toMatchObject({ version: "0.1.0", judge: false });
    expect(await (await setup({ judge: () => new MockJudge([]) }).req("/api/v1/health")).json()).toMatchObject({ judge: true });
  });
  it("openapi", async () => {
    const doc = (await (await setup().req("/api/v1/openapi.json")).json()) as Record<string, any>;
    expect(doc.openapi).toBe("3.1.0");
    expect(Object.keys(doc.paths).sort()).toEqual(["/compress", "/extract", "/health", "/rules"]);
    expect(doc.paths["/compress"].post.requestBody.content["multipart/form-data"]).toBeDefined();
    expect(doc.components.schemas.CompressResult).toBeDefined();
  });
  it("health with an unknown key is unauthorized", async () => {
    const r = await setup().req("/api/v1/health", { headers: { authorization: "Bearer nope" } });
    expect(r.status).toBe(401);
  });
});
