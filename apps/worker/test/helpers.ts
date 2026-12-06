import type { SentenceJudge } from "@tokenbird/core";
import { createApp, type Overrides } from "../src/app.js";
import type { Env } from "../src/env.js";
import { MemoryBudget, type Limiter } from "../src/limits.js";

/** Fixed-window limiter with the binding's semantics (delta counts; allowed while below the limit). */
export class FakeLimiter implements Limiter {
  counts = new Map<string, number>();
  constructor(public max: number) {}
  async limit({ key, delta = 1 }: { key: string; delta?: number }) {
    const n = this.counts.get(key) ?? 0;
    if (n >= this.max) return { success: false };
    this.counts.set(key, n + delta);
    return { success: true };
  }
}

export interface Site {
  status?: number;
  type?: string;
  body?: string | Uint8Array;
  location?: string;
}

export function setup(opts: {
  sites?: Record<string, Site>;
  dns?: Record<string, string[]>;
  convert?: Overrides["convert"];
  render?: Overrides["render"];
  judge?: () => SentenceJudge | undefined;
  config?: Overrides["config"];
  limits?: Partial<Record<"text" | "file" | "url" | "render" | "judge" | "host", number>>;
  env?: Partial<Env>;
} = {}) {
  const logs: Array<Record<string, unknown>> = [];
  const fetched: string[] = [];
  const budget = new MemoryBudget();
  const l = { text: 600, file: 100, url: 100, render: 30, judge: 50, host: 30, ...opts.limits };
  const limiters = Object.fromEntries(Object.entries(l).map(([k, v]) => [k, new FakeLimiter(v)]));
  const app = createApp({
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      fetched.push(url);
      const s = opts.sites?.[url];
      if (!s) return new Response("not found", { status: 404 });
      const headers: Record<string, string> = { "content-type": s.type ?? "text/html; charset=utf-8" };
      if (s.location) headers.location = s.location;
      return new Response(s.body ?? "", { status: s.status ?? (s.location ? 302 : 200), headers });
    }) as typeof fetch,
    resolve: async (host) => opts.dns?.[host] ?? ["93.184.215.14"],
    convert:
      opts.convert ??
      (async (name, blob) => {
        const t = await blob.text();
        if (name.endsWith(".html")) return t.replace(/<h1[^>]*>(.*?)<\/h1>/gi, "# $1\n\n").replace(/<p[^>]*>/gi, "").replace(/<\/p>/gi, "\n\n").replace(/<[^>]+>/g, "").trim();
        if (t.includes("NO_TEXT")) return "";
        return `# Converted\n\nConverted text from ${name}.`;
      }),
    render: opts.render ?? null,
    limiters,
    budget,
    judge: opts.judge ?? (() => undefined),
    log: (e) => logs.push(e),
    config: opts.config,
  });
  const env = { API_KEYS: "good-key", ...opts.env } as Env;
  const req = async (path: string, init?: RequestInit): Promise<Response> =>
    app.fetch(new Request(`https://tokenbird.test${path}`, { ...init, headers: { "cf-connecting-ip": "203.0.113.9", ...(init?.headers as Record<string, string>) } }), env);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    req(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
  const upload = (path: string, name: string, content: string | Uint8Array, options?: unknown) => {
    const form = new FormData();
    form.set("file", new File([content], name));
    if (options !== undefined) form.set("options", JSON.stringify(options));
    return req(path, { method: "POST", body: form });
  };
  return { app, env, req, post, upload, logs, fetched, budget, limiters: limiters as Record<string, FakeLimiter> };
}

export const ARTICLE = `<!doctype html><html><head><title>Launch delayed</title></head><body>
<nav>Home | Products | NAVIGATION-TEXT</nav>
<header><div class="site-header">HEADER-TEXT</div></header>
<main><article>
<h1>Launch delayed</h1>
${Array.from({ length: 12 }, (_, i) => `<p>Paragraph ${i + 1}. It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time, and the engineers wanted more data before they agreed on a new date.</p>`).join("\n")}
</article></main>
<aside class="sidebar">SIDEBAR-TEXT</aside>
<footer>FOOTER-TEXT Copyright</footer>
</body></html>`;
