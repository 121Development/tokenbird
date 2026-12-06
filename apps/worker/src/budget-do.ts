import { DurableObject } from "cloudflare:workers";
import { secondsToMidnight } from "./limits.js";

/**
 * Exact daily counters for costly operations. Holds numbers only: one key per
 * UTC day and operation. Old days are deleted by an alarm.
 */
export class DailyBudget extends DurableObject {
  async take(op: string, limit: number): Promise<{ ok: boolean; retryAfter: number }> {
    const day = new Date().toISOString().slice(0, 10);
    const key = `${day}:${op}`;
    const n = (await this.ctx.storage.get<number>(key)) ?? 0;
    if (n >= limit) return { ok: false, retryAfter: secondsToMidnight() };
    await this.ctx.storage.put(key, n + 1);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
    return { ok: true, retryAfter: 0 };
  }

  async alarm(): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const keys = await this.ctx.storage.list<number>();
    const old = [...keys.keys()].filter((k) => k.slice(0, 10) < today);
    if (old.length) await this.ctx.storage.delete(old);
  }
}
