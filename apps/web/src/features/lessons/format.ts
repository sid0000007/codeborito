export type InlineSegment = { kind: 'text' | 'code'; text: string };

/**
 * Splits lecture body text into paragraphs (separated by blank lines) and each paragraph into
 * plain text and `backtick` code spans. An unmatched backtick is kept as literal text.
 */
export function parseBody(body: string): InlineSegment[][] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(parseInline);
}

export function parseInline(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const pattern = /`([^`\n]+)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) segments.push({ kind: 'text', text: text.slice(last, match.index) });
    segments.push({ kind: 'code', text: match[1]! });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

export const lineRange = (start: number, end: number) =>
  end !== start ? `${start}–${end}` : `${start}`;
