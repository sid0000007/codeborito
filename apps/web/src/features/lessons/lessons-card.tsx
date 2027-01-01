'use client';

import type { LessonList, LessonSummary } from '@app/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect } from 'react';
import { ChevronRight, Circle, CircleCheck, CircleDot, Play } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { type Badged, lectureBadge, nextLesson, progressBadge } from './lesson-status';

export { lectureBadge, nextLesson, progressBadge };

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

function StatusIcon({ progress }: { progress: LessonSummary['progress'] }) {
  if (progress?.status === 'completed')
    return (
      <CircleCheck className="size-5 shrink-0 text-brand-500" role="img" aria-label="Completed" />
    );
  if (progress?.status === 'in_progress')
    return (
      <CircleDot className="size-5 shrink-0 text-brand-500" role="img" aria-label="In progress" />
    );
  return <Circle className="size-5 shrink-0 text-zinc-400" role="img" aria-label="Not started" />;
}

/** The progress badge, plus the lecture's state unless it is simply ready to read. */
function lessonBadges(lesson: LessonSummary): NonNullable<Badged>[] {
  const progress = progressBadge(lesson.progress);
  const lecture = lectureBadge(lesson.lecture);
  return [progress, lecture && (!progress || lecture.label !== 'Ready') ? lecture : null].filter(
    (b): b is NonNullable<Badged> => b !== null,
  );
}

function LessonItem({ lesson }: { lesson: LessonSummary }) {
  return (
    <li>
      <Link
        href={`/lessons/${lesson.id}`}
        className="group -mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
      >
        <StatusIcon progress={lesson.progress} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-zinc-900 group-hover:text-brand-700">
            {lesson.title}
          </span>
          <span className="line-clamp-2 block text-xs text-zinc-500">{lesson.reason}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">
          {lessonBadges(lesson).map((b) => (
            <Badge key={b.label} variant={b.variant}>
              {b.label}
            </Badge>
          ))}
        </span>
        <ChevronRight className="size-4 shrink-0 text-zinc-400" aria-hidden />
      </Link>
    </li>
  );
}

/** "Up next": a soft teal card that resumes the next lesson. Hidden when there is none. */
export function ContinueLearningCard({ repositoryId }: { repositoryId: string }) {
  const lessons = useQuery({
    queryKey: learningKeys.lessons(repositoryId),
    queryFn: ({ signal }) => learningApi.lessons(repositoryId, signal),
  });
  const next = lessons.data ? nextLesson(lessons.data.lessons) : null;
  if (!next) return null;
  const started = next.progress?.status === 'in_progress';
  return (
    <section
      aria-labelledby="up-next"
      className="rounded-xl border border-brand-200 bg-brand-50 p-5 shadow-card sm:p-6"
    >
      <p className="text-xs font-bold tracking-wide text-brand-700 uppercase">Up next</p>
      <h2 id="up-next" className="mt-1.5 text-xl leading-7 font-semibold text-zinc-900">
        {next.title}
      </h2>
      <p className="mt-1 text-sm text-zinc-600">
        {next.phase.name} · {started ? 'In progress' : 'Not started'}
        {next.lecture?.status === 'running' ? ' · lecture generating' : ''}
      </p>
      <Link
        href={`/lessons/${next.id}`}
        className={buttonClasses({ className: 'mt-4 w-full sm:w-auto' })}
      >
        <Play aria-hidden />
        {started ? 'Continue lesson' : 'Start lesson'}
      </Link>
    </section>
  );
}

export function LessonsCard({ repositoryId }: { repositoryId: string }) {
  const lessons = useQuery({
    queryKey: learningKeys.lessons(repositoryId),
    queryFn: ({ signal }) => learningApi.lessons(repositoryId, signal),
  });
  // The sidebar's "Learning" link ends in #lessons; the card appears only after the page loads.
  const loaded = Boolean(lessons.data);
  useEffect(() => {
    if (loaded && window.location.hash === '#lessons') {
      document.getElementById('lessons')?.scrollIntoView({ block: 'start' });
    }
  }, [loaded]);
  const active = lessons.data?.lessons.filter((l) => l.status === 'active') ?? [];
  const retired = lessons.data?.lessons.filter((l) => l.status === 'retired') ?? [];

  return (
    <Card id="lessons" className="scroll-mt-24">
      <CardHeader>
        <CardTitle>Lessons</CardTitle>
        <CardDescription>
          {lessons.data
            ? indexNote(lessons.data.index)
            : 'Concepts to learn, taught with this repository’s code.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {lessons.isPending ? (
          <LoadingState label="Loading lessons" />
        ) : lessons.error ? (
          <ErrorState message={lessons.error.message} onRetry={() => void lessons.refetch()} />
        ) : (
          <>
            {active.length === 0 && (
              <EmptyState
                title="No lessons for this commit yet"
                description="Lessons appear once the phase and concepts of this commit are detected."
              />
            )}
            {groupByPhase(active).map(([phase, items], i) => (
              <div key={`${phase}:${i}`}>
                <p className="mb-1 text-xs font-bold tracking-wide text-zinc-500 uppercase">
                  {phase}
                </p>
                <ol>
                  {items.map((lesson) => (
                    <LessonItem key={lesson.id} lesson={lesson} />
                  ))}
                </ol>
              </div>
            ))}
            {retired.length > 0 && (
              <details className="group border-t border-zinc-100 pt-3 text-sm">
                <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-zinc-500 hover:text-zinc-700 [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    className="size-4 transition-transform group-open:rotate-90"
                    aria-hidden
                  />
                  No longer used in the code ({retired.length})
                </summary>
                <ol className="mt-1">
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
