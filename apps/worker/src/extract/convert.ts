import { ApiError } from "../errors.js";

/** Converts a document (PDF, DOCX, HTML) to Markdown. */
export type Converter = (name: string, blob: Blob) => Promise<string>;

/** Converter backed by Workers AI Markdown Conversion. */
export function aiConverter(ai: Ai | undefined): Converter {
  return async (name, blob) => {
    if (!ai) throw new ApiError("disabled", "Document conversion isn't configured on this service.");
    let res: ConversionResponse | ConversionResponse[];
    try {
      res = await ai.toMarkdown({ name, blob });
    } catch {
      throw new ApiError("internal", "Document conversion failed. Try again.");
    }
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || r.format === "error") throw new ApiError("no_text");
    return r.data;
  };
}
