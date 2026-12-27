/**
 * A deliberately small Markdown subset for tutor answers (no library): paragraphs, headings,
 * "- "/"1. " lists, fenced code blocks, inline `code`, **bold** and citation markers like [S1]
 * or [L2] (also "[S1, S2]"). Anything else stays literal text. Works on partial text while an
 * answer streams: an unclosed fence runs to the end, an unclosed `**` or backtick stays literal.
 */

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'cite'; id: string };

export type Block =
  | { kind: 'paragraph'; inline: Inline[] }
  | { kind: 'heading'; inline: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; lang: string; code: string };

const INLINE = /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\[((?:[SL]\d+)(?:\s*,\s*[SL]\d+)*)\]/g;

export function parseInlineMarkdown(text: string): Inline[] {
  const out: Inline[] = [];
  const pushText = (t: string) => {
    const prev = out.at(-1);
    if (prev?.kind === 'text') prev.text += t;
    else if (t) out.push({ kind: 'text', text: t });
  };
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    pushText(text.slice(last, m.index));
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'bold', text: m[2] });
    else for (const id of m[3]!.split(',')) out.push({ kind: 'cite', id: id.trim() });
    last = m.index + m[0].length;
  }
  pushText(text.slice(last));
  return out;
}

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*)$/;
const FENCE = /^\s*```\s*([\w+-]*)\s*$/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flush = () => {
    if (paragraph.length)
      blocks.push({ kind: 'paragraph', inline: parseInlineMarkdown(paragraph.join('\n')) });
    if (list)
      blocks.push({
        kind: 'list',
        ordered: list.ordered,
        items: list.items.map(parseInlineMarkdown),
      });
    paragraph = [];
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]!); i++) code.push(lines[i]!);
      blocks.push({ kind: 'code', lang: fence[1] ?? '', code: code.join('\n') });
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', inline: parseInlineMarkdown(heading[1]!) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      const ordered = numbered !== null;
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push(item[1]!);
      continue;
    }
    if (list) {
      // An indented line continues the previous item; anything else ends the list.
      if (/^\s/.test(line)) {
        list.items[list.items.length - 1] += ` ${line.trim()}`;
        continue;
      }
      flush();
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}
