import type { Config } from "./config.js";
import { MESSAGES, STATUS, type ErrorCode } from "./errors.js";
import { TOOLS } from "./tools.js";

/**
 * The agent guide. /llms.txt, the Markdown response for "/", the visible
 * "For AI agents" section and the MCP tool descriptions all come from this
 * file and tools.ts. It never contains text from a user's document.
 */
export function guideMarkdown(origin: string, config: Config): string {
  const tools = TOOLS.map((t) => `- \`${t.name}\`: ${t.when}`).join("\n");
  const errors = (Object.keys(STATUS) as ErrorCode[])
    .filter((c) => c !== "internal")
    .map((c) => `- \`${c}\` (HTTP ${STATUS[c]}): ${MESSAGES[c]}`)
    .join("\n");
  return `# Tokenbird

> Tokenbird shortens English text so it reads faster without losing meaning. It deletes filler words and applies fixed replacements from a published rules file (for example "in order to" becomes "to"). It never rewrites, paraphrases or summarises. It accepts pasted text, links, and PDF, Word (.docx), Markdown and text files.

## Access

No account or key is needed. Limits per IP address: 60 text requests, 10 file conversions, 10 link fetches and 3 rendered pages per minute. Some operations also have a daily budget for all callers. An optional API key (\`Authorization: Bearer <key>\`) raises the per-IP limits.

## MCP server

- Endpoint: ${origin}/mcp
- Transport: Streamable HTTP, stateless. No credentials needed.
- Server card: ${origin}/mcp/server-card

Tools:

${tools}

## HTTP API

Base URL: ${origin}/api/v1. Full description: [OpenAPI](${origin}/api/v1/openapi.json).

Compress text:

\`\`\`sh
curl -s ${origin}/api/v1/compress -H 'content-type: application/json' \\
  -d '{"text": "It is important to note that the team basically made a decision to delay the launch.", "level": "light"}'
\`\`\`

Compress a web page:

\`\`\`sh
curl -s ${origin}/api/v1/compress -H 'content-type: application/json' \\
  -d '{"url": "https://example.com/article"}'
\`\`\`

Send a file as \`multipart/form-data\` with a \`file\` part and an optional \`options\` part holding the options as JSON. \`POST /api/v1/extract\` takes the same inputs and returns the text without compressing it.

## Options

- \`level\`: \`light\` (default) or \`aggressive\`. Aggressive also deletes articles and connector "that".
- \`bold\`: \`false\` (default), \`markdown\` or \`html\`. Bolds the first letter of each word.
- \`judge\`: \`none\` (default) or \`jev\`. Drops redundant sentences using an outside model; only when the service has one configured.
- \`threshold\`: 0 to 1, default 0.7. How sure the judge must be before a sentence is dropped.
- \`dropReferences\`: \`true\` or \`false\` (default). Deletes reference sections ("References", "Bibliography") whole and reports the words removed as \`stats.referencesWords\`.
- \`includeEdits\`: \`true\` or \`false\` (default). Returns every deletion and replacement.

## Errors

Every error has the shape \`{"error": {"code": "...", "message": "..."}}\`.

${errors}

On \`rate_limited\`, wait for the number of seconds in the \`Retry-After\` header before trying again.

## Privacy

Submitted text, files and pages are processed in memory and not stored. Logs hold sizes, timings and error codes only. Files and pages are processed by Cloudflare services. Text is sent to an outside service (Jev) only when a request sets \`judge\` to \`jev\`.

- [Privacy notice](${origin}/privacy)
- [Terms of use](${origin}/terms)${config.contactEmail ? `\n- Contact: ${config.contactEmail}` : ""}
`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The visible "For AI agents" section of the home page. Documentation only. */
export function agentSectionHtml(origin: string): string {
  return `<section id="for-ai-agents" aria-labelledby="agents-heading">
<h2 id="agents-heading">For AI agents</h2>
<p>Tokenbird shortens English text, files and web pages by deleting words and applying fixed replacements. It never rewrites or summarises. No account or key is needed.</p>
<p>MCP server (Streamable HTTP): <code>${esc(origin)}/mcp</code>, with tools ${TOOLS.map((t) => `<code>${t.name}</code>`).join(", ")}.</p>
<p>HTTP API: <code>POST ${esc(origin)}/api/v1/compress</code> with JSON <code>{"text": "..."}</code> or <code>{"url": "..."}</code>. Described in <a href="/api/v1/openapi.json">OpenAPI</a>.</p>
<p>Full guide for agents: <a href="/llms.txt">/llms.txt</a>.</p>
</section>`;
}
