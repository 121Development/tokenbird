import { ApiError } from "../errors.js";
import type { Converter } from "./convert.js";

export type FileKind = "pdf" | "docx" | "md" | "txt";

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/** Find an ASCII string in bytes (used to look inside a ZIP directory). */
function contains(b: Uint8Array, s: string): boolean {
  const n = s.length;
  outer: for (let i = 0; i + n <= b.length; i++) {
    for (let j = 0; j < n; j++) if (b[i + j] !== s.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}

/**
 * Decide the file type from its signature and its extension. The type the
 * client declares is ignored.
 */
export function detectType(name: string, bytes: Uint8Array): FileKind {
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
  const isPdf = startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  const isZip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  const isOle = startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // legacy .doc
  if (isPdf && ext === "pdf") return "pdf";
  if (isZip && ext === "docx" && contains(bytes, "word/document.xml")) return "docx";
  if ((ext === "md" || ext === "markdown" || ext === "txt") && !isPdf && !isZip && !isOle) {
    if (bytes.includes(0)) throw new ApiError("unsupported_type");
    return ext === "txt" ? "txt" : "md";
  }
  throw new ApiError("unsupported_type");
}

export interface FileExtraction {
  text: string;
  kind: FileKind;
  extraction: "direct" | "converted";
}

const MIME: Record<FileKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown",
  txt: "text/plain",
};

export async function extractFile(name: string, bytes: Uint8Array, maxBytes: number, convert: Converter): Promise<FileExtraction> {
  if (bytes.byteLength > maxBytes) throw new ApiError("too_large");
  if (bytes.byteLength === 0) throw new ApiError("no_text");
  const kind = detectType(name, bytes);
  if (kind === "md" || kind === "txt") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes).replace(/^﻿/, "");
    } catch {
      throw new ApiError("unsupported_type", "The file isn't valid UTF-8 text.");
    }
    if (!text.trim()) throw new ApiError("no_text");
    return { text, kind, extraction: "direct" };
  }
  const text = await convert(`document.${kind}`, new Blob([bytes], { type: MIME[kind] }));
  if (!/[\p{L}\p{N}]/u.test(text)) throw new ApiError("no_text");
  return { text: text.trim() + "\n", kind, extraction: "converted" };
}
