/** Bindings and variables from wrangler.jsonc. */
export interface Env {
  AI?: Ai;
  BROWSER?: { quickAction(action: "markdown", options: { url: string; userAgent?: string }): Promise<Response> };
  ASSETS?: Fetcher;
  BUDGET?: DurableObjectNamespace<import("./budget-do.js").DailyBudget>;
  TEXT_LIMITER?: RateLimit;
  FILE_LIMITER?: RateLimit;
  URL_LIMITER?: RateLimit;
  RENDER_LIMITER?: RateLimit;
  JUDGE_LIMITER?: RateLimit;
  HOST_LIMITER?: RateLimit;
  /** Comma-separated API keys that get higher limits. Secret. */
  API_KEYS?: string;
  /** Jev API key; layer 3 is offered only when set. Secret. */
  JEV_API_KEY?: string;
  /** Configuration, all optional; see config.ts for defaults. */
  [key: string]: unknown;
}
