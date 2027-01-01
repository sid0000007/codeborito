'use client';

import { GitBranch, Menu, MessageSquare, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { buttonClasses } from '@/components/ui/button';
import { repositoryHref } from '@/config/navigation';
import { siteConfig } from '@/config/site';
import { LessonPathNav } from '@/features/lessons/lesson-path-nav';
import { PrivacyBadge } from '@/features/local/privacy-badge';
import { useLocalMode } from '@/features/local/use-local-mode';
import { cn } from '@/lib/utils';
import { SidebarNav } from './sidebar-nav';

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 font-semibold text-zinc-900">
      <span className="grid size-8 place-items-center rounded-lg bg-brand-600 text-[13px] font-bold text-white">
        {siteConfig.shortName}
      </span>
      <span className="text-[17px] tracking-tight">{siteConfig.name}</span>
    </Link>
  );
}

/** Sidebar body: the learning path on lesson pages, the main navigation elsewhere. */
function SidebarContent({ onClose }: { onClose?: () => void }) {
  const pathname = usePathname();
  const onLesson = pathname.startsWith('/lessons/');
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between px-5">
        <Brand />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className={buttonClasses({ variant: 'ghost', size: 'icon' })}
          >
            <X aria-hidden />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {onLesson ? <LessonPathNav /> : <SidebarNav />}
      </div>
      {/* Local CLI only: the project and where its AI runs. Renders nothing when hosted. */}
      <PrivacyBadge className="m-3 mt-0" />
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const mode = useLocalMode();
  const pathname = usePathname();
  const local = mode.kind === 'local' ? mode.info : null;
  const onTutor = pathname.endsWith('/tutor');
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-zinc-200 bg-white/90 px-3 backdrop-blur md:h-16 md:px-8">
      <button
        type="button"
        onClick={onMenu}
        aria-label="Open menu"
        className={cn(buttonClasses({ variant: 'ghost', size: 'icon' }), 'md:hidden')}
      >
        <Menu aria-hidden />
      </button>
      <div className="md:hidden">
        <Brand />
      </div>
      {local && (
        <Link
          href={`/repositories/${local.project.repositoryId}`}
          className="hidden min-w-0 items-center gap-2 rounded-full border border-zinc-200 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-50 md:flex"
        >
          <GitBranch className="size-4 shrink-0 text-zinc-500" aria-hidden />
          <span className="truncate font-semibold">{local.project.name}</span>
          <span className="text-zinc-500">· {local.project.branch}</span>
        </Link>
      )}
      <div className="flex-1" />
      {local && !onTutor && (
        <>
          <Link
            href={repositoryHref(local.project.repositoryId, 'tutor')}
            className={buttonClasses({ variant: 'outline', className: 'hidden sm:inline-flex' })}
          >
            <MessageSquare aria-hidden />
            Ask the tutor
          </Link>
          <Link
            href={repositoryHref(local.project.repositoryId, 'tutor')}
            aria-label="Ask the tutor"
            className={buttonClasses({ variant: 'subtle', size: 'icon', className: 'sm:hidden' })}
          >
            <MessageSquare aria-hidden />
          </Link>
        </>
      )}
    </header>
  );
}

/**
 * Global application frame, in the reference's reading layout: a fixed sidebar on desktop, a
 * sticky top bar, and on small screens a drawer opened from the menu button.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The drawer is open for the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (value: boolean) => setOpenOn(value ? pathname : null);

  // Escape closes the drawer; the page behind it does not scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-dvh w-[272px] shrink-0 border-r border-zinc-200 bg-white md:block">
        <SidebarContent />
      </aside>

      {open && (
        <div
          className="fixed inset-0 z-40 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
        >
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-zinc-900/40"
            onClick={() => setOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-[300px] max-w-[85vw] bg-white shadow-float">
            <SidebarContent onClose={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setOpen(true)} />
        <main className="w-full flex-1 px-5 py-6 sm:px-8 md:px-10 md:py-10">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
