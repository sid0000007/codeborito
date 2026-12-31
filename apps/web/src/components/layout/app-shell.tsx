import Link from 'next/link';
import type { ReactNode } from 'react';
import { siteConfig } from '@/config/site';
import { PrivacyBadge } from '@/features/local/privacy-badge';
import { SidebarNav } from './sidebar-nav';

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold text-zinc-900">
      <span className="grid size-8 place-items-center rounded-md bg-zinc-900 text-xs text-white">
        {siteConfig.shortName}
      </span>
      <span className="text-sm">{siteConfig.name}</span>
    </Link>
  );
}

/** Global application frame: sidebar navigation on desktop, top bar on small screens. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-64 shrink-0 flex-col gap-6 border-r border-zinc-200 bg-white p-4 md:flex">
        <Brand />
        <SidebarNav />
        {/* Local CLI only: the project and where its AI runs. Renders nothing when hosted. */}
        <PrivacyBadge className="border-t border-zinc-200 pt-4" />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-col gap-3 border-b border-zinc-200 bg-white p-4 md:hidden">
          <Brand />
          <SidebarNav orientation="horizontal" />
          <PrivacyBadge />
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 p-6 md:p-10">{children}</main>
      </div>
    </div>
  );
}
