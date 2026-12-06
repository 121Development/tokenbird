import { JevJudge, type SentenceJudge } from "@tokenbird/core";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authenticate } from "./auth.js";
import { loadConfig, type Config } from "./config.js";
import type { Env } from "./env.js";
import { ApiError } from "./errors.js";
import { aiConverter, type Converter } from "./extract/convert.js";
import { browserRenderer, type Renderer } from "./extract/url.js";
import { dohResolver, type Resolver } from "./extract/url-safety.js";
import { agentSectionHtml, guideMarkdown } from "./guide.js";
import { Limits, type BudgetStore, type Limiter } from "./limits.js";
import { apiRoutes, errorResponse, type Vars } from "./routes/api.js";
import { handleMcp, serverCard } from "./routes/mcp.js";
import type { ServiceDeps } from "./service.js";

/** Dependencies that tests and local runs can replace. */
export interface Overrides {
  fetch?: typeof fetch;
  resolve?: Resolver;
  convert?: Converter;
  render?: Renderer | null;
  limiters?: Partial<Record<"text" | "file" | "url" | "render" | "judge" | "host", Limiter>>;
  budget?: BudgetStore;
  judge?: () => SentenceJudge | undefined;
  log?: (entry: Record<string, string | number | boolean>) => void;
  config?: Partial<Config>;
}

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
  "font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function securityHeaders(h: Headers) {
  h.set("content-security-policy", CSP);
  h.set("x-content-type-options", "nosniff");
  h.set("referrer-policy", "no-referrer");
  h.set("x-frame-options", "DENY");
}

/** Does the request prefer Markdown over HTML? */
export function prefersMarkdown(accept: string | undefined): boolean {
  if (!accept) return false;
  const q = (type: string) => {
    let best = -1;
    for (const part of accept.split(",")) {
      const [t, ...params] = part.trim().split(";");
      const name = t!.trim().toLowerCase();
      if (name !== type && !(type === "text/html" && (name === "text/*" || name === "*/*"))) continue;
      const qp = params.find((p) => p.trim().startsWith("q="));
      const v = qp ? Number(qp.trim().slice(2)) : 1;
      if (name === type) return v;
      best = Math.max(best, v * 0.99);
    }
    return best;
  };
  const md = q("text/markdown");
  return md > 0 && md >= q("text/html");
}

export function createApp(over: Overrides = {}) {
  const app = new Hono<Vars & { Bindings: Env }>();

  const buildDeps = async (c: { env: Env; req: { header(n: string): string | undefined; raw: Request } }): Promise<ServiceDeps> => {
    const env = c.env ?? ({} as Env);
    const config = { ...loadConfig(env), ...over.config } as Config;
    const keyId = await authenticate(c.req.header("authorization"), env.API_KEYS);
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    const limiters = over.limiters ?? {
      text: env.TEXT_LIMITER,
      file: env.FILE_LIMITER,
      url: env.URL_LIMITER,
      render: env.RENDER_LIMITER,
      judge: env.JUDGE_LIMITER,
      host: env.HOST_LIMITER,
    };
    const budget: BudgetStore | undefined =
      over.budget ?? (env.BUDGET ? (env.BUDGET.get(env.BUDGET.idFromName("global")) as unknown as BudgetStore) : undefined);
    const origin = new URL(c.req.raw.url).origin;
    const userAgent = `TokenbirdBot/${config.version} (+${origin}/llms.txt)`;
    return {
      config,
      limits: new Limits(config, limiters, budget, { ip, keyId }),
      convert: over.convert ?? aiConverter(env.AI),
      url: {
        fetch: over.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a)),
        resolve: over.resolve ?? dohResolver(),
        render: over.render === null ? undefined : (over.render ?? (env.BROWSER ? browserRenderer(env.BROWSER, userAgent) : undefined)),
        userAgent,
      },
      judge: over.judge ?? (() => (env.JEV_API_KEY ? new JevJudge(env.JEV_API_KEY) : undefined)),
      log: over.log ?? ((e) => console.log(JSON.stringify(e))),
    };
  };

  // API: deps per request (auth may fail with 401).
  app.use("/api/v1/*", async (c, next) => {
    try {
      c.set("deps", await buildDeps(c));
    } catch (e) {
      return errorResponse(e);
    }
    await next();
  });
  app.use(
    "/api/v1/*",
    bodyLimit({
      maxSize: 12 * 1024 * 1024,
      onError: () => errorResponse(new ApiError("too_large")),
    }),
  );
  app.route("/api/v1", apiRoutes());

  app.get("/mcp/server-card", (c) => {
    const r = c.json(serverCard(new URL(c.req.url).origin));
    r.headers.set("access-control-allow-origin", "*");
    r.headers.set("cache-control", "public, max-age=3600");
    return r;
  });
  app.all("/mcp", async (c) => {
    let deps: ServiceDeps;
    try {
      deps = await buildDeps(c);
    } catch (e) {
      return errorResponse(e);
    }
    const ctx = (() => {
      try {
        return c.executionCtx;
      } catch {
        return { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
      }
    })();
    return handleMcp(c.req.raw, deps, ctx as ExecutionContext);
  });

  const guide = (c: { env: Env; req: { url: string } }) =>
    guideMarkdown(new URL(c.req.url).origin, { ...loadConfig(c.env ?? {}), ...over.config } as Config);

  app.get("/llms.txt", (c) =>
    c.body(guide(c), 200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" }),
  );

  // Home page: Markdown guide for agents that ask for it, otherwise the web page.
  app.get("/", async (c) => {
    if (prefersMarkdown(c.req.header("accept"))) {
      return c.body(guide(c), 200, { "content-type": "text/markdown; charset=utf-8", vary: "Accept" });
    }
    const res = await serveAsset(c.env, c.req.raw);
    const origin = new URL(c.req.url).origin;
    const html = (await res.text()).replace("<!--AGENT_SECTION-->", agentSectionHtml(origin));
    const h = new Headers(res.headers);
    h.set("vary", "Accept");
    h.set("link", '</llms.txt>; rel="llms-txt"; type="text/markdown"');
    h.delete("content-length");
    securityHeaders(h);
    return new Response(html, { status: res.status, headers: h });
  });

  app.get("/robots.txt", (c) =>
    c.text(`User-agent: *\nAllow: /$\nAllow: /llms.txt\nAllow: /api/v1/openapi.json\nAllow: /mcp/server-card\nAllow: /privacy\nAllow: /terms\nDisallow: /api/\n`),
  );

  app.all("*", async (c) => {
    const res = await serveAsset(c.env, c.req.raw);
    const h = new Headers(res.headers);
    securityHeaders(h);
    return new Response(res.body, { status: res.status, headers: h });
  });

  return app;
}

async function serveAsset(env: Env | undefined, req: Request): Promise<Response> {
  if (env?.ASSETS) return env.ASSETS.fetch(req);
  return new Response("Not found", { status: 404 });
}
