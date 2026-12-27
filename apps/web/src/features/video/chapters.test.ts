import { describe, expect, it } from 'vitest';
import { activeChapterIndex, formatClock } from './chapters';

describe('formatClock', () => {
  it('formats minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9_999)).toBe('0:09');
    expect(formatClock(75_000)).toBe('1:15');
    expect(formatClock(600_000)).toBe('10:00');
  });

  it('adds hours from one hour on and clamps negatives', () => {
    expect(formatClock(3_725_000)).toBe('1:02:05');
    expect(formatClock(-500)).toBe('0:00');
  });
});

describe('activeChapterIndex', () => {
  const chapters = [{ startMs: 0 }, { startMs: 10_000 }, { startMs: 25_000 }];

  it('returns the last chapter that has started', () => {
    expect(activeChapterIndex(chapters, 0)).toBe(0);
    expect(activeChapterIndex(chapters, 9_999)).toBe(0);
    expect(activeChapterIndex(chapters, 10_000)).toBe(1);
    expect(activeChapterIndex(chapters, 99_000)).toBe(2);
  });

  it('returns -1 before the first chapter or without chapters', () => {
    expect(activeChapterIndex([{ startMs: 2_000 }], 1_000)).toBe(-1);
    expect(activeChapterIndex([], 5_000)).toBe(-1);
  });
});
