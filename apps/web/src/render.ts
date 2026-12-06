import DOMPurify from "dompurify";
import { marked } from "marked";
import type { Edit } from "./api";

/** Render Markdown to sanitised HTML. Raw HTML in the Markdown is escaped, never inserted. */
export function renderMarkdown(md: string): string {
  const renderer = new marked.Renderer();
  renderer.html = ({ text }) => escapeHtml(text);
  const html = marked.parse(md, { renderer, async: false, gfm: true, breaks: false }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input", "img"], FORBID_ATTR: ["style"] });
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export type Segment = { kind: "same" | "del" | "ins"; text: string; rule?: string };

/** Build the "Show changes" view from the edit log: deleted text marked, replacements shown. */
export function changeSegments(original: string, edits: Edit[]): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  const blank = (t: string) => !t.trim();
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    if (e.start > at) out.push({ kind: "same", text: original.slice(at, e.start) });
    if (!blank(e.before) && e.after.toLowerCase() === e.before.toLowerCase()) {
      out.push({ kind: "same", text: e.after }); // capitalisation only
    } else {
      if (!blank(e.before)) out.push({ kind: "del", text: e.before, rule: e.rule });
      if (!blank(e.after)) out.push({ kind: "ins", text: e.after, rule: e.rule });
      else if (e.after) out.push({ kind: "same", text: e.after });
    }
    at = e.end;
  }
  if (at < original.length) out.push({ kind: "same", text: original.slice(at) });
  return out;
}
