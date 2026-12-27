import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chunkFile, embeddingText } from './chunk';
import { reciprocalRankFusion, retrievalMetrics } from './fuse';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures');

describe('chunkFile', () => {
  it('splits a script along declarations and leaves imports out', async () => {
    const content = await readFile(join(fixtures, 'node-api/src/auth.ts'), 'utf8');
    const chunks = chunkFile('src/auth.ts', content);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      startLine: 3,
      symbol: 'UnauthorizedError, requireUser',
      language: 'TypeScript',
    });
    expect(chunks[0]!.content).not.toContain('import jwt');
    expect(chunks[0]!.content).toContain('jwt.verify');
  });

  it('keeps chunks within size limits and lines exact', () => {
    const body = Array.from({ length: 200 }, (_, i) => `  const v${i} = ${i};`).join('\n');
    const content = `// helper\nexport function big() {\n${body}\n}\n\nexport const small = 1;\n`;
    const chunks = chunkFile('src/big.ts', content);
    const lines = content.split('\n');
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks[0]!.startLine).toBe(1); // leading comment kept with its declaration
    for (const c of chunks) {
      expect(c.endLine - c.startLine + 1).toBeLessThanOrEqual(80);
      expect(c.content).toBe(lines.slice(c.startLine - 1, c.endLine).join('\n'));
    }
    expect(chunks.at(-1)!.symbol).toBe('small');
  });

  it('follows headings in Markdown and windows other files', () => {
    const filler = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const md = chunkFile('README.md', `# App\n${filler}\n## Setup\nRun it\n## Test\nRun tests\n`);
    // Short neighbouring sections are merged, like small declarations.
    expect(md.map((c) => [c.startLine, c.endLine, c.symbol])).toEqual([
      [1, 41, 'App'],
      [42, 45, 'Setup, Test'],
    ]);
    const py = chunkFile(
      'app.py',
      Array.from({ length: 130 }, (_, i) => `x${i} = ${i}`).join('\n'),
    );
    expect(py.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 60],
      [51, 110],
      [101, 130],
    ]);
  });

  it('hashes the embedded text so unchanged chunks keep their hash', () => {
    const a = chunkFile('a.ts', 'export const x = 1;\n')[0]!;
    expect(a.contentHash).toBe(chunkFile('a.ts', 'export const x = 1;\n')[0]!.contentHash);
    expect(a.contentHash).not.toBe(chunkFile('b.ts', 'export const x = 1;\n')[0]!.contentHash);
    expect(embeddingText(a)).toBe('File: a.ts\nSymbol: x\n\nexport const x = 1;');
  });
});

describe('fusion and metrics', () => {
  it('rewards ids ranked well in several lists', () => {
    expect(
      reciprocalRankFusion([['a', 'b', 'c'], ['b', 'c', 'a'], ['b']]).map((r) => r.id),
    ).toEqual(['b', 'a', 'c']);
  });

  it('computes recall@k and MRR', () => {
    expect(
      retrievalMetrics(
        [
          { results: ['x', 'a'], relevant: ['a'] },
          { results: ['b', 'c'], relevant: ['c', 'z'] },
        ],
        2,
      ),
    ).toEqual({ recallAtK: 0.75, mrr: 0.5, queries: 2, k: 2 });
  });
});
