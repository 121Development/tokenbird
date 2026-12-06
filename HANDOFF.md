# Handoff: tokenbird (Dec 6, 2026)

Read `PLAN.md` for the full design. This file says where the build stands and what to do next.

## Where things are

| Plan step | State |
| --- | --- |
| 1. Spikes on a deployed Worker | **Open.** Only checked locally: wink-nlp loads in ~65 ms, 10k words through layers 1, 2, 4 in ~110 ms on Node, Worker bundle 4.9 MB / 1.4 MB gzip (dry run). |
| 2. Core library (`packages/core`) | Done, merged in PR #1. |
| 3. Extraction + `/api/v1` | Done in PR #2 (open). |
| 4. Rate limits, budgets, switches | Done in PR #2. |
| 5. MCP endpoint, six tools | Done in PR #2. |
| 6. Web interface (`apps/web`) | Done in PR #2. |
| 7. Agent guide, `/llms.txt`, Server Card | Done in PR #2. |
| 8. `JevJudge` | Adapter written on this branch (see below); never called against real Jev. |
| 9. Staging + acceptance tests | **Open.** Nothing has been deployed. |

PR #2: https://github.com/121Development/tokenbird/pull/2, branch `claude/worker-api-mcp-web-179658700625485`, CI green. Merge it when you're happy with it.

Tests: `pnpm test` (core 165, Worker 102, all Node with fakes), `pnpm test:e2e` (8 Playwright browser tests, builds the page first).

## Next steps

1. **Install and check**
   ```sh
   corepack enable && pnpm install
   pnpm typecheck && pnpm test && pnpm test:e2e
   ```
2. **Log in and deploy staging** (Workers Paid is required: 10 ms CPU on Free is too little)
   ```sh
   cd apps/worker
   npx wrangler login
   pnpm --filter @tokenbird/web build           # page into apps/worker/public (gitignored)
   npx wrangler deploy --name tokenbird-staging
   ```
   Watch for: Browser Run binding (`browser`) availability on the account, rate-limit `namespace_id`s (1001-1006, any unique integers work), and the `DailyBudget` Durable Object migration (`new_sqlite_classes`).
3. **Smoke-test staging** (`U=https://tokenbird-staging.<subdomain>.workers.dev`)
   - `curl $U/api/v1/health`
   - `curl $U/api/v1/compress -H 'content-type: application/json' -d '{"text":"It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time.","level":"aggressive"}'` → `Team decided to delay launch because testing had not been completed in time.`
   - A real PDF and a real .docx: `curl -F file=@sample.pdf $U/api/v1/extract`. **Workers AI Markdown Conversion has only been faked in tests.** Check the `toMarkdown` result shape (`src/extract/convert.ts`).
   - A link: `{"url":"https://en.wikipedia.org/wiki/Plain_language"}` (expect `extraction: readability`), and a short or script-rendered page such as `https://example.com` (expect `rendered` if Browser Run works). **The Browser Run quick action is untested**: `src/extract/url.ts` `browserRenderer` assumes `env.BROWSER.quickAction("markdown", {url})` returns JSON `{success, result, meta?}`. Verify.
   - `{"url":"http://169.254.169.254/"}` → `blocked_url`.
   - `curl -H 'Accept: text/markdown' $U/`, `$U/llms.txt`, `$U/mcp/server-card`, and an MCP client (for example `npx @modelcontextprotocol/inspector`) against `$U/mcp`.
   - CPU: post ~10,000 words with `level: aggressive, bold: markdown` and read `cpuTime` from `npx wrangler tail tokenbird-staging --format json`. Target is under 1 s.
4. **Jev (layer 3).** Done and live. The Worker calls TypeSafe's API (`https://api.typesafe.ai/v1/systemone`, model `jev-latest`) with the `JEV_API_KEY` secret as a Bearer token; `JEV_API_URL` and `JEV_MODEL` vars override the defaults (`apps/worker/src/jev.ts`). The Workers AI route was removed: `typesafe/jev` is not in the account's Workers AI catalog.
   - On the arXiv paper `2603.16021v2` (about 9,500 words of body text) Jev drops nothing at 0.9, about 30 words at 0.7 and about 380 at 0.5 ("The paper is organized as follows."). The default threshold is 0.7 (lowered from the plan's 0.9); further tuning is still open.
5. **Before going public** (open questions in PLAN.md): the final privacy notice and terms (`apps/web/privacy.html` and `terms.html` are marked drafts), `CONTACT_EMAIL` in `wrangler.jsonc`, the domain, an account spending limit, whether layer 3 is offered publicly, and CORS.

## Decisions made along the way (all in the PR descriptions)

- wink-nlp tags "a just decision" as ADV, so an adverb directly before a noun is retagged ADJ (`packages/core/src/tagger.ts`).
- Layers 1 and 2 repeat until nothing changes, which keeps the output idempotent.
- Extra exception lists in `rules/en.yaml` cover "quite a few", "very much", "the very end" and "most of the votes". After editing the rules, run `pnpm --filter @tokenbird/core gen:rules`.
- A valid API key gets 10x the per-IP limits: limiters are set at the keyed limit and anonymous calls count `KEY_MULTIPLIER` (10).
- New error code `disabled` (503) for an operation switched off in `vars`.
- The rendered fallback over its limit keeps Readability's text, and fails only if that was empty.
- The web page calls `extract` and then `compress` for files and links. The API also has an `includeOriginal` option.
- The Server Card (`/mcp/server-card`) follows the fields of the experimental-ext-server-card `schema.ts`. Validate it against the published JSON Schema.

## Gotchas

- `agents/mcp` pulls in the whole Agents SDK and `cloudflare:workers`. Import from `agents/mcp/server`. Its peer dependency is the MCP SDK v2 (`@modelcontextprotocol/server@2.4.0`), not `@modelcontextprotocol/sdk`.
- Unit tests run in Node, not workerd. `apps/worker/test/cloudflare-workers-stub.ts` stands in for `cloudflare:workers`. Real bindings are only exercised on staging.
- `apps/web/e2e` is excluded from the web typecheck because it imports Worker source.
- Playwright is pinned to 1.63.0 to match the browsers the cloud sessions had. CI installs its own.
- `apps/worker/public` is build output and gitignored: build the web page before `wrangler dev` or `deploy` (`pnpm dev` and `pnpm deploy` at the root do this).
