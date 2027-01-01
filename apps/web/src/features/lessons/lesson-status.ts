import type { LessonSummary } from '@app/shared';
import type { BadgeVariant } from '@/components/ui/badge';

export type Badged = { label: string; variant: BadgeVariant } | null;

export function progressBadge(progress: LessonSummary['progress']): Badged {
  if (!progress) return null;
  return progress.status === 'completed'
    ? { label: 'Completed', variant: 'success' }
    : { label: 'In progress', variant: 'primary' };
}

export function lectureBadge(lecture: LessonSummary['lecture']): Badged {
  if (!lecture) return null;
  if (lecture.status === 'succeeded') return { label: 'Ready', variant: 'success' };
  if (lecture.status === 'running') return { label: 'Generating', variant: 'info' };
  return { label: 'Failed', variant: 'danger' };
}

/**
 * The lesson to pick up next: the first one in progress, else the first active lesson not yet
 * completed. Null when every lesson is done (or there are none).
 */
export function nextLesson(lessons: readonly LessonSummary[]): LessonSummary | null {
  const active = lessons.filter((l) => l.status === 'active');
  return (
    active.find((l) => l.progress?.status === 'in_progress') ??
    active.find((l) => l.progress?.status !== 'completed') ??
    null
  );
}
