/**
 * Segmenting: split input into tokens. Protected spans (fenced code, inline
 * code, URLs, link targets, HTML tags) become single opaque tokens that no
 * layer may change. Prose is split into words, whitespace and punctuation.
 */

export type TokenKind = "word" | "ws" | "punct" | "protected";

export interface Token {
  kind: TokenKind;
  /** Offsets in the original text. */
  start: number;
  end: number;
  /** Original text of the token. */
  orig: string;
  /** Current text; "" once deleted. */
  text: string;
  /** Layer and rule of the last change, if any. */
  layer?: 1 | 2 | 3;
  rule?: string;
}

const PROTECTED_PATTERNS: RegExp[] = [
  // Fenced code blocks (``` or ~~~), up to the matching fence or end of text.
  /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\n|$)|$(?![\s\S]))/my,
  // Inline code, any number of backticks.
  /(`+)[^`\n][\s\S]*?\1/y,
  // Markdown link or image target: "](...)".
  /\]\([^)\s]*(?:\s+"[^"]*")?\)/y,
  // Autolinks and HTML tags / comments.
  /<!--[\s\S]*?-->/y,
  /<\/?[A-Za-z][^<>\n]*>/y,
  /<[a-z][a-z0-9+.-]*:[^<>\s]+>/iy,
  // Bare URLs and email addresses. Trailing sentence punctuation is not part of the URL.
  /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>()[\]`]*[^\s<>()[\]`.,;:!?'"]/iy,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/y,
];

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*(?:[-–][\p{L}\p{N}]+(?:['’][\p{L}]+)*)*/uy;
const WS = /\s+/y;

function matchAt(re: RegExp, text: string, i: number): string | null {
  re.lastIndex = i;
  const m = re.exec(text);
  return m && m.index === i && m[0].length > 0 ? m[0] : null;
}

export function segment(text: string): Token[] {
  const tokens: Token[] = [];
  const push = (kind: TokenKind, start: number, s: string) =>
    tokens.push({ kind, start, end: start + s.length, orig: s, text: s });

  let i = 0;
  while (i < text.length) {
    let m: string | null = null;
    // Fenced code only at line starts.
    const atLineStart = i === 0 || text[i - 1] === "\n";
    for (let p = 0; p < PROTECTED_PATTERNS.length; p++) {
      if (p === 0 && !atLineStart) continue;
      // Emails must start at a word boundary.
      if (p === PROTECTED_PATTERNS.length - 1 && i > 0 && /[\p{L}\p{N}._%+-]/u.test(text[i - 1]!)) continue;
      m = matchAt(PROTECTED_PATTERNS[p]!, text, i);
      if (m) break;
    }
    if (m) {
      push("protected", i, m);
    } else if ((m = matchAt(WS, text, i))) {
      push("ws", i, m);
    } else if ((m = matchAt(WORD, text, i))) {
      push("word", i, m);
    } else {
      const ch = String.fromCodePoint(text.codePointAt(i)!);
      push("punct", i, ch);
      m = ch;
    }
    i += m.length;
  }
  return tokens;
}

export const isDeleted = (t: Token) => t.text === "" && t.orig !== "";
export const alive = (t: Token) => t.text !== "";

/** Current text of the document. */
export function render(tokens: Token[]): string {
  let s = "";
  for (const t of tokens) s += t.text;
  return s;
}

/** Normalised form used for matching: lower case, straight apostrophes. */
export function norm(s: string): string {
  return s.toLowerCase().replace(/’/g, "'");
}

/** Count words: whitespace-separated chunks that contain a letter or digit. */
export function countWords(text: string): number {
  let n = 0;
  for (const chunk of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(chunk)) n++;
  return n;
}
