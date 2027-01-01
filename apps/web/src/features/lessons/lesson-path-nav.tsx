'use client';

import type { LessonSummary } from '@app/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, ChevronRight, Circle, CircleCheck, CircleDot } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { cn } from '@/lib/utils';

type Group = { key: string; name: string; lessons: LessonSummary[] };

/** Lessons grouped by phase, in the order the API returns them (current phase first). */
export function groupByPhase(lessons: LessonSummary[]): Group[] {
  const groups: Group[] = [];
  for (const lesson of lessons) {
    if (lesson.status === 'retired') continue;
    let g = groups.find((x) => x.key === lesson.phase.key);
    if (!g) groups.push((g = { key: lesson.phase.key, name: lesson.phase.name, lessons: [] }));
    g.lessons.push(lesson);
  }
  return groups;
}

const done = (l: LessonSummary) => l.progress?.status === 'completed';

/**
 * The learning path: the sidebar on lesson pages, like a course outline. Shares its queries
 * with the lesson page, so it costs no extra requests.
 */
export function LessonPathNav() {
  const { id } = useParams<{ id: string }>();
  const lesson = useQuery({
    queryKey: learningKeys.lesson(id),
    queryFn: ({ signal }) => learningApi.lesson(id, signal),
  });
  const repository = lesson.data?.repository;
  const list = useQuery({
    queryKey: learningKeys.lessons(repository?.id ?? ''),
    queryFn: ({ signal }) => learningApi.lessons(repository!.id, signal),
    enabled: Boolean(repository),
  });
  const groups = groupByPhase(list.data?.lessons ?? []);
  const total = groups.reduce((n, g) => n + g.lessons.length, 0);
  const completed = groups.reduce((n, g) => n + g.lessons.filter(done).length, 0);

  return (
    <nav aria-label="Learning path" className="flex flex-col gap-1">
      {repository && (
        <Link
          href={`/repositories/${repository.id}`}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="truncate">Back to {repository.fullName}</span>
        </Link>
      )}
      <div className="mt-2 space-y-2 border-t border-zinc-200 px-3 pt-4 pb-2">
        <p className="text-xs font-bold tracking-wide text-zinc-500 uppercase">
          Your learning path
        </p>
        {total > 0 && (
          <>
            <p className="text-xs text-zinc-600">
              {completed} of {total} lessons done
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
              <div
                className="h-full rounded-full bg-brand-500"
                style={{ width: `${Math.round((completed / total) * 100)}%` }}
              />
            </div>
          </>
        )}
      </div>
      {groups.map((g) => (
        <PhaseGroup key={g.key} group={g} currentId={id} />
      ))}
    </nav>
  );
}

function PhaseGroup({ group, currentId }: { group: Group; currentId: string }) {
  const hasCurrent = group.lessons.some((l) => l.id === currentId);
  const [open, setOpen] = useState(hasCurrent);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold text-zinc-900 hover:bg-zinc-50"
      >
        <span className="min-w-0 flex-1 truncate">{group.name}</span>
        <span className="text-xs font-normal text-zinc-500">
          {group.lessons.filter(done).length}/{group.lessons.length}
        </span>
        <Chevron className="size-4 text-zinc-400" aria-hidden />
      </button>
      {open && (
        <ul className="mb-2 ml-3 space-y-0.5 border-l border-zinc-200 pl-2">
          {group.lessons.map((l) => {
            const current = l.id === currentId;
            const Icon = done(l) ? CircleCheck : current ? CircleDot : Circle;
            return (
              <li key={l.id}>
                <Link
                  href={`/lessons/${l.id}`}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                    current
                      ? 'bg-brand-50 font-semibold text-brand-700'
                      : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900',
                  )}
                >
                  <Icon
                    className={cn(
                      'size-4 shrink-0',
                      done(l) || current ? 'text-brand-500' : 'text-zinc-400',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 truncate">{l.title}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
