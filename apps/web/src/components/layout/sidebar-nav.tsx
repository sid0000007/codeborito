'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { type NavItem, navigation } from '@/config/navigation';
import { cn } from '@/lib/utils';

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

const itemClass =
  'flex items-center gap-3 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors';

function NavEntry({ item, pathname }: { item: NavItem; pathname: string }) {
  const Icon = item.icon;

  if (item.status === 'planned') {
    return (
      <span
        aria-disabled="true"
        title={`Available from Phase ${item.phase}`}
        className={cn(itemClass, 'cursor-not-allowed text-zinc-400')}
      >
        <Icon className="size-4" aria-hidden />
        {item.label}
        <Badge className="ml-auto">Phase {item.phase}</Badge>
      </span>
    );
  }

  const active = isActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        itemClass,
        active ? 'bg-zinc-900 text-white' : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900',
      )}
    >
      <Icon className="size-4" aria-hidden />
      {item.label}
    </Link>
  );
}

export function SidebarNav({
  orientation = 'vertical',
}: {
  orientation?: 'vertical' | 'horizontal';
}) {
  const pathname = usePathname();

  return (
    <nav aria-label="Main">
      <ul
        className={cn(
          'flex gap-1',
          orientation === 'vertical' ? 'flex-col' : 'flex-row overflow-x-auto',
        )}
      >
        {navigation.map((item) => (
          <li key={item.href}>
            <NavEntry item={item} pathname={pathname} />
          </li>
        ))}
      </ul>
    </nav>
  );
}
