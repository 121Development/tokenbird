import { JevJudge, type JevResponse, type JevTransport, type SentenceJudge } from "@tokenbird/core";
import type { Env } from "./env.js";

/** TypeSafe's System One endpoint (https://docs.typesafe.ai/api). */
export const JEV_API_URL = "https://api.typesafe.ai/v1/systemone";

/**
 * Transport for Jev over HTTP with the JEV_API_KEY secret: POSTs the decision
 * request as JSON with the key as a Bearer token.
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

/**
 * The judge for this deployment, or undefined when layer 3 isn't offered.
 * Layer 3 is offered only when the JEV_API_KEY secret is set. Requests go to
 * TypeSafe's API, or to JEV_API_URL when that var is set. JEV_MODEL overrides
 * the model (default "jev-latest").
 */
export function judgeFromEnv(env: Env): SentenceJudge | undefined {
  if (!env.JEV_API_KEY) return undefined;
  const model = typeof env.JEV_MODEL === "string" && env.JEV_MODEL ? env.JEV_MODEL : undefined;
  const url = typeof env.JEV_API_URL === "string" && env.JEV_API_URL ? env.JEV_API_URL : JEV_API_URL;
  return new JevJudge(httpJevTransport(url, env.JEV_API_KEY), model);
}
