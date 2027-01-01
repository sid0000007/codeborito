import { ListChecks, type LucideIcon, MessageSquare, Workflow, Zap } from 'lucide-react';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

type ToolbarItem = { label: string; icon: LucideIcon; href: string; route?: boolean };

/**
 * Quick jumps for the lesson: a floating pill at the bottom of the reading column on md+, a
 * full-width bottom bar below md. Only targets present on the page are shown.
 */
export function LessonToolbar({
  tutorHref,
  hasDiagrams,
  hasSimulation,
  hasQuiz,
}: {
  tutorHref: string;
  hasDiagrams: boolean;
  hasSimulation: boolean;
  hasQuiz: boolean;
}) {
  const items: ToolbarItem[] = [
    { label: 'Tutor', icon: MessageSquare, href: tutorHref, route: true },
    ...(hasDiagrams ? [{ label: 'Diagram', icon: Workflow, href: '#diagrams' }] : []),
    ...(hasSimulation ? [{ label: 'Simulate', icon: Zap, href: '#simulation' }] : []),
    ...(hasQuiz ? [{ label: 'Quiz', icon: ListChecks, href: '#quiz' }] : []),
  ];
  const focus = 'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none';

  const link = (item: ToolbarItem, className: string, children: ReactNode) =>
    item.route ? (
      <Link href={item.href} className={className}>
        {children}
      </Link>
    ) : (
      <a href={item.href} className={className}>
        {children}
      </a>
    );

  return (
    <>
      <div className="pointer-events-none sticky bottom-6 z-10 mt-12 hidden justify-center md:flex">
        <nav
          aria-label="Lesson tools"
          className="pointer-events-auto flex items-center rounded-full border border-zinc-200 bg-white px-2 py-1.5 shadow-float"
        >
          {items.map((item, i) => (
            <Fragment key={item.label}>
              {i > 0 && <span aria-hidden className="mx-1 h-5 w-px bg-zinc-200" />}
              {link(
                item,
                cn(
                  'inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-semibold text-zinc-700 transition-colors hover:bg-brand-50 hover:text-brand-700',
                  focus,
                ),
                <>
                  <item.icon className="size-4 text-brand-500" aria-hidden />
                  {item.label}
                </>,
              )}
            </Fragment>
          ))}
        </nav>
      </div>

      <nav
        aria-label="Lesson tools"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-zinc-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {items.map((item) => (
          <Fragment key={item.label}>
            {link(
              item,
              cn(
                'flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-zinc-600 active:bg-zinc-50',
                focus,
                'focus-visible:ring-inset',
              ),
              <>
                <item.icon className="size-5 text-brand-500" aria-hidden />
                {item.label}
              </>,
            )}
          </Fragment>
        ))}
      </nav>
    </>
  );
}
