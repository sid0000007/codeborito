import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const tones = {
  brand: { box: 'bg-brand-50', icon: 'text-brand-500', title: 'text-brand-700' },
  amber: {
    box: 'border border-amber-200 bg-amber-50',
    icon: 'text-amber-600',
    title: 'text-amber-900',
  },
} as const;

/** A soft, rounded notice in the reading column: icon, title, text and an optional action. */
export function Callout({
  tone = 'brand',
  icon: Icon,
  title,
  children,
  action,
  className,
  titleAs: Title = 'p',
  ...rest
}: {
  tone?: keyof typeof tones;
  icon: LucideIcon;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  titleAs?: 'p' | 'h2';
  role?: string;
  id?: string;
  'aria-live'?: 'polite';
}) {
  const t = tones[tone];
  return (
    <div className={cn('flex gap-3 rounded-xl p-4 sm:p-5', t.box, className)} {...rest}>
      <Icon className={cn('mt-0.5 size-5 shrink-0', t.icon)} aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        <Title className={cn('text-[15px] leading-6 font-semibold', t.title)}>{title}</Title>
        {children && <div className="text-[15px] leading-6 text-zinc-700">{children}</div>}
        {action && <div className="pt-1">{action}</div>}
      </div>
    </div>
  );
}
