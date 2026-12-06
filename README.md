# tokenbird

Shortens English text so it reads faster without losing meaning. Every change
is a deletion or a fixed replacement from a rules file; nothing is paraphrased.
See [PLAN.md](PLAN.md) for the full design.

## Layout

| Path | What |
| --- | --- |
| `packages/core` | Compression library. No platform APIs; runs in Node, Workers and browsers. |
| `apps/worker` | Cloudflare Worker: `/api/v1`, `/mcp`, `/llms.txt`, and the web page as static assets. |
| `apps/web` | React + Vite page, built into `apps/worker/public`. |

## Core library

```ts
import { compress } from "@tokenbird/core";

const r = await compress("It is important to note that the team basically made a decision to delay the launch.", {
  level: "light",      // "aggressive" also deletes articles and connector "that"
  bold: false,         // "markdown" | "html" bolds the first letter of each word
});
r.text; // "The team decided to delay the launch."
```

Layers, in order: 1 phrase table (always), 2 grammar-aware cuts (`aggressive`),
3 redundancy pass (only with a `judge`), 4 bolding (only with `bold`).

Rules live in `packages/core/rules/en.yaml`. After editing it, run
`pnpm --filter @tokenbird/core gen:rules`; a test fails if the generated
module is stale, and loading fails on a rule that breaks a safety check.

```sh
pnpm install
pnpm test
echo "In order to win, we basically trained." | pnpm --filter @tokenbird/core cli --aggressive
```

## Worker

```sh
pnpm test        # core + Worker unit tests (Node, with fakes for Workers AI and the network)
pnpm test:e2e    # builds the page and runs the browser tests
pnpm dev         # builds the page and runs wrangler dev
pnpm deploy      # builds the page and deploys (needs a Cloudflare account on Workers Paid)
```

Configuration lives in `apps/worker/wrangler.jsonc` (`vars` for switches, budgets and caps;
`ratelimits` for per-IP limits). Secrets: `API_KEYS` (optional, comma-separated) and
`JEV_API_KEY` (only if layer 3 is offered).

| Path | What |
| --- | --- |
| `/` | Web page, or the agent guide when the request prefers `text/markdown` |
| `/api/v1/compress`, `/api/v1/extract` | JSON (`text` or `url`) or multipart (`file`) |
| `/api/v1/rules`, `/api/v1/health`, `/api/v1/openapi.json` | Read-only |
| `/mcp` | MCP server, stateless Streamable HTTP, six tools |
| `/mcp/server-card` | MCP Server Card |
| `/llms.txt` | Agent guide |
