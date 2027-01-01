import type { LessonSummary } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { lectureBadge, nextLesson, progressBadge } from './lesson-status';

const lesson = (
  id: string,
  progress: 'in_progress' | 'completed' | null,
  status: 'active' | 'retired' = 'active',
) =>
  ({
    id,
    status,
    progress: progress && {
      status: progress,
      quizCorrect: null,
      quizTotal: null,
      completedAt: null,
    },
  }) as LessonSummary;

describe('nextLesson', () => {
  it('prefers the first lesson in progress', () => {
    expect(nextLesson([lesson('a', null), lesson('b', 'in_progress')])?.id).toBe('b');
  });
  it('else picks the first active lesson not completed', () => {
    expect(
      nextLesson([lesson('a', 'completed'), lesson('r', null, 'retired'), lesson('c', null)])?.id,
    ).toBe('c');
  });
  it('is null when everything is done', () => {
    expect(nextLesson([lesson('a', 'completed')])).toBeNull();
  });
});

describe('badges', () => {
  it('maps progress and lecture states', () => {
    expect(progressBadge(null)).toBeNull();
    expect(progressBadge(lesson('a', 'in_progress').progress)).toEqual({
      label: 'In progress',
      variant: 'primary',
    });
    expect(lectureBadge({ status: 'running', version: 1 })).toEqual({
      label: 'Generating',
      variant: 'info',
    });
  });
});
