import type { Config, Operation } from "./config.js";
import { ApiError } from "./errors.js";

/** Same shape as the Workers Rate Limiting binding. */
export interface Limiter {
  limit(options: { key: string; delta?: number }): Promise<{ success: boolean }>;
}

/** Exact daily counters, shared by all callers (a Durable Object in production). */
export interface BudgetStore {
  /** Count one use of `op` today if under `limit`. */
  take(op: string, limit: number): Promise<{ ok: boolean; retryAfter: number }>;
}

export interface Caller {
  ip: string;
  /** Stable id of a valid API key, if one was sent. */
  keyId?: string;
}

/** Per-IP windows are 60 seconds. */
const WINDOW = 60;

/**
 * Applies the per-IP limits, the daily budgets and the switches. Per-IP
 * limiters are configured at the keyed limit; anonymous callers count
 * `keyMultiplier` per request, so a valid key gets that many times more.
 */
export class Limits {
  constructor(
    private config: Config,
    private limiters: Partial<Record<Operation | "host", Limiter>>,
    private budget: BudgetStore | undefined,
    private caller: Caller,
  ) {}

  async check(op: Operation): Promise<void> {
    if (!this.config.enabled[op]) throw new ApiError("disabled");
    const limiter = this.limiters[op];
    if (limiter) {
      const who = this.caller.keyId ? `key:${this.caller.keyId}` : `ip:${this.caller.ip}`;
      const delta = this.caller.keyId ? 1 : this.config.keyMultiplier;
      const { success } = await limiter.limit({ key: `${op}:${who}`, delta });
      if (!success) throw new ApiError("rate_limited", undefined, WINDOW);
    }
    const daily = this.config.budgets[op];
    if (daily > 0 && this.budget) {
      const r = await this.budget.take(op, daily);
      if (!r.ok) throw new ApiError("rate_limited", "Today's budget for this operation is spent. Try again tomorrow.", r.retryAfter);
    }
  }

  /** Fetches per target host, across all callers. */
  async host(host: string): Promise<void> {
    const limiter = this.limiters.host;
    if (!limiter) return;
    const { success } = await limiter.limit({ key: `host:${host.toLowerCase()}` });
    if (!success) throw new ApiError("rate_limited", "Too many requests for this site. Try again later.", WINDOW);
  }
}

/** Seconds until the next UTC midnight. */
export function secondsToMidnight(now = Date.now()): number {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

/** In-memory budget store for tests and local development. */
export class MemoryBudget implements BudgetStore {
  counts = new Map<string, number>();
  async take(op: string, limit: number) {
    const key = `${new Date().toISOString().slice(0, 10)}:${op}`;
    const n = this.counts.get(key) ?? 0;
    if (n >= limit) return { ok: false, retryAfter: secondsToMidnight() };
    this.counts.set(key, n + 1);
    return { ok: true, retryAfter: 0 };
  }
}
