import { AlertTriangle, Inbox, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';
import { Spinner } from './spinner';

/** Shared loading / error / empty states so every feature reports status the same way. */

export function LoadingState({
  label = 'Loading…',
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-center gap-3 py-10 text-sm text-zinc-500',
        className,
      )}
    >
      <Spinner label={label} />
      <span>{label}</span>
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  /** Shown small, to help correlate with API logs. */
  reference?: string | undefined;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  reference,
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-6 py-8 text-center',
        className,
      )}
    >
      <AlertTriangle className="size-6 text-red-600" aria-hidden />
      <div className="space-y-1">
        <p className="font-medium text-red-900">{title}</p>
        <p className="text-sm text-red-700">{message}</p>
        {reference ? <p className="font-mono text-xs text-red-500">Ref: {reference}</p> : null}
      </div>
      {onRetry ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-6 py-10 text-center',
        className,
      )}
    >
      <Icon className="size-6 text-brand-500" aria-hidden />
      <div className="space-y-1">
        <p className="font-medium text-zinc-900">{title}</p>
        {description ? <p className="text-sm text-zinc-500">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
