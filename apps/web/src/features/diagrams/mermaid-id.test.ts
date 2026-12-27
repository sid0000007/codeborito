import { describe, expect, it } from 'vitest';
import { mermaidRenderId } from './mermaid-id';

describe('mermaidRenderId', () => {
  it('keeps only letters, digits, underscores and dashes behind a letter prefix', () => {
    expect(mermaidRenderId('«r1»')).toBe('mermaid-r1');
    expect(mermaidRenderId('_r_1a_')).toBe('mermaid-_r_1a_');
    expect(mermaidRenderId(':R2:')).toBe('mermaid-R2');
    expect(mermaidRenderId('a b.c#d')).toBe('mermaid-abcd');
  });
});
