import type { Env } from "./env.js";

export type Operation = "text" | "file" | "url" | "render" | "judge";

export interface Config {
  version: string;
  /** Operation switches: false turns the operation off. */
  enabled: Record<Operation, boolean>;
  /** Daily budgets, all callers. 0 = no budget. */
  budgets: Record<Operation, number>;
  /** A request with a valid API key counts this many times less against per-IP limits. */
  keyMultiplier: number;
  maxFileBytes: number;
  maxMcpFileBytes: number;
  maxWords: number;
  maxPageBytes: number;
  fetchTimeoutMs: number;
  maxRedirects: number;
  renderMinWords: number;
  judgeTimeoutMs: number;
  judgeConcurrency: number;
  contactEmail: string;
}

export const VERSION = "0.1.0";

const num = (v: unknown, d: number) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : d;
};
const flag = (v: unknown, d: boolean) => {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return d;
  return !/^(0|false|off|no)$/i.test(v.trim());
};

export function loadConfig(env: Env): Config {
  return {
    version: VERSION,
    enabled: {
      text: flag(env.TEXT_ENABLED, true),
      file: flag(env.FILE_ENABLED, true),
      url: flag(env.URL_ENABLED, true),
      render: flag(env.RENDER_ENABLED, true),
      judge: flag(env.JUDGE_ENABLED, true),
    },
    budgets: {
      text: num(env.TEXT_DAILY_BUDGET, 0),
      file: num(env.FILE_DAILY_BUDGET, 2000),
      url: num(env.URL_DAILY_BUDGET, 2000),
      render: num(env.RENDER_DAILY_BUDGET, 300),
      judge: num(env.JUDGE_DAILY_BUDGET, 500),
    },
    keyMultiplier: Math.max(1, Math.floor(num(env.KEY_MULTIPLIER, 10))),
    maxFileBytes: num(env.MAX_FILE_BYTES, 10 * 1024 * 1024),
    maxMcpFileBytes: num(env.MAX_MCP_FILE_BYTES, 5 * 1024 * 1024),
    maxWords: num(env.MAX_WORDS, 100_000),
    maxPageBytes: num(env.MAX_PAGE_BYTES, 5 * 1024 * 1024),
    fetchTimeoutMs: num(env.FETCH_TIMEOUT_MS, 10_000),
    maxRedirects: num(env.MAX_REDIRECTS, 3),
    renderMinWords: num(env.RENDER_MIN_WORDS, 200),
    judgeTimeoutMs: num(env.JUDGE_TIMEOUT_MS, 2000),
    judgeConcurrency: num(env.JUDGE_CONCURRENCY, 8),
    contactEmail: typeof env.CONTACT_EMAIL === "string" ? env.CONTACT_EMAIL : "",
  };
}
