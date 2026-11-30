/** Canonical source formatting shared by ingestion and approval gates. */
export function underlineSpans(text: string): string[] {
  return [...text.matchAll(/<u>([\s\S]*?)<\/u>/g)].map(m => m[1]!).filter(s => s.trim());
}

export function missingUnderline(prompt: string, passage: string | null | undefined): boolean {
  if (!/\bunderlined\b/i.test(prompt)) return false;
  const spans = underlineSpans(passage ?? "");
  const expected = /\btwo underlined\b/i.test(prompt) ? 2 : 1;
  return spans.length < expected || /<\/?u>/.test((passage ?? "").replace(/<u>[\s\S]*?<\/u>/g, ""));
}

/** Transfer only exact, unique source quotes; preserve every existing character. */
export function restoreUnderlines(text: string, source: string): string {
  if (/<\/?u>/.test(text)) return text;
  const ranges: Array<{ start: number; end: number }> = [];
  for (const quote of underlineSpans(source)) {
    const words = quote.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const matches = [...text.matchAll(new RegExp(words.join("\\s+"), "g"))];
    if (matches.length === 1) {
      const match = matches[0]!;
      ranges.push({ start: match.index!, end: match.index! + match[0].length });
    } else if (matches.length === 0) {
      // PDF/OCR can differ in word spacing, typographic quotes, and italic
      // markdown. Match normalized characters with offsets into the ORIGINAL
      // text; no spelling or punctuation is guessed or rewritten.
      const indexed = comparable(text); const target = comparable(quote).text;
      if (target.length < 12) continue;
      const start = indexed.text.indexOf(target);
      if (start < 0 || indexed.text.indexOf(target, start + 1) >= 0) continue;
      ranges.push({ start: indexed.offsets[start]!, end: indexed.offsets[start + target.length - 1]! + 1 });
    }
  }
  const ordered = ranges.sort((a, b) => a.start - b.start);
  if (ordered.some((range, i) => i > 0 && range.start < ordered[i - 1]!.end)) return text;
  for (const range of ordered.reverse()) text = text.slice(0, range.start) + "<u>" + text.slice(range.start, range.end) + "</u>" + text.slice(range.end);
  return text;
}

function comparable(text: string): { text: string; offsets: number[] } {
  let normalized = ""; const offsets: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (/\s|\*/.test(char)) continue;
    const value = char.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
    normalized += value; offsets.push(i);
  }
  return { text: normalized, offsets };
}
