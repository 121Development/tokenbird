/**
 * Finds reference-list sections ("References", "Bibliography", "Works cited",
 * ...) so they can be dropped whole. Deleting a section is a deletion, not a
 * rewrite, but it removes attribution, so it runs only when asked for.
 */

const TITLES = String.raw`references|bibliography|works\s+cited|literature\s+cited|references\s+and\s+notes|reference\s+list`;

/** A Markdown heading: "## References", "## 8. References", "# VII Bibliography". */
const HEADING = new RegExp(String.raw`^(#{1,6})[ \t]+(?:(?:\d+|[IVXLC]+)\\?[.)]?[ \t]+)?(?:${TITLES})[ \t]*:?[ \t#]*$`, "gim");

/** A title alone on its own line, plain or bold, as PDF conversion often gives it. */
const PLAIN = new RegExp(String.raw`^(?:\*\*|__)?(?:${TITLES})(?:\*\*|__)?[ \t]*:?[ \t]*$`, "gim");

const ANY_HEADING = /^(#{1,6})[ \t]+\S/gm;

export interface Span {
  start: number;
  end: number;
}

/** Offsets of each reference section, from its title to the next heading at the same level or higher. */
export function findReferenceSections(text: string): Span[] {
  const spans: Span[] = [];
  const headings: Array<{ at: number; level: number }> = [];
  for (const m of text.matchAll(ANY_HEADING)) headings.push({ at: m.index!, level: m[1]!.length });

  const endAfter = (from: number, level: number) => {
    const next = headings.find((h) => h.at > from && h.level <= level);
    return next ? next.at : text.length;
  };
  const precededByBlank = (at: number) => at === 0 || /\n[ \t]*\n$/.test(text.slice(0, at));

  for (const m of text.matchAll(HEADING)) spans.push({ start: m.index!, end: endAfter(m.index!, m[1]!.length) });
  for (const m of text.matchAll(PLAIN)) {
    // A bare title counts only as its own paragraph, so "References" mid-text is left alone.
    if (!precededByBlank(m.index!)) continue;
    spans.push({ start: m.index!, end: endAfter(m.index!, 6) });
  }

  // Merge overlaps, keep order.
  spans.sort((a, b) => a.start - b.start);
  const merged: Span[] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}
