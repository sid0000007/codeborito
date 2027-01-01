'use client';

import type { HealthCheckResult } from '@app/shared';
import { Database, Server } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { useReadiness } from './use-system-health';

const checkLabels: Record<string, string> = {
  database: 'PostgreSQL',
  redis: 'Redis',
};

function CheckRow({ name, result }: { name: string; result: HealthCheckResult }) {
  const up = result.status === 'up';
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-zinc-100">
        {name === 'database' ? (
          <Database className="size-4 text-zinc-500" aria-hidden />
        ) : (
          <Server className="size-4 text-zinc-500" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-900">{checkLabels[name] ?? name}</p>
        {result.error ? <p className="truncate text-xs text-red-600">{result.error}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="text-xs text-zinc-500 tabular-nums">{result.latencyMs} ms</span>
        <Badge variant={up ? 'success' : 'danger'}>
          <span
            aria-hidden
            className={cn('size-1.5 rounded-full', up ? 'bg-emerald-500' : 'bg-red-500')}
          />
          {up ? 'Up' : 'Down'}
        </Badge>
      </div>
    </li>
  );
}

/** Live view of GET /api/v1/health/ready (polled). */
export function SystemStatusCard() {
  const { data, error, isPending, refetch, isRefetching } = useReadiness();

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle>Platform status</CardTitle>
          <CardDescription>API dependencies, refreshed every 15 seconds.</CardDescription>
        </div>
        {data ? (
          <Badge variant={data.status === 'ok' ? 'success' : 'danger'}>
            {data.status === 'ok' ? 'Operational' : 'Degraded'}
          </Badge>
        ) : null}
      </CardHeader>
      <CardContent>
        {isPending ? (
          <LoadingState label="Checking services…" />
        ) : error ? (
          <ErrorState
            title="API unreachable"
            message={error.message}
            reference={error instanceof ApiClientError ? error.requestId : undefined}
            onRetry={() => void refetch()}
          />
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
              {Object.entries(data.checks).map(([name, result]) => (
                <CheckRow key={name} name={name} result={result} />
              ))}
            </ul>
            <p className="mt-3 text-xs text-zinc-500">
              {isRefetching
                ? 'Refreshing…'
                : `Checked at ${new Date(data.timestamp).toLocaleTimeString()}`}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
