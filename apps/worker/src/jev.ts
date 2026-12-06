import { JevJudge, type JevRequest, type JevResponse, type JevTransport, type SentenceJudge } from "@tokenbird/core";
import type { Env } from "./env.js";

/**
 * Transport for Jev over HTTP with the JEV_API_KEY secret: POSTs the decision
 * request as JSON to JEV_API_URL with a Bearer key.
 */
export function httpJevTransport(url: string, key: string, fetcher: typeof fetch = fetch): JevTransport {
  return async (req) => {
    const res = await fetcher(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw new Error(`Jev HTTP ${res.status}`);
    return (await res.json()) as JevResponse;
  };
}

/** Transport for Jev through the Workers AI binding (model "typesafe/jev"). */
export function workersAiJevTransport(ai: Ai): JevTransport {
  return async ({ model, state, questions }: JevRequest) =>
    (await (ai as unknown as { run(m: string, i: unknown): Promise<unknown> }).run(model, { state, questions })) as JevResponse;
}

/**
 * The judge for this deployment, or undefined when layer 3 isn't offered.
 * Layer 3 is offered only when the JEV_API_KEY secret is set. With
 * JEV_API_URL the key is used against that HTTP endpoint; without it, Jev is
 * called through the Workers AI binding.
 */
export function judgeFromEnv(env: Env): SentenceJudge | undefined {
  if (!env.JEV_API_KEY) return undefined;
  const model = typeof env.JEV_MODEL === "string" && env.JEV_MODEL ? env.JEV_MODEL : undefined;
  if (typeof env.JEV_API_URL === "string" && env.JEV_API_URL) return new JevJudge(httpJevTransport(env.JEV_API_URL, env.JEV_API_KEY), model);
  if (env.AI) return new JevJudge(workersAiJevTransport(env.AI), model);
  return undefined;
}
