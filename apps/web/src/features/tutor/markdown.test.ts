import { describe, expect, it } from 'vitest';
import { parseInlineMarkdown, parseMarkdown } from './markdown';

describe('parseInlineMarkdown', () => {
  it('finds code, bold and citation markers', () => {
    expect(parseInlineMarkdown('Use `zod` **here** [S1] and [L2, S3].')).toEqual([
      { kind: 'text', text: 'Use ' },
      { kind: 'code', text: 'zod' },
      { kind: 'text', text: ' ' },
      { kind: 'bold', text: 'here' },
      { kind: 'text', text: ' ' },
      { kind: 'cite', id: 'S1' },
      { kind: 'text', text: ' and ' },
      { kind: 'cite', id: 'L2' },
      { kind: 'cite', id: 'S3' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('keeps unfinished or unknown markup as text', () => {
    expect(parseInlineMarkdown('a **b `c [S')).toEqual([{ kind: 'text', text: 'a **b `c [S' }]);
    expect(parseInlineMarkdown('[X1] [link](url)')).toEqual([
      { kind: 'text', text: '[X1] [link](url)' },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('splits paragraphs, headings, lists and code blocks', () => {
    const md = [
      '## Routing',
      'First line',
      'second line.',
      '',
      '- one [S1]',
      '  continued',
      '- two',
      '1. first',
      '2. second',
      '```ts',
      'const a = 1;',
      '',
      'b();',
      '```',
      'After.',
    ].join('\r\n');
    expect(parseMarkdown(md)).toEqual([
      { kind: 'heading', inline: [{ kind: 'text', text: 'Routing' }] },
      { kind: 'paragraph', inline: [{ kind: 'text', text: 'First line\nsecond line.' }] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [
            { kind: 'text', text: 'one ' },
            { kind: 'cite', id: 'S1' },
            { kind: 'text', text: ' continued' },
          ],
          [{ kind: 'text', text: 'two' }],
        ],
      },
      {
        kind: 'list',
        ordered: true,
        items: [[{ kind: 'text', text: 'first' }], [{ kind: 'text', text: 'second' }]],
      },
      { kind: 'code', lang: 'ts', code: 'const a = 1;\n\nb();' },
      { kind: 'paragraph', inline: [{ kind: 'text', text: 'After.' }] },
    ]);
  });

  it('runs an unclosed fence to the end (while streaming)', () => {
    expect(parseMarkdown('Look:\n```\nfoo()\nbar(')).toEqual([
      { kind: 'paragraph', inline: [{ kind: 'text', text: 'Look:' }] },
      { kind: 'code', lang: '', code: 'foo()\nbar(' },
    ]);
  });

  it('returns nothing for blank input', () => {
    expect(parseMarkdown('  \n\n')).toEqual([]);
  });
});
