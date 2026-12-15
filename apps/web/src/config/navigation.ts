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
} & ({ status: 'available' } | { status: 'planned'; phase: number });

/** Single source for navigation. Planned items render disabled until their phase ships. */
export const navigation: readonly NavItem[] = [
  { label: 'Dashboard', href: '/', icon: LayoutDashboard, status: 'available' },
  { label: 'Repositories', href: '/repositories', icon: GitBranch, status: 'available' },
  { label: 'Learning', href: '/lessons', icon: GraduationCap, status: 'planned', phase: 5 },
  { label: 'Tutor', href: '/tutor', icon: MessageSquare, status: 'planned', phase: 8 },
  { label: 'System status', href: '/system', icon: Activity, status: 'available' },
];
