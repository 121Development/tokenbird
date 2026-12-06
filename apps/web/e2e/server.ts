// Local server for browser tests: the real Worker app (API, MCP, guide) with
// the built web page as static assets, and fakes for Workers AI and the network.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../../worker/src/app.js";

const publicDir = fileURLToPath(new URL("../../worker/public/", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };

const ARTICLE = `<!doctype html><html><head><title>Launch delayed</title></head><body><nav>NAV</nav><article><h1>Launch delayed</h1>
${"<p>It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time.</p>".repeat(10)}
</article><footer>FOOTER</footer></body></html>`;

const assets = {
  async fetch(req: Request) {
    let path = new URL(req.url).pathname;
    if (path === "/") path = "/index.html";
    if (!extname(path)) path += ".html";
    const file = normalize(join(publicDir, path));
    if (!file.startsWith(publicDir)) return new Response("Not found", { status: 404 });
    try {
      return new Response(await readFile(file), { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  },
};

const app = createApp({
  fetch: (async (url: string) =>
    url === "https://news.example.com/article"
      ? new Response(ARTICLE, { headers: { "content-type": "text/html" } })
      : new Response("gone", { status: 404 })) as unknown as typeof fetch,
  resolve: async () => ["93.184.215.14"],
  convert: async (name, blob) => {
    const t = await blob.text();
    if (name.endsWith(".html")) return t.replace(/<h1>(.*?)<\/h1>/g, "# $1\n\n").replace(/<\/p>/g, "\n\n").replace(/<[^>]+>/g, "").trim();
    return "Converted document text.";
  },
  render: null,
  log: () => {},
});

const port = Number(process.env.PORT ?? 8799);
createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(`http://localhost:${port}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : v ? [[k, v]] : [])) as [string, string][],
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  const response = await app.fetch(request, { ASSETS: assets } as never);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`e2e server on http://localhost:${port}`));
