import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { httpJevTransport, judgeFromEnv } from "../src/jev.js";

const answers = { answers: { s1: { type: "noul", noul: 0.05 }, s2: { type: "noul", noul: 0.95 } } };

describe("Jev wiring", () => {
  it("offers no judge without the JEV_API_KEY secret", () => {
    expect(judgeFromEnv({} as Env)).toBeUndefined();
  });
  it("calls TypeSafe's API with jev-latest when no JEV_API_URL is set", async () => {
    const calls: Request[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (u: string, init: RequestInit) => (calls.push(new Request(u, init)), Response.json(answers))) as typeof fetch;
    try {
      const judge = judgeFromEnv({ JEV_API_KEY: "k" } as Env)!;
      expect(await judge.judge({ sentences: ["A b.", "C d."], context: "" })).toEqual([0.05, 0.95]);
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls[0]!.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer k");
    const body = (await calls[0]!.json()) as any;
    expect(body.model).toBe("jev-latest");
    expect(Object.keys(body.questions)).toEqual(["s1", "s2"]);
  });
  it("calls JEV_API_URL with the key as a Bearer token", async () => {
    let seen: Request | undefined;
    const t = httpJevTransport("https://jev.example.com/v1/decisions", "secret", (async (u: string, init: RequestInit) => {
      seen = new Request(u, init);
      return Response.json(answers);
    }) as unknown as typeof fetch);
    const r = await t({ model: "jev-latest", state: "x", questions: {} });
    expect(r).toEqual(answers);
    expect(seen!.headers.get("authorization")).toBe("Bearer secret");
    expect(((await seen!.json()) as any).model).toBe("jev-latest");
  });
  it("an HTTP error throws, so the pass keeps the paragraph", async () => {
    const t = httpJevTransport("https://jev.example.com", "k", (async () => new Response("no", { status: 429 })) as unknown as typeof fetch);
    await expect(t({ model: "m", state: "x", questions: {} })).rejects.toThrow("429");
  });
});
