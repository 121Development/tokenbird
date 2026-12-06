/** Calls /api/v1 on the same origin. The page has no compression logic of its own. */

export interface Source {
  kind: "text" | "url" | "file";
  name?: string;
  url?: string;
  title?: string;
  extraction?: string;
}
export interface Edit {
  layer: 1 | 2 | 3;
  rule: string;
  start: number;
  end: number;
  before: string;
  after: string;
}
export interface CompressResult {
  text: string;
  source: Source;
  stats: { wordsBefore: number; wordsAfter: number; ratio: number; ms: number; referencesWords?: number };
  judgeFailures: number;
  edits?: Edit[];
}
export interface Options {
  level: "light" | "aggressive";
  bold: false | "markdown";
  judge: "none" | "jev";
  dropReferences: boolean;
}

export class ApiFailure extends Error {
  constructor(
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, init);
  } catch {
    throw new ApiFailure("network", "The service couldn't be reached. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    const ra = Number(res.headers.get("retry-after") ?? "") || undefined;
    throw new ApiFailure(e?.code ?? "internal", e?.message ?? "Something went wrong. Try again.", ra);
  }
  return body as T;
}

export type Input = { kind: "text"; text: string } | { kind: "url"; url: string } | { kind: "file"; file: File };

export function extract(input: Input): Promise<{ text: string; source: Source; words: number }> {
  if (input.kind === "file") {
    const form = new FormData();
    form.set("file", input.file);
    return call("/extract", { method: "POST", body: form });
  }
  return call("/extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input.kind === "url" ? { url: input.url } : { text: input.text }) });
}

export function compressText(text: string, options: Options): Promise<CompressResult> {
  return call("/compress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...options, includeEdits: true }),
  });
}

export function health(): Promise<{ version: string; judge: boolean }> {
  return call("/health", { method: "GET" });
}
