import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { countWords } from "@tokenbird/core";
import { ApiError } from "../errors.js";
import type { Converter } from "./convert.js";
import { checkUrl, type Resolver } from "./url-safety.js";

export type Extraction = "direct" | "converted" | "readability" | "rendered";

export interface UrlExtraction {
  text: string;
  title: string;
  url: string;
  words: number;
  extraction: Extraction;
}

/** Renders a page in a browser and returns its Markdown (Browser Run quick action). */
export type Renderer = (url: string) => Promise<{ markdown: string; title?: string; finalUrl?: string }>;

export interface UrlDeps {
  fetch: typeof fetch;
  resolve: Resolver;
  convert: Converter;
  /** Called before the rendered fallback; may throw rate_limited. Return false to skip it. */
  allowRender: () => Promise<boolean>;
  render?: Renderer;
  /** Called once per fetched host (redirect hops included); may throw rate_limited. */
  onHost: (host: string) => Promise<void>;
  userAgent: string;
  timeoutMs: number;
  maxRedirects: number;
  maxBytes: number;
  minWords: number;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > max) throw new ApiError("too_large", "The page is too large.");
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new ApiError("too_large", "The page is too large.");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function charsetOf(contentType: string): string {
  return contentType.match(/charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
}

function decode(bytes: Uint8Array, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType)).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Fetch with manual redirects, validating every hop. */
async function safeFetch(raw: string, deps: UrlDeps): Promise<{ res: Response; url: URL }> {
  let url = await checkUrl(raw, deps.resolve);
  const signal = AbortSignal.timeout(deps.timeoutMs);
  for (let hop = 0; ; hop++) {
    await deps.onHost(url.hostname);
    let res: Response;
    try {
      res = await deps.fetch(url.toString(), {
        redirect: "manual",
        signal,
        headers: { "user-agent": deps.userAgent, accept: "text/html,text/plain,application/pdf;q=0.9,*/*;q=0.1" },
      });
    } catch {
      throw new ApiError("fetch_failed");
    }
    if (res.status >= 300 && res.status < 400 && res.headers.has("location")) {
      if (hop >= deps.maxRedirects) throw new ApiError("fetch_failed", "The link redirects too many times.");
      const next = new URL(res.headers.get("location")!, url).toString();
      await res.body?.cancel();
      url = await checkUrl(next, deps.resolve);
      continue;
    }
    if (!res.ok) throw new ApiError("fetch_failed", `The page returned HTTP ${res.status}.`);
    return { res, url };
  }
}

/** Keep the main text of an HTML page. Returns title and cleaned HTML. */
export function readability(html: string, url: string): { title: string; html: string } {
  const { document } = parseHTML(html);
  // Readability resolves relative links against the document URL.
  try {
    const base = document.createElement("base");
    base.setAttribute("href", url);
    document.head?.prepend(base);
  } catch {
    /* ignore */
  }
  const article = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0]).parse();
  const title = (article?.title ?? document.title ?? "").trim();
  return { title, html: article?.content ?? "" };
}

const stripTitle = (md: string) => md.replace(/^\s+/, "");

export async function extractUrl(raw: string, deps: UrlDeps): Promise<UrlExtraction> {
  const { res, url } = await safeFetch(raw, deps);
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  const bytes = await readCapped(res, deps.maxBytes);
  const finalUrl = url.toString();

  if (type.startsWith("application/pdf")) {
    const text = await deps.convert("page.pdf", new Blob([bytes], { type: "application/pdf" }));
    if (!/[\p{L}\p{N}]/u.test(text)) throw new ApiError("no_text");
    return { text, title: "", url: finalUrl, words: countWords(text), extraction: "converted" };
  }
  if (type.startsWith("text/plain")) {
    const text = decode(bytes, type);
    if (!text.trim()) throw new ApiError("no_text");
    return { text, title: "", url: finalUrl, words: countWords(text), extraction: "direct" };
  }
  if (!type.startsWith("text/html") && !type.startsWith("application/xhtml")) throw new ApiError("unsupported_type", "The link isn't a web page, PDF or text file.");

  const page = readability(decode(bytes, type), finalUrl);
  let text = "";
  if (page.html.trim()) {
    text = stripTitle(await deps.convert("page.html", new Blob([page.html], { type: "text/html" })));
  }
  let words = countWords(text);
  let extraction: Extraction = "readability";
  let title = page.title;

  let renderAllowed = false;
  if (words < deps.minWords && deps.render) {
    try {
      renderAllowed = await deps.allowRender();
    } catch (e) {
      // Over the render limit or switched off: keep what readability found.
      if (words === 0) throw e;
    }
  }
  if (renderAllowed && deps.render) {
    try {
      const r = await deps.render(finalUrl);
      // A browser follows redirects itself; refuse a result from a private address.
      if (r.finalUrl) await checkUrl(r.finalUrl, deps.resolve);
      const w = countWords(r.markdown);
      if (w > words) {
        text = r.markdown;
        words = w;
        extraction = "rendered";
        title = r.title || title;
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "blocked_url") throw e;
      // Rendering is a best-effort fallback; keep what we have.
    }
  }
  if (words === 0) throw new ApiError("no_text");
  return { text, title, url: finalUrl, words, extraction };
}

/** Renderer using the Browser Run binding's Markdown quick action. */
export function browserRenderer(binding: NonNullable<import("../env.js").Env["BROWSER"]>, userAgent: string): Renderer {
  return async (url) => {
    const res = await binding.quickAction("markdown", { url, userAgent });
    if (!res.ok) throw new Error(`render ${res.status}`);
    const body = (await res.json()) as { success?: boolean; result?: string; meta?: { title?: string; finalUrl?: string } };
    if (!body.success || typeof body.result !== "string") throw new Error("render failed");
    return { markdown: body.result, title: body.meta?.title, finalUrl: body.meta?.finalUrl };
  };
}
