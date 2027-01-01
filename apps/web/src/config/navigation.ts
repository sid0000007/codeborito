import {
  Activity,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  type LucideIcon,
  MessageSquare,
} from 'lucide-react';

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Opens this page of a repository when the panel knows which one (the local CLI). */
  repositoryPage?: 'lessons' | 'tutor';
} & ({ status: 'available' } | { status: 'planned'; phase: number });

/** Single source for navigation. Planned items render disabled until their phase ships. */
export const navigation: readonly NavItem[] = [
  { label: 'Dashboard', href: '/', icon: LayoutDashboard, status: 'available' },
  { label: 'Repositories', href: '/repositories', icon: GitBranch, status: 'available' },
  // Lessons and the tutor belong to a repository: the sidebar links them to the local CLI's
  // repository, or to the repository list when hosted (see `repositoryLinks`).
  {
    label: 'Learning',
    href: '/repositories',
    icon: GraduationCap,
    status: 'available',
    repositoryPage: 'lessons',
  },
  {
    label: 'Tutor',
    href: '/repositories',
    icon: MessageSquare,
    status: 'available',
    repositoryPage: 'tutor',
  },
  { label: 'System status', href: '/system', icon: Activity, status: 'available' },
];

/** Where a repository page lives: lessons are a card on the repository page. */
export function repositoryHref(repositoryId: string, page: 'lessons' | 'tutor'): string {
  return page === 'lessons'
    ? `/repositories/${repositoryId}#lessons`
    : `/repositories/${repositoryId}/tutor`;
}
