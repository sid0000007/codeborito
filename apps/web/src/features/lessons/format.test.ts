import { describe, expect, it } from 'vitest';
import { lineRange, parseBody, parseInline } from './format';

describe('parseBody', () => {
  it('splits paragraphs on blank lines and drops empty ones', () => {
    expect(parseBody('First line\nstill first.\n\n  \n\nSecond.\r\n\r\nThird.')).toEqual([
      [{ kind: 'text', text: 'First line\nstill first.' }],
      [{ kind: 'text', text: 'Second.' }],
      [{ kind: 'text', text: 'Third.' }],
    ]);
    expect(parseBody('   ')).toEqual([]);
  });

  it('extracts backtick code spans', () => {
    expect(parseInline('Call `fetch()` then `json()`.')).toEqual([
      { kind: 'text', text: 'Call ' },
      { kind: 'code', text: 'fetch()' },
      { kind: 'text', text: ' then ' },
      { kind: 'code', text: 'json()' },
      { kind: 'text', text: '.' },
    ]);
    expect(parseInline('`only`')).toEqual([{ kind: 'code', text: 'only' }]);
  });

  it('keeps unmatched or empty backticks as text', () => {
    expect(parseInline('don`t panic')).toEqual([{ kind: 'text', text: 'don`t panic' }]);
    expect(parseInline('use `` here')).toEqual([{ kind: 'text', text: 'use `` here' }]);
  });
});

describe('lineRange', () => {
  it('collapses single-line ranges', () => {
    expect(lineRange(3, 3)).toBe('3');
    expect(lineRange(3, 9)).toBe('3–9');
  });
});
