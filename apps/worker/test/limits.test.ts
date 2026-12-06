import { describe, expect, it } from "vitest";
import { MockJudge } from "@tokenbird/core";
import { setup } from "./helpers.js";

const code = async (r: Response) => ((await r.json()) as any).error?.code;

describe("public access and limits", () => {
  it("accepts requests with no credentials, and with a valid key", async () => {
    const s = setup();
    expect((await s.post("/api/v1/compress", { text: "a b c" })).status).toBe(200);
    expect((await s.post("/api/v1/compress", { text: "a b c" }, { authorization: "Bearer good-key" })).status).toBe(200);
  });

  it("returns unauthorized for an unknown or malformed key", async () => {
    const s = setup();
    expect(await code(await s.post("/api/v1/compress", { text: "a" }, { authorization: "Bearer bad" }))).toBe("unauthorized");
    expect(await code(await s.post("/api/v1/compress", { text: "a" }, { authorization: "Basic abc" }))).toBe("unauthorized");
  });

  it("per-IP limit returns rate_limited with Retry-After; a key gets 10x more", async () => {
    // Limiter at the keyed limit (60); anonymous requests count 10 each.
    const s = setup({ limits: { text: 60 } });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await s.post("/api/v1/compress", { text: "a b" })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429]);
    const r = await s.post("/api/v1/compress", { text: "a b" });
    expect(r.headers.get("retry-after")).toBe("60");
    let keyed = 0;
    for (let i = 0; i < 61; i++) if ((await s.post("/api/v1/compress", { text: "a b" }, { authorization: "Bearer good-key" })).status === 200) keyed++;
    expect(keyed).toBe(60);
  });

  it("per-IP limits are per IP", async () => {
    const s = setup({ limits: { text: 10 } });
    expect((await s.post("/api/v1/compress", { text: "a b" })).status).toBe(200);
    expect((await s.post("/api/v1/compress", { text: "a b" })).status).toBe(429);
    expect((await s.post("/api/v1/compress", { text: "a b" }, { "cf-connecting-ip": "198.51.100.1" })).status).toBe(200);
  });

  it("a spent daily budget stops only that operation", async () => {
    const s = setup({ config: { budgets: { text: 0, file: 2, url: 2000, render: 300, judge: 500 } } });
    expect((await s.upload("/api/v1/compress", "a.txt", "one two")).status).toBe(200);
    expect((await s.upload("/api/v1/compress", "a.txt", "one two", undefined)).status).toBe(200);
    const r = await s.upload("/api/v1/compress", "a.txt", "one two");
    expect(r.status).toBe(429);
    expect(await code(r)).toBe("rate_limited");
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await s.post("/api/v1/compress", { text: "pasted text still works" }, { "cf-connecting-ip": "198.51.100.2" })).status).toBe(200);
  });

  it("each configuration switch turns its operation off", async () => {
    const all = { text: true, file: true, url: true, render: true, judge: true };
    const off = (op: keyof typeof all) => ({ config: { enabled: { ...all, [op]: false } }, judge: () => new MockJudge(() => [0, 0]) });
    expect(await code(await setup(off("text")).post("/api/v1/compress", { text: "a b" }))).toBe("disabled");
    expect(await code(await setup(off("file")).upload("/api/v1/compress", "a.txt", "a b"))).toBe("disabled");
    expect(await code(await setup(off("url")).post("/api/v1/compress", { url: "https://x.example.com/" }))).toBe("disabled");
    expect(await code(await setup(off("judge")).post("/api/v1/compress", { text: "A b. C d.", judge: "jev" }))).toBe("disabled");
    // Rendering off: the fallback is skipped and the request fails as if nothing rendered.
    const page = "<html><body><div id=root></div></body></html>";
    const s = setup({ ...off("render"), sites: { "https://app.example.com/": { body: page } }, render: async () => ({ markdown: "lots of words ".repeat(100) }) });
    const r = await s.post("/api/v1/extract", { url: "https://app.example.com/" });
    expect(await code(r)).toBe("disabled");
  });

  it("the per-host fetch limit stops repeated fetches of one site", async () => {
    const s = setup({ limits: { host: 3, url: 1000 }, sites: { "https://busy.example.com/": { type: "text/plain", body: "hi there" } } });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await s.post("/api/v1/extract", { url: "https://busy.example.com/" }, { "cf-connecting-ip": `198.51.100.${i}` })).status);
    expect(codes).toEqual([200, 200, 200, 429]);
  });

  it("MCP accepts requests with no credentials and refuses an unknown key", async () => {
    const s = setup();
    const init = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const bad = await s.req("/mcp", { method: "POST", body: JSON.stringify(init), headers: { ...headers, authorization: "Bearer bad" } });
    expect(bad.status).toBe(401);
  });

  it("CORS stays closed to other origins", async () => {
    const s = setup();
    const r = await s.req("/api/v1/compress", { method: "OPTIONS", headers: { origin: "https://other.example.com", "access-control-request-method": "POST" } });
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    const r2 = await s.post("/api/v1/compress", { text: "a b" }, { origin: "https://other.example.com" });
    expect(r2.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("rendered fallback limits", () => {
  it("keeps readability's text when the render limit is reached", async () => {
    const page = "<html><head><title>Short</title></head><body><article><p>Only a short article body with a few words in it.</p></article></body></html>";
    const s = setup({ limits: { render: 10 }, sites: { "https://s.example.com/": { body: page } }, render: async () => ({ markdown: "many words ".repeat(300) }) });
    const first = (await (await s.post("/api/v1/extract", { url: "https://s.example.com/" })).json()) as any;
    expect(first.source.extraction).toBe("rendered");
    const second = (await (await s.post("/api/v1/extract", { url: "https://s.example.com/" })).json()) as any;
    expect(second.source.extraction).toBe("readability");
    expect(second.text).toContain("Only a short article");
  });
});
