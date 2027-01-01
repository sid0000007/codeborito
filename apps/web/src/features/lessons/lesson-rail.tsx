'use client';

import { ChevronDown, MessageSquare } from 'lucide-react';
import Link from 'next/link';
import { buttonClasses } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type TocItem = { id: string; label: string };

/** "On this page": anchors to the lesson's sections, the current one in brand. */
export function TocList({ items, activeId }: { items: TocItem[]; activeId: string | null }) {
  return (
    <ol className="border-l border-zinc-200">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={active ? 'location' : undefined}
              className={cn(
                '-ml-px block border-l-2 py-1.5 pr-2 pl-4 text-sm leading-5 transition-colors',
                'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none focus-visible:ring-inset',
                active
                  ? 'border-brand-500 font-semibold text-brand-600'
                  : 'border-transparent text-zinc-600 hover:text-zinc-900',
              )}
            >
              {item.label}
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** Below xl the rail hides and "On this page" folds into a block above the lecture. */
export function MobileToc({ items, activeId }: { items: TocItem[]; activeId: string | null }) {
  return (
    <details className="group rounded-xl bg-zinc-50 xl:hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-[15px] font-semibold text-zinc-900 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        On this page
        <ChevronDown
          className="size-4 text-zinc-500 transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <nav aria-label="On this page" className="px-4 pb-4">
        <TocList items={items} activeId={activeId} />
      </nav>
    </details>
  );
}

/** Right rail (xl+): tutor card, reading progress and "On this page". */
export function LessonRail({
  tutorHref,
  progress,
  items,
  activeId,
}: {
  tutorHref: string;
  progress: number;
  items: TocItem[];
  activeId: string | null;
}) {
  const percent = Math.round(progress * 100);
  return (
    <aside
      className="sticky top-24 hidden space-y-8 self-start xl:block"
      aria-label="Lesson companion"
    >
      <div className="space-y-3 rounded-xl border-[1.5px] border-brand-500 bg-white p-4">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-zinc-900">
          <MessageSquare className="size-[18px] text-brand-500" aria-hidden />
          Ask the tutor
        </p>
        <p className="text-sm leading-5 text-zinc-600">
          Stuck on something? Ask about this lesson and get answers grounded in your code.
        </p>
        <Link href={tutorHref} className={buttonClasses({ size: 'sm', className: 'w-full' })}>
          Ask about this lesson
        </Link>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-bold tracking-wide text-zinc-500 uppercase">
          <span id="reading-progress-label">Reading progress</span>
          <span className="font-semibold tabular-nums">{percent}%</span>
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-zinc-100"
          role="progressbar"
          aria-labelledby="reading-progress-label"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${percent}%` }} />
        </div>
      </div>

      {items.length > 0 && (
        <nav aria-label="On this page" className="space-y-3">
          <p className="text-xs font-bold tracking-wide text-zinc-500 uppercase">On this page</p>
          <TocList items={items} activeId={activeId} />
        </nav>
      )}
    </aside>
  );
}
