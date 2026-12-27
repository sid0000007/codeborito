'use client';

import type { LessonList, LessonSummary } from '@app/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';

type Badged = { label: string; variant: BadgeVariant } | null;

export function progressBadge(progress: LessonSummary['progress']): Badged {
  if (!progress) return null;
  return progress.status === 'completed'
    ? { label: 'Completed', variant: 'success' }
    : { label: 'In progress', variant: 'info' };
}

export function lectureBadge(lecture: LessonSummary['lecture']): Badged {
  if (!lecture) return null;
  if (lecture.status === 'succeeded') return { label: 'Ready', variant: 'success' };
  if (lecture.status === 'running') return { label: 'Generating', variant: 'warning' };
  return { label: 'Failed', variant: 'danger' };
}

function indexNote(index: LessonList['index']): string {
  if (!index) return 'Code index: not built yet.';
  if (index.status === 'running') return 'Code index: indexing…';
  if (index.status === 'failed') return 'Code index: failed — lectures use full-text search only.';
  return `Code index: ${index.chunks.toLocaleString()} chunks, ${
    index.embeddingModel ? `semantic search on (${index.embeddingModel})` : 'full-text search only'
  }.`;
}

/** Consecutive runs of lessons in the same phase, keeping ordinal order. */
function groupByPhase(lessons: LessonSummary[]): [string, LessonSummary[]][] {
  const groups: [string, LessonSummary[]][] = [];
  for (const lesson of lessons) {
    const last = groups.at(-1);
    if (last && last[0] === lesson.phase.name) last[1].push(lesson);
    else groups.push([lesson.phase.name, [lesson]]);
  }
  return groups;
}

function LessonItem({ lesson }: { lesson: LessonSummary }) {
  const badges = [progressBadge(lesson.progress), lectureBadge(lesson.lecture)].filter(
    (b): b is NonNullable<Badged> => b !== null,
  );
  return (
    <li className="text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/lessons/${lesson.id}`}
          className="font-medium underline-offset-2 hover:underline"
        >
          {lesson.title}
        </Link>
        {badges.map((b) => (
          <Badge key={b.label} variant={b.variant}>
            {b.label}
          </Badge>
        ))}
      </div>
      <p className="text-xs text-zinc-500">{lesson.reason}</p>
    </li>
  );
}

export function LessonsCard({ repositoryId }: { repositoryId: string }) {
  const lessons = useQuery({
    queryKey: learningKeys.lessons(repositoryId),
    queryFn: ({ signal }) => learningApi.lessons(repositoryId, signal),
  });
  const active = lessons.data?.lessons.filter((l) => l.status === 'active') ?? [];
  const retired = lessons.data?.lessons.filter((l) => l.status === 'retired') ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Lessons</CardTitle>
        <CardDescription>
          {lessons.data
            ? indexNote(lessons.data.index)
            : 'Concepts to learn, taught with this repository’s code.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {lessons.isPending ? (
          <LoadingState label="Loading lessons" />
        ) : lessons.error ? (
          <ErrorState message={lessons.error.message} onRetry={() => void lessons.refetch()} />
        ) : (
          <>
            {active.length === 0 && (
              <p className="text-sm text-zinc-500">No lessons for this commit yet.</p>
            )}
            {groupByPhase(active).map(([phase, items], i) => (
              <div key={`${phase}:${i}`}>
                <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">
                  {phase}
                </p>
                <ol className="space-y-2">
                  {items.map((lesson) => (
                    <LessonItem key={lesson.id} lesson={lesson} />
                  ))}
                </ol>
              </div>
            ))}
            {retired.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-zinc-500">
                  No longer used in the code ({retired.length})
                </summary>
                <ol className="mt-2 space-y-2">
                  {retired.map((lesson) => (
                    <LessonItem key={lesson.id} lesson={lesson} />
                  ))}
                </ol>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
