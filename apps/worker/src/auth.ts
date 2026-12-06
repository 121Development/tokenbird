import { ApiError } from "./errors.js";

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Optional API key. No Authorization header: anonymous. A Bearer key listed in
 * API_KEYS: returns a stable id for it (a hash prefix, never the key).
 * Anything else: unauthorized.
 */
export async function authenticate(header: string | null | undefined, apiKeys: string | undefined): Promise<string | undefined> {
  if (!header) return undefined;
  const m = header.match(/^Bearer\s+(\S+)\s*$/i);
  if (!m) throw new ApiError("unauthorized");
  const sent = await sha256(m[1]!);
  const keys = (apiKeys ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  for (const k of keys) if ((await sha256(k)) === sent) return sent.slice(0, 16);
  throw new ApiError("unauthorized");
}
