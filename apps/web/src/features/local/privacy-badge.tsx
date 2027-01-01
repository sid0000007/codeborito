'use client';

import { Cloud, GitBranch, Lock, PowerOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { privacyBadge } from './mode';
import { useLocalMode } from './use-local-mode';

const icons = { local: Lock, remote: Cloud, off: PowerOff } as const;

/** Where the AI runs, shown in the app frame when the panel is served by the local CLI. */
export function PrivacyBadge({ className }: { className?: string }) {
  const mode = useLocalMode();
  if (mode.kind !== 'local') return null;
  const badge = privacyBadge(mode.info.ai);
  const Icon = icons[badge.icon];
  return (
    <div className={cn('space-y-2 rounded-xl bg-zinc-100 p-3', className)}>
      <p
        className="flex items-center gap-1.5 truncate text-xs font-semibold text-zinc-900"
        title={mode.info.project.name}
      >
        <GitBranch className="size-3.5 shrink-0 text-zinc-500" aria-hidden />
        {mode.info.project.name}
        <span className="font-normal text-zinc-500">· {mode.info.project.branch}</span>
      </p>
      <Badge
        variant={badge.variant}
        className="items-start gap-1.5 rounded-lg py-1 leading-4 whitespace-normal"
      >
        <Icon className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>{badge.label}</span>
      </Badge>
      {badge.help && <p className="text-xs leading-4 text-zinc-500">{badge.help}</p>}
    </div>
  );
}
