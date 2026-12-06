import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { httpJevTransport, judgeFromEnv } from "../src/jev.js";

const answers = { answers: { s1: { type: "noul", noul: 0.05 }, s2: { type: "noul", noul: 0.95 } } };

describe("Jev wiring", () => {
  it("offers no judge without the JEV_API_KEY secret", () => {
    expect(judgeFromEnv({} as Env)).toBeUndefined();
  });
  it("calls the Workers AI binding when no JEV_API_URL is set", async () => {
    const calls: any[] = [];
    const ai = { run: async (m: string, i: unknown) => (calls.push([m, i]), answers) };
    const judge = judgeFromEnv({ JEV_API_KEY: "k", AI: ai as unknown as Ai } as Env)!;
    expect(await judge.judge({ sentences: ["A b.", "C d."], context: "" })).toEqual([0.05, 0.95]);
    expect(calls[0][0]).toBe("typesafe/jev");
    expect(Object.keys((calls[0][1] as any).questions)).toEqual(["s1", "s2"]);
  });
  it("calls JEV_API_URL with the key as a Bearer token", async () => {
    let seen: Request | undefined;
    const t = httpJevTransport("https://jev.example.com/v1/decisions", "secret", (async (u: string, init: RequestInit) => {
      seen = new Request(u, init);
      return Response.json(answers);
    }) as unknown as typeof fetch);
    const r = await t({ model: "typesafe/jev", state: "x", questions: {} });
    expect(r).toEqual(answers);
    expect(seen!.headers.get("authorization")).toBe("Bearer secret");
    expect(((await seen!.json()) as any).model).toBe("typesafe/jev");
  });
  it("an HTTP error throws, so the pass keeps the paragraph", async () => {
    const t = httpJevTransport("https://jev.example.com", "k", (async () => new Response("no", { status: 429 })) as unknown as typeof fetch);
    await expect(t({ model: "m", state: "x", questions: {} })).rejects.toThrow("429");
  });
});
