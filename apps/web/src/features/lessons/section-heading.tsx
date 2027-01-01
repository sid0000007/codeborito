import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** An H2 in the lesson's reading flow. */
export function SectionHeading({ className, ...props }: ComponentProps<'h2'>) {
  return (
    <h2
      className={cn('text-2xl font-semibold tracking-tight text-zinc-900', className)}
      {...props}
    />
  );
}

/** Header row of a lesson card: a brand icon next to the card title. */
export function CardIconTitle({
  icon,
  className,
  children,
  ...props
}: ComponentProps<'h2'> & { icon: ReactNode }) {
  return (
    <h2
      className={cn(
        'flex min-w-0 items-center gap-2 text-[17px] leading-6 font-semibold text-zinc-900 [&>svg]:size-[18px] [&>svg]:shrink-0 [&>svg]:text-brand-500',
        className,
      )}
      {...props}
    >
      {icon}
      <span className="min-w-0 break-words">{children}</span>
    </h2>
  );
}
