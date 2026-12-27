import { createHash } from 'node:crypto';
import ts from 'typescript';
import { languageOf } from '../intelligence/inventory';
import { isScriptPath, scriptKind } from '../intelligence/signals/typescript';

/** Bump when chunk boundaries or text change; stored per index so results stay reproducible. */
export const CHUNKER_VERSION = 1;

export interface Chunk {
  path: string;
  startLine: number;
  endLine: number;
  language: string | null;
  /** Declared name(s) the chunk covers, for display and lexical matching. */
  symbol: string | null;
  content: string;
  /** sha256 of the embedded text; equal hashes reuse embeddings across snapshots. */
  contentHash: string;
}

const MAX_LINES = 80;
const MAX_CHARS = 4000;
const WINDOW = 60;
const OVERLAP = 10;
/** Tiny adjacent declarations are merged up to this many lines. */
const MERGE_LINES = 30;

interface Span {
  start: number;
  end: number;
  symbol: string | null;
}

/** Text that is embedded and indexed: a path header gives the model file context. */
export function embeddingText(chunk: Pick<Chunk, 'path' | 'symbol' | 'content'>): string {
  return `File: ${chunk.path}${chunk.symbol ? `\nSymbol: ${chunk.symbol}` : ''}\n\n${chunk.content}`;
}

function declarationName(node: ts.Node, source: ts.SourceFile): string | null {
  if (ts.isVariableStatement(node))
    return node.declarationList.declarations.map((d) => d.name.getText(source)).join(', ');
  if (ts.isExportAssignment(node)) return 'default export';
  const named = node as ts.Node & { name?: ts.Node };
  if (named.name) return named.name.getText(source);
  if (ts.isExpressionStatement(node)) {
    const text = node.expression.getText(source);
    return text.length <= 60 ? text.split('\n')[0]! : `${text.slice(0, 57).split('\n')[0]}…`;
  }
  return null;
}

/** Top-level statements as line spans (1-based, inclusive), leading comments included. */
function scriptSpans(path: string, content: string): Span[] {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true, scriptKind(path));
  const line = (pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;
  return source.statements
    .filter((s) => !ts.isImportDeclaration(s))
    .map((s) => ({
      start: line(
        s.getFullStart() + (s.getLeadingTriviaWidth(source) - leadingCommentWidth(s, source)),
      ),
      end: line(s.getEnd()),
      symbol: declarationName(s, source),
    }));
}

function leadingCommentWidth(node: ts.Node, source: ts.SourceFile): number {
  const ranges = ts.getLeadingCommentRanges(source.text, node.getFullStart()) ?? [];
  const first = ranges[0];
  return first ? node.getStart(source) - first.pos : 0;
}

function windows(from: number, to: number, symbol: string | null): Span[] {
  const out: Span[] = [];
  for (let start = from; start <= to; start += WINDOW - OVERLAP) {
    out.push({ start, end: Math.min(to, start + WINDOW - 1), symbol });
    if (start + WINDOW - 1 >= to) break;
  }
  return out;
}

/** Markdown: one span per heading section. */
function markdownSpans(lines: string[]): Span[] {
  const heads = lines.flatMap((l, i) => (/^#{1,4}\s/.test(l) ? [i + 1] : []));
  if (!heads.length || heads[0] !== 1) heads.unshift(1);
  return heads.map((start, i) => ({
    start,
    end: (heads[i + 1] ?? lines.length + 1) - 1,
    symbol: lines[start - 1]!.replace(/^#+\s*/, '').slice(0, 80) || null,
  }));
}

/**
 * Splits a file into retrieval chunks. Scripts follow top-level declarations (small ones are
 * merged, long ones windowed); Markdown follows headings; everything else uses overlapping
 * line windows. Import blocks are left out: they are noise for retrieval.
 */
export function chunkFile(path: string, content: string): Chunk[] {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (!lines.length) return [];
  let spans: Span[];
  try {
    spans = isScriptPath(path)
      ? scriptSpans(path, content)
      : /\.mdx?$/i.test(path)
        ? markdownSpans(lines)
        : windows(1, lines.length, null);
  } catch {
    spans = windows(1, lines.length, null);
  }

  // Merge small neighbours, then window anything too long.
  const merged: Span[] = [];
  for (const span of spans) {
    const prev = merged.at(-1);
    if (prev && span.end - prev.start < MERGE_LINES && span.start - prev.end <= 2) {
      prev.end = span.end;
      prev.symbol = [prev.symbol, span.symbol].filter(Boolean).join(', ') || null;
    } else merged.push({ ...span });
  }
  const sized = merged.flatMap((s) =>
    s.end - s.start + 1 > MAX_LINES ? windows(s.start, s.end, s.symbol) : [s],
  );

  const language = languageOf(path);
  return sized.flatMap((s) => {
    const text = lines.slice(s.start - 1, s.end).join('\n');
    if (!text.trim()) return [];
    const content = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
    const symbol = s.symbol && s.symbol.length > 120 ? `${s.symbol.slice(0, 117)}…` : s.symbol;
    const chunk = { path, startLine: s.start, endLine: s.end, language, symbol, content };
    return [
      { ...chunk, contentHash: createHash('sha256').update(embeddingText(chunk)).digest('hex') },
    ];
  });
}
