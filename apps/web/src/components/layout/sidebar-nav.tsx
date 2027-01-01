'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type NavItem, navigation, repositoryHref } from '@/config/navigation';
import { useLocalMode } from '@/features/local/use-local-mode';
import { cn } from '@/lib/utils';

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

const itemClass =
  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors [&_svg]:size-[18px] [&_svg]:shrink-0';

function NavEntry({
  item,
  pathname,
  repositoryId,
}: {
  item: NavItem;
  pathname: string;
  repositoryId: string | null;
}) {
  const Icon = item.icon;

  if (item.status === 'planned') {
    return (
      <span aria-disabled="true" className={cn(itemClass, 'cursor-not-allowed text-zinc-400')}>
        <Icon aria-hidden />
        {item.label}
      </span>
    );
  }

  const href =
    item.repositoryPage && repositoryId
      ? repositoryHref(repositoryId, item.repositoryPage)
      : item.href;
  // Learning and Tutor share their fallback with Repositories: only that one shows as current.
  const active =
    item.repositoryPage === 'tutor'
      ? pathname.endsWith('/tutor')
      : item.repositoryPage === 'lessons'
        ? pathname.startsWith('/lessons/')
        : !item.repositoryPage && isActive(pathname, item.href) && !pathname.endsWith('/tutor');
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        itemClass,
        active
          ? 'bg-brand-50 font-semibold text-brand-700 [&_svg]:text-brand-500'
          : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900',
      )}
    >
      <Icon aria-hidden />
      {item.label}
    </Link>
  );
}

export function SidebarNav() {
  const pathname = usePathname();
  const mode = useLocalMode();
  const repositoryId = mode.kind === 'local' ? mode.info.project.repositoryId : null;

  return (
    <nav aria-label="Main">
      <ul className="flex flex-col gap-1">
        {navigation.map((item) => (
          <li key={item.label}>
            <NavEntry item={item} pathname={pathname} repositoryId={repositoryId} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
