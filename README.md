# tokenbird

Shortens English text so it reads faster without losing meaning. Every change
is a deletion or a fixed replacement from a rules file; nothing is paraphrased.
See [PLAN.md](PLAN.md) for the full design.

## Layout

| Path | What |
| --- | --- |
| `packages/core` | Compression library. No platform APIs; runs in Node, Workers and browsers. |
| `apps/worker` | Cloudflare Worker: web page, `/api/v1`, `/mcp` (not built yet). |
| `apps/web` | React + Vite page (not built yet). |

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
