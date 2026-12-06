export type ErrorCode =
  | "invalid_input"
  | "blocked_url"
  | "judge_unavailable"
  | "unauthorized"
  | "too_large"
  | "unsupported_type"
  | "no_text"
  | "rate_limited"
  | "fetch_failed"
  | "disabled"
  | "internal";

export const STATUS: Record<ErrorCode, number> = {
  invalid_input: 400,
  blocked_url: 400,
  judge_unavailable: 400,
  unauthorized: 401,
  too_large: 413,
  unsupported_type: 415,
  no_text: 422,
  rate_limited: 429,
  fetch_failed: 502,
  disabled: 503,
  internal: 500,
};

/** What a reader can do next, per code. Used by the API and the web page. */
export const MESSAGES: Record<ErrorCode, string> = {
  invalid_input: "Send exactly one input (text, url or file) and valid options.",
  blocked_url: "This link can't be fetched. Use a public http or https address.",
  judge_unavailable: "Removing redundant sentences isn't available on this service.",
  unauthorized: "The API key isn't valid. Remove it to use the public limits.",
  too_large: "The input is too large. Send a smaller file or less text.",
  unsupported_type: "This file type isn't supported. Use PDF, Word (.docx), Markdown or plain text.",
  no_text: "No text could be found in this input.",
  rate_limited: "Too many requests. Wait and try again.",
  fetch_failed: "The page couldn't be fetched. Check the link or try again later.",
  disabled: "This operation is turned off right now. Pasted text still works.",
  internal: "Something went wrong. Try again.",
};

export class ApiError extends Error {
  constructor(
    public code: ErrorCode,
    message?: string,
    public retryAfter?: number,
  ) {
    super(message ?? MESSAGES[code]);
  }
  get status() {
    return STATUS[this.code];
  }
  toJSON() {
    return { error: { code: this.code, message: this.message } };
  }
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError("internal");
}
