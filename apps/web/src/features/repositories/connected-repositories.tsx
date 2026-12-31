'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, jobKindLabel } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { errorText, isLocal, localizedMessage } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';

/** Monitored repositories with their latest sync/analysis job, updated live. */
export function ConnectedRepositories() {
  useJobEvents();
  const cache = useQueryClient();
  const mode = useLocalMode();
  const list = useQuery({
    queryKey: learningKeys.repositories,
    queryFn: ({ signal }) => learningApi.repositories(signal),
  });
  const sync = useMutation({
    mutationFn: learningApi.sync,
    onSuccess: () => cache.invalidateQueries({ queryKey: learningKeys.repositories }),
  });

  if (list.isPending) return <LoadingState label="Loading repositories" />;
  if (list.error)
    return (
      <ErrorState
        title="Repositories unavailable"
        message={errorText(list.error, mode)}
        onRetry={() => void list.refetch()}
      />
    );
  const monitored = list.data.filter((r) => r.monitoringEnabled);
  if (!monitored.length)
    return (
      <EmptyState
        title="No repositories are monitored"
        description="Select a repository below. Its first sync and analysis start automatically."
      />
    );
  return (
    <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white">
      {monitored.map((repo) => (
        <li key={repo.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Link href={`/repositories/${repo.id}`} className="font-medium underline">
              {repo.fullName}
            </Link>
            {repo.latestJob && (
              <span className="flex items-center gap-2 text-sm text-zinc-500">
                {jobKindLabel(repo.latestJob.kind)} <JobStatusBadge job={repo.latestJob} />
              </span>
            )}
            <span
              className="ml-auto text-sm text-zinc-500"
              title={
                repo.lastCheckedAt
                  ? `${isLocal(mode) ? 'Checked' : 'Checked GitHub'} for new commits at ${new Date(repo.lastCheckedAt).toLocaleString()}`
                  : undefined
              }
            >
              {repo.latestSnapshot
                ? `Snapshot ${repo.latestSnapshot.commitSha.slice(0, 7)}`
                : 'Not synced yet'}
              {repo.lastCheckedAt && ` · checked ${checkedAgo(repo.lastCheckedAt)}`}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={sync.isPending}
              onClick={() => sync.mutate(repo.id)}
            >
              Sync now
            </Button>
          </div>
          {repo.latestJob && <JobProgressBar job={repo.latestJob} />}
          {repo.latestJob?.status === 'failed' && repo.latestJob.error && (
            <p className="text-sm text-red-700">{localizedMessage(repo.latestJob.error, mode)}</p>
          )}
        </li>
      ))}
      {sync.error && (
        <li className="p-4">
          <ErrorState title="Sync not started" message={sync.error.message} />
        </li>
      )}
    </ul>
  );
}

/** "just now", "5 min ago", "3 h ago": when the source was last asked for new commits. */
export function checkedAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
