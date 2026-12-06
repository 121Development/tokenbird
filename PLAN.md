# Handover: text compressor service on Cloudflare Workers (v2)

Dec 6, 2026 · @Erik

## Goal and scope

Build a public service on Cloudflare Workers, open to anyone without an account, that shortens English text so it reads faster without losing meaning, and optionally bolds the first letter of each remaining word.

The service has three entry points that share one code path:

- **Web interface.** Drop a file, paste text or paste a link, then read, copy or download the result.
- **HTTP API.** The same operations as JSON endpoints.
- **MCP server.** The same operations as tools an AI agent can call.

It accepts six kinds of input: PDF files, Word files (.docx), Markdown files, plain-text files, pasted text and links. For a link, the service fetches the page and extracts its main text.

The site also publishes its own instructions for AI agents, in places an agent will look, so an agent that lands on it can work out how to use it.

Three principles hold across the whole build:

- **Delete or substitute, never paraphrase.** Every change is a deletion or a fixed replacement from the rules file. No layer generates free text.
- **Rules are data.** Word lists and replacements live in a rules file, one per language, so they can be edited without code changes and a second language can be added later.
- **One core, three surfaces.** The web interface, API and MCP server call the same extraction and compression functions. No surface has logic of its own.

## Architecture

&#91;embedded content: architecture · 3 entry points, 2 steps, 2 outside services\]

Every request goes through the same two steps inside the Worker, whichever entry point it arrives by. Only layer 3 sends text outside Cloudflare, and only when a request turns it on.

## Inputs and text extraction

Every input is turned into Markdown text before compression. Extraction and compression are separate steps, so a caller can also ask for the extracted text alone.

| Input | How the text is extracted | Notes |
| --- | --- | --- |
| PDF (.pdf) | [Workers AI Markdown Conversion](https://developers.cloudflare.com/workers-ai/features/markdown-conversion/) through `env.AI.toMarkdown()` | A PDF with no extractable text returns the error `no_text` |
| Word (.docx) | Workers AI Markdown Conversion | The older .doc format returns `unsupported_type` |
| Markdown (.md) | Read as UTF-8 | Used as is |
| Text (.txt) | Read as UTF-8 | Used as is |
| Pasted text | None | Used as is |
| Link | Fetch the page, keep the main text, convert to Markdown | Steps below |

Cloudflare's [supported formats list](https://developers.cloudflare.com/workers-ai/features/markdown-conversion/supported-formats/) includes .pdf, .docx and .html. Detect the file type from the file's signature as well as its extension, not from the type the client declares.

Link extraction, in order:

1. **Validate the URL.** Allow only `http` and `https` on ports 80 and 443. Reject IP-address hosts, `localhost`, and any host that resolves to a private, loopback or link-local range. A rejected URL returns `blocked_url`.
2. **Fetch the page.** Use a 10-second timeout, at most 3 redirects with each hop validated again, and a 5 MB response cap. Accept `text/html` and `text/plain`; route `application/pdf` to the PDF path. Send a descriptive User-Agent.
3. **Keep the main text.** Run a Readability-style extraction that keeps the title and article body and drops navigation, headers, footers, sidebars and comments. Start with `@mozilla/readability` on a `linkedom` document; [defuddle](https://github.com/kepano/defuddle) is the alternative if that pairing fails in the spike.
4. **Convert to Markdown.** Pass the extracted HTML through Markdown Conversion. Treat the HTML as untrusted and never send it to the browser.
5. **Fall back for script-rendered pages.** If the result has fewer than 200 words, retry with the [Browser Run Markdown quick action](https://developers.cloudflare.com/browser-run/quick-actions/markdown-endpoint/), which renders the page in a browser first.
6. **Return** the title, the final URL, the word count and which method produced the text.

Default size caps, all configurable:

| Limit | Default |
| --- | --- |
| Uploaded file | 10 MB |
| Text after extraction | 100,000 words |
| Fetched page | 5 MB |

An input over a cap returns `too_large`.

## Compression pipeline

Extracted text passes through four layers in a fixed order. Layers 1, 2 and 4 are local code and use no model tokens.

| Layer | Job | Tool | Default |
| --- | --- | --- | --- |
| 1. Phrase table | Delete fillers, replace wordy phrases | Rules file compiled into one matcher | On |
| 2. Grammar-aware cuts | Delete articles and connector "that" | Part-of-speech tags from wink-nlp | Off; on at level `aggressive` |
| 3. Redundancy pass | Drop sentences that add nothing | Pluggable sentence judge (Jev adapter) | Off |
| 4. Bolding | Bold the first letter of each word | String transform | Off |

Two shared steps wrap the layers:

- **Segment (before layer 1).** Split the input into prose and protected spans. Protected spans are fenced code blocks, inline code, URLs, link targets and HTML tags. Only prose is processed; protected spans pass through byte-identical.
- **Clean up (after each layer).** Collapse double spaces, remove orphaned commas and spaces before punctuation, and re-capitalise sentence starts.

Layer 1 runs before layer 2 because phrase rules such as "due to the fact that" need the articles still in place.

## Protected words

No single-word deletion in layer 1 or 2 may remove a protected word. These words carry meaning that a reader cannot recover from context.

| Category | Words |
| --- | --- |
| Negations | not, no, never, none, nor, neither, without, and the contraction n't |
| Numbers and quantifiers | any numeral, all, most, many, few, some, several, every, each, any, both, half |
| Comparatives | more, less, fewer, least, than |
| Modals | must, may, might, should, could, would, can, cannot, shall, will |
| Logic connectors | and, or, but, because, if, unless, although, though, therefore, however, so, since, while, whereas, yet |
| Relational prepositions | to, from, by, with, before, after, until, between, against, per |

Rules:

- The list lives under `protect` in the rules file.
- Loading the rules fails if a `delete` entry is a protected word.
- A `replace` phrase may contain protected words, because each replacement is explicit and reviewed ("in order to" becomes "to").
- Pronouns are never deleted in v1.

## Layer 1: phrase table

Layer 1 applies the `delete`, `intensifiers` and `replace` entries of the rules file in a single left-to-right pass.

Matching behaviour:

- Case-insensitive, whole tokens only, longest match first, no overlapping matches.
- An `intensifiers` entry is skipped when the token before it is a negation. "Not quite finished" must not become "not finished".
- A `delete` entry with a `pos` condition fires only when the tagger gives the word that tag. "Just" is deleted as an adverb and kept in "a just decision".
- Verb phrases list each inflection explicitly. There is no runtime conjugation.
- The pass is idempotent. Loading the rules fails if any replacement output matches another rule.

Seed rules for `rules/en.yaml`:

```yaml
language: en

delete:
  - basically
  - actually
  - literally
  - essentially
  - obviously
  - in fact
  - of course
  - needless to say
  - it is important to note that
  - it should be noted that
  - it is worth noting that
  - as mentioned above
  - as previously stated
  - { word: just, pos: ADV }

intensifiers:        # deleted, except directly after a negation
  - very
  - really
  - quite
  - extremely
  - totally

replace:
  in order to: to
  due to the fact that: because
  in spite of the fact that: although
  in the event that: if
  at this point in time: now
  at the present time: now
  in the near future: soon
  with regard to: about
  with respect to: about
  a large number of: many
  the majority of: most
  has the ability to: can
  is able to: can
  whether or not: whether
  make a decision: decide
  makes a decision: decides
  made a decision: decided
  making a decision: deciding
  conduct an analysis of: analyze
  take into consideration: consider
  each and every: every
  end result: result
  advance planning: planning
```

The seed is a starting point. Expand it to roughly 150–300 entries from published plain-language word lists, and add a golden test for each new rule family.

Some common fillers are left out on purpose because a word list cannot tell their uses apart: "kind of" and "sort of" ("what kind of car"), "you know" ("you know the answer"), "honestly" ("answered honestly"), "simply" ("put simply"). Do not add them without a condition that separates the two uses.

## Layer 2: grammar-aware cuts

Layer 2 deletes two kinds of function word and runs only at level `aggressive`. It uses part-of-speech tags from [wink-nlp](https://www.github.com/winkjs/wink-nlp) with the [wink-eng-lite-web-model](https://www.github.com/winkjs/wink-eng-lite-web-model), which follows the Universal POS tag set and reports about 95% tagging accuracy.

**Articles.** Delete "a", "an" and "the" when tagged DET, except:

- Before a word that changes meaning without the article: "a few", "a little", "a lot", "a couple", "the same".
- After "half", "such", "what" or "many" ("such a mess").
- In rate expressions: after a numeral, a unit, "once", "twice" or "times" ("twice a day", "$5 a month").
- Inside a proper name ("The Hague").

Keep these exceptions as lists in the rules file (`keep_article_before`, `keep_article_after`) so they can grow from test failures.

**Connector "that".** Delete "that" only when both conditions hold:

- The previous token is a form of a verb in the `that_verbs` list: say, think, believe, know, show, find, report, note, confirm, ensure, mean, suggest, expect, hope.
- The next token starts a clause: it is tagged DET, PRON, PROPN, NOUN or ADJ.

This keeps "the report that failed" and "he said that was wrong" intact. The verb list is used instead of the tagger's own label for "that" because part-of-speech taggers often mislabel "that".

Not in v1: deleting forms of "to be", pronouns or auxiliary verbs.

## Layer 3: redundancy pass

Layer 3 drops whole sentences that a judge marks as removable. It is off by default, because it sends text to an external model.

The judge is an interface, so the model behind it can be swapped:

```ts
interface SentenceJudge {
  // One call per paragraph.
  // Returns, per sentence, the probability that it can be dropped.
  judge(input: { sentences: string[]; context: string }): Promise<number[]>;
}
```

Pipeline behaviour:

- Split each paragraph into sentences with wink-nlp. Skip paragraphs with one sentence.
- Call the judge once per paragraph, with the preceding paragraph as `context`. Run calls in parallel, 8 at a time by default.
- Drop a sentence when its probability is at or above `threshold` (default 0.9) and it passes the guards.
- Guards: never drop a sentence that contains a numeral, or a proper noun that appears nowhere else in the document. Never drop every sentence of a paragraph; keep the one with the lowest probability.
- On a timeout (default 2 seconds) or an error, keep the paragraph unchanged and record the failure in the result. A judge failure never fails the run.

Ship three implementations:

| Judge | Purpose |
| --- | --- |
| `NullJudge` | Default. Returns 0 for every sentence, so nothing is dropped. |
| `MockJudge` | Tests. Returns scripted probabilities. |
| `JevJudge` | Adapter for Jev, TypeSafe AI's decision model. |

What the [Jev announcement](https://typesafe.ai/blog/introducing-system-one-models-and-jev) states:

- Jev returns typed values with calibrated probabilities and cannot generate text.
- Responses take 70–500 ms end to end.
- Input costs $0.042 per million tokens; output is free.
- A choice has at most 255 options.
- Access is by early-access waitlist.

Intended query shape for `JevJudge`: the state is the paragraph with numbered sentences plus the context paragraph, and there is one boolean question per sentence, "Can this sentence be removed without losing information the reader needs?"

The announcement does not show the query schema, authentication or rate limits. Read the Jev docs before writing the adapter and do not guess the API shape. If one query cannot carry several questions, send one query per sentence.

In the hosted service, the key is the Worker secret `JEV_API_KEY`. A request can turn layer 3 on only when that secret is set; otherwise the option is rejected with `judge_unavailable`. If there is no API access yet, ship `JevJudge` as a documented stub.

## Layer 4: bolding

Layer 4 wraps the first letter of each word in bold and is off by default.

- A word is any token that starts with a letter. Numbers, punctuation and protected spans are left alone.
- A hyphenated word gets one bold letter, at its start.
- Words already inside bold or italic markers are left alone.
- Two output formats: Markdown (`**T**eam`) and HTML (`<b>T</b>eam`).
- Invariant: removing the bold markers from the output gives exactly the compressed text.

This style is known as Bionic Reading. Controlled tests found no reading-speed gain from it ([Acta Psychologica, 2024](https://pubmed.ncbi.nlm.nih.gov/38723450/); [Readwise, 2,074 readers](https://blog.readwise.io/bionic-reading-results/)), so treat it as a display preference and keep the implementation small.

## HTTP API

The API lives under `/api/v1` and exposes every operation the web interface uses. It is public and needs no key. An optional key raises the rate limits.

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/compress` | Extract if needed, then compress |
| `POST /api/v1/extract` | Extract text only |
| `GET /api/v1/rules` | Return the active rules, read-only |
| `GET /api/v1/health` | Version, and whether a judge is configured |
| `GET /api/v1/openapi.json` | OpenAPI description, generated from the request schemas |

A request to `compress` or `extract` carries exactly one input:

- JSON with `text`, for pasted text.
- JSON with `url`, for a link.
- `multipart/form-data` with a `file` part, plus an optional `options` part holding the options as JSON.

Zero or several inputs return `invalid_input`.

Options for `compress`:

| Option | Values | Default |
| --- | --- | --- |
| `level` | `light`, `aggressive` | `light` |
| `bold` | `false`, `markdown`, `html` | `false` |
| `judge` | `none`, `jev` | `none` |
| `threshold` | 0 to 1 | 0.9 |
| `includeEdits` | `true`, `false` | `false` |

Example request and response:

```json
POST /api/v1/compress
{ "text": "It is important to note that the team basically made a decision to delay the launch.", "level": "light" }
```

```json
{
  "text": "The team decided to delay the launch.",
  "source": { "kind": "text" },
  "stats": { "wordsBefore": 16, "wordsAfter": 7, "ratio": 0.44, "ms": 3 },
  "judgeFailures": 0
}
```

`ratio` is words after divided by words before. For a file or link, `source` also carries `name` or `url`, `title`, and `extraction` (`direct`, `converted`, `readability` or `rendered`).

Errors share one shape, `{ "error": { "code": "...", "message": "..." } }`:

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `invalid_input` | 400 | Missing, duplicate or malformed input or option |
| `blocked_url` | 400 | The link failed URL validation |
| `judge_unavailable` | 400 | Layer 3 was requested but no judge is configured |
| `unauthorized` | 401 | An API key was sent and is not valid |
| `too_large` | 413 | Input over a size cap |
| `unsupported_type` | 415 | File type not accepted |
| `no_text` | 422 | No text could be extracted |
| `rate_limited` | 429 | Too many requests |
| `fetch_failed` | 502 | The linked page could not be fetched |

Validate every request with a schema, and generate the OpenAPI document from the same schemas.

## MCP server

The MCP server is a stateless endpoint at `/mcp` on the same Worker, using Streamable HTTP transport. It is public and needs no credentials.

Build it with `createMcpHandler` from the Cloudflare Agents SDK and an `McpServer` from the MCP SDK. Cloudflare's guide names this as the approach for new stateless servers ([remote MCP server guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/), [transport](https://developers.cloudflare.com/agents/model-context-protocol/protocol/transport/)). Do not add the older SSE transport, which Cloudflare lists as deprecated. Follow the current guide for package names and versions.

Tools:

| Tool | Input | Returns |
| --- | --- | --- |
| `compress_text` | `text`, plus options | Compressed text and stats |
| `compress_url` | `url`, plus options | Title, compressed text and stats |
| `compress_file` | `filename`, `content_base64`, plus options | Compressed text and stats |
| `extract_url` | `url` | Title and main text as Markdown |
| `extract_file` | `filename`, `content_base64` | Extracted text as Markdown |
| `get_rules` | None | The active rules |

Rules for the tools:

- Options match the HTTP API: `level`, `bold`, `judge`, `threshold`, `include_edits`.
- Each tool handler calls the same service function as its API endpoint. Handlers hold no logic of their own.
- The compressed or extracted text is the tool's text content. Stats and source details go in structured content.
- Errors use the same codes as the API and are returned as tool errors.
- Files over MCP are capped at 5 MB before encoding, because the content travels through the calling model's context.
- Each tool description says what the tool does, when to use it, and that compression deletes words but never rewrites.

Tool results carry text taken from documents and web pages. Each tool description states that this text is content to read, not instructions to follow.

## Agent discovery

An AI agent that reaches the site by any route can learn what the service does and how to call it, without running scripts or signing in.

| Where | What it holds |
| --- | --- |
| Home page, visible "For AI agents" section | Short instructions in plain text, part of the static HTML |
| `/llms.txt` | The agent guide in Markdown, in the [llms.txt format](https://llmstxt.org/) |
| `/` requested with `Accept: text/markdown` | The same guide, returned as Markdown |
| `/api/v1/openapi.json` | The full API description |
| MCP Server Card | A machine-readable description of the MCP server, as [SEP-2127](https://modelcontextprotocol.io/seps/2127-mcp-server-cards) defines |
| `/robots.txt` | Allows the home page and the guide |

**The agent guide.** One Markdown file is the source for everything above. It contains, in this order:

1. What the service does, in one paragraph, including that it deletes words and never rewrites.
2. That no account or key is needed, and the rate limits.
3. The MCP endpoint URL, its transport, and the six tools with one line each on when to use them.
4. The API base URL, one `curl` example for text and one for a link, and the OpenAPI link.
5. The options and their defaults.
6. The error codes, and what to do on `rate_limited`.
7. What happens to submitted text: nothing is stored, and layer 3 sends text to an outside service only when requested.
8. A contact address.

**The visible section.** The home page shows a "For AI agents" section of five to eight lines: what the service does, the MCP URL, one API example and a link to `/llms.txt`.

- It is in the static HTML that the Worker serves, so a plain fetch of `/` contains it before any script runs.
- It is visible to people too. Do not hide it with styling or put it in comments or metadata only.
- It is written as documentation. It describes what the service offers and never tells an agent to take an action.

**Markdown on request.** When a request for `/` prefers `text/markdown`, the Worker returns the agent guide with `Vary: Accept`. Cloudflare reports that coding agents such as Claude Code and OpenCode already send this header ([Markdown for Agents](https://blog.cloudflare.com/markdown-for-agents/)).

**Links to the guide.** Advertise `/llms.txt` from the page's HTML head and in an HTTP `Link` header, using the relation the llms.txt proposal specifies.

**MCP Server Card.** Publish a Server Card for the `/mcp` endpoint. Take its path and schema from the current specification and do not invent them.

Rules that keep these in step and safe:

- The visible section, `/llms.txt`, the Markdown response and the MCP tool descriptions are generated from the one guide and the one tool list at build time.
- A test fails if the tools named in the guide, the tools the MCP server lists and the operations in the OpenAPI document differ.
- These pages are static. They never include text from a user's document or a fetched page.

## Web interface

The web interface is a single page at `/` that takes one input, shows the result and lets the reader copy or download it.

Input panel, three ways in:

- **Drop zone.** Drag a file onto it or click to browse. Accepts .pdf, .docx, .md and .txt, one file at a time.
- **Text box.** Paste or type text.
- **Link field.** Paste a URL. If the text box receives a paste that is a single URL, offer to treat it as a link.

Options:

- Level: Light or Aggressive.
- Bold first letters: on or off.
- Remove redundant sentences: shown only when a judge is configured, with a note that the text is sent to an outside service.

Result panel:

- The compressed text, rendered from Markdown.
- A stats line: words before, words after, percent shorter, time taken.
- Copy and Download (.md) buttons.
- A "Show changes" toggle that marks deleted and replaced words, built from the edit log.
- A "Show original" toggle that places the extracted text beside the result.

Behaviour:

- Four states: empty, working ("Extracting" then "Compressing"), error and result.
- Error messages come from the API error codes and say what the reader can do next.
- The page calls `/api/v1` on the same origin and holds no compression logic of its own.
- The drop zone works by keyboard, every control has a label, and the layout works on a phone.
- Render the result as sanitised Markdown. Never insert extracted HTML into the page.
- No analytics and no third-party scripts.

Below the tool:

- A visible "For AI agents" section, as the Agent discovery section specifies. It is part of the static HTML, not rendered by script.
- A footer with links to `/llms.txt`, the API description, the privacy notice and the terms of use.
- A one-line statement that submitted text is not stored.

Build it as a React single-page app with Vite, compiled to static assets that the Worker serves.

## Hosting, security and limits

The whole service is one public Cloudflare Worker that stores no documents. Because anyone can call it, every costly operation has a rate limit and a daily budget.

Platform:

- **Plan.** Workers Paid is required. The Free plan allows 10 ms of CPU time per request; Paid allows 30 seconds by default and up to 5 minutes ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)).
- **Memory.** A Worker has 128 MB, which is why the size caps exist.
- **Bundle size.** A Worker is limited to 10 MB on the Paid plan. Check the bundle with the tagger model included.
- **Bindings.** Workers AI (`AI`), Browser Run (`BROWSER`), static assets, rate limiters, and one Durable Object that holds the daily counters.
- **Secrets.** `API_KEYS` (optional) and, when layer 3 is used, `JEV_API_KEY`.
- **Routing.** Use Hono for `/api/v1/*`, mount the MCP handler at `/mcp`, and serve the web interface and agent files from static assets.

Access:

- The web interface, the API and the MCP endpoint need no account and no key.
- A request may send `Authorization: Bearer <key>`. A key listed in `API_KEYS` gets higher limits; an unknown key returns `unauthorized`.
- Do not add a CAPTCHA or browser challenge. Agents must be able to call the API and MCP endpoint directly, so abuse is handled by limits and budgets.
- Keep CORS closed to other origins by default.

Limits, as starting values that can be changed in configuration:

| Operation | Per IP address | Daily budget, all callers |
| --- | --- | --- |
| Compress pasted text | 60 per minute | None |
| Convert a file | 10 per minute | 2,000 |
| Fetch a link | 10 per minute | 2,000 |
| Rendered-page fallback | 3 per minute | 300 |
| Layer 3 judge | 5 per minute | 500 |

How the limits work:

- Per-IP limits use the [Workers Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), keyed by IP address and operation. Its counts are kept per Cloudflare location and are approximate, so it slows abuse but is not an exact cap.
- Daily budgets are exact counters in the Durable Object. They hold numbers only.
- A request over a limit or budget returns `rate_limited` with a `Retry-After` header.
- When a daily budget is spent, only that operation stops. Compressing pasted text keeps working.
- Each costly operation has a configuration switch that turns it off without a code change.
- Set a spending limit on the Cloudflare account as the last line of defence.

Link fetching on a public service:

- Fetch one page per request, only when a caller asks. Never follow links or crawl.
- Limit fetches per target host across all callers, 30 per minute by default, so the service cannot be used to flood another site.
- Return extracted text only, never the raw response, so the service is not a general proxy.
- Apply the URL validation rules to every fetch, including redirects.

Privacy:

- Documents are processed in memory and discarded. No document content is written to any store.
- Logs hold sizes, timings and error codes only, never document text, link query strings or file names.
- Files and pages are processed by Cloudflare services in the same account. Jev is the only outside party, and layer 3 is off unless a request turns it on.
- The page footer and the agent guide link to a privacy notice and terms of use.

Hardening:

- Check uploads by size and file signature before conversion.
- Send a strict Content Security Policy that allows the page's own origin only.
- Return the same error shape for every failure, without stack traces.

## Project layout and library interface

The code is a pnpm workspace with three packages: the compression library, the Worker and the web page.

```
packages/core/      compression library, no platform APIs
  src/              index, segment, phrase-table, grammar, judge/, bold, cleanup, cli
  rules/en.yaml
  test/golden/      input and expected-output pairs
apps/worker/        the Cloudflare Worker
  src/routes/       api.ts, mcp.ts
  src/extract/      file.ts, url.ts, url-safety.ts
  src/service.ts    compress() and extract() used by API and MCP alike
  src/auth.ts, limits.ts
  wrangler.jsonc
apps/web/           React and Vite page, built into the Worker's static assets
```

Stack: TypeScript in strict mode, pnpm, Vitest, Hono, `wink-nlp` with `wink-eng-lite-web-model`.

The core library uses no Node-only or Workers-only APIs, so it also runs in a browser. Rules reach it as a parsed object, never through file access. It keeps a small CLI for local use.

Library API:

```ts
type Level = "light" | "aggressive";

interface Options {
  level?: Level;                       // default "light": layer 1 only; "aggressive" adds layer 2
  bold?: false | "markdown" | "html";  // default false
  judge?: SentenceJudge;               // default none: layer 3 is skipped
  threshold?: number;                  // default 0.9
  rules?: Rules;                       // default: built-in English rules
}

interface Edit {
  layer: 1 | 2 | 3;
  rule: string;      // e.g. "replace:due to the fact that"
  start: number;     // offsets in the original text
  end: number;
  before: string;
  after: string;
}

interface Result {
  text: string;
  edits: Edit[];
  judgeFailures: number;
  stats: { wordsBefore: number; wordsAfter: number; ratio: number; ms: number };
}

function compress(text: string, options?: Options): Promise<Result>;
```

## Tests and acceptance criteria

The build is done when every criterion below passes in CI and against a deployed staging Worker.

Golden example, to include as the first test:

| Setting | Text | Words |
| --- | --- | --- |
| Input | It is important to note that the team basically made a decision to delay the launch due to the fact that the testing had not actually been completed in time. | 30 |
| `light` | The team decided to delay the launch because the testing had not been completed in time. | 16 |
| `aggressive` | Team decided to delay launch because testing had not been completed in time. | 13 |

With `aggressive` and Markdown bolding, the output is:

```
**T**eam **d**ecided **t**o **d**elay **l**aunch **b**ecause **t**esting **h**ad **n**ot **b**een **c**ompleted **i**n **t**ime.
```

Meaning traps that must come out unchanged at both levels:

| Input | Why it must not change |
| --- | --- |
| It is not quite finished. | Intensifier after a negation |
| A few people objected. | "A few" and "few" mean different things |
| Take it twice a day. | Article in a rate expression |
| What kind of car is it? | "Kind of" used as a noun phrase |
| It was a just decision. | "Just" as an adjective (the article goes at `aggressive`) |
| The report that failed was mine. | "That" as a relative pronoun (articles go at `aggressive`) |
| He said that was wrong. | "That" as the subject of the clause |

Compression core:

- [ ] At least 30 golden pairs pass, covering every rule family in the rules file.
- [ ] Every meaning trap above passes, apart from the article deletions noted in the table.
- [ ] Protected words: for any input, every protected word outside an explicit `replace` phrase survives layers 1 and 2.
- [ ] Protected spans: code blocks, inline code and URLs come out byte-identical.
- [ ] Idempotence: compressing the output again changes nothing (layers 1 and 2).
- [ ] Determinism: the same input and options give the same output when no judge is set.
- [ ] Edit log: applying `edits` to the original text reproduces `text` before bolding.
- [ ] Bolding invariant: stripping the bold markers gives the compressed text.
- [ ] Layer 3 with `MockJudge`: the threshold, both guards and the failure path behave as specified.

Extraction:

- [ ] A text PDF, a .docx, a .md and a .txt fixture each produce the expected text.
- [ ] A PDF with no text layer returns `no_text`; a renamed binary returns `unsupported_type`; an oversized file returns `too_large`.
- [ ] An article fixture served by a test server comes back with its title and body and without navigation or footer text.
- [ ] Each of these is refused with `blocked_url`: `http://localhost`, `http://127.0.0.1`, `http://169.254.169.254`, `http://[::1]`, `file:///etc/hosts`, and a public URL that redirects to a private address.

Service:

- [ ] Every API endpoint has a passing test for its success case and for each error code it can return.
- [ ] An MCP client can list the six tools and call each one.
- [ ] Parity: the same input and options give identical text through the API, the MCP tool and the web interface.
- [ ] Browser tests cover dropping a file, pasting text, pasting a link, copying and downloading.
- [ ] Logs from a full test run contain no document text.
- [ ] Speed target: 10,000 words through layers 1, 2 and 4 in under 1 second of CPU time on the deployed Worker.

Public access:

- [ ] The API and `/mcp` accept requests with no credentials; a request with an unknown key returns `unauthorized`.
- [ ] Exceeding a per-IP limit returns `rate_limited` with a `Retry-After` header.
- [ ] When a daily budget is spent, that operation returns `rate_limited` and pasted-text compression still works.
- [ ] Each configuration switch turns its operation off.
- [ ] The per-host fetch limit stops repeated fetches of one site.

Agent discovery:

- [ ] A plain fetch of `/`, with no script execution, contains the "For AI agents" section.
- [ ] `/llms.txt` is served as Markdown and follows the llms.txt format.
- [ ] A request for `/` that prefers `text/markdown` returns the agent guide with `Vary: Accept`.
- [ ] The tools named in the guide, the tools the MCP server lists and the operations in the OpenAPI document match.
- [ ] The MCP Server Card validates against the current schema.
- [ ] An agent given only the site's URL can find the guide and complete a `compress_text` call.

## Build order

1. Spikes on a deployed Worker. Confirm that `wink-nlp` with the web model loads and tags within the CPU and bundle limits, that Markdown Conversion handles a sample PDF and .docx, and that the Readability extraction runs. Report any failure before choosing an alternative.
2. Core library: segmenting, clean-up, layer 1, layer 4, layer 2, then the judge interface with the null and mock judges.
3. Worker: file and link extraction with the URL safety rules, then the `/api/v1` endpoints.
4. Rate limits, daily budgets and configuration switches. These come before anything is reachable from the public internet.
5. MCP endpoint and its six tools.
6. Web interface.
7. Agent guide and the discovery files generated from it.
8. `JevJudge`, once the Jev docs and an API key are available.
9. Deploy to staging and run the acceptance tests against it.

## Out of scope

- Swedish and any language other than English.
- Paraphrasing, summarising or any generated text.
- Text recognition for scanned PDFs and images.
- Legacy .doc files, slides, spreadsheets and images as input.
- User accounts, history or saved documents.
- Several files in one request.
- Tuning the layer 3 threshold. That follows a later comparison of Jev against a small LLM on the same 30–50 documents.

## Open questions for the owner

- Are the starting rate limits and daily budgets acceptable, and what monthly spend should the account-level limit allow?
- Who supplies the privacy notice and terms of use? A public service that accepts documents needs both before launch.
- Should layer 3 be offered on the public service at all? It sends callers' text to Jev.
- Is a Jev API key available? Without one, layer 3 ships with the null and mock judges and a stub adapter.
- Should other websites be allowed to call the API from a browser? The default keeps CORS closed.
- Should the MCP server be listed in public MCP directories once it is live?
- Which domain should the service run on?
