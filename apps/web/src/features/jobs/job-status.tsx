import type { JobRunDto } from '@app/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';

const variant: Record<JobRunDto['status'], BadgeVariant> = {
  pending: 'neutral',
  queued: 'neutral',
  running: 'primary',
  retrying: 'warning',
  succeeded: 'success',
  failed: 'danger',
  skipped: 'neutral',
};

const statusLabel: Record<JobRunDto['status'], string> = {
  pending: 'Pending',
  queued: 'Queued',
  running: 'Running',
  retrying: 'Retrying',
  succeeded: 'Done',
  failed: 'Failed',
  skipped: 'Skipped',
};

const kindLabel: Record<string, string> = {
  'repo.sync': 'Sync',
  'repo.analyze': 'Analysis',
  'repo.detect': 'Phase detection',
  'repo.index': 'Code index',
  'lecture.generate': 'Lecture',
  'diagram.generate': 'Diagrams',
  'simulation.generate': 'Simulation',
  'video.generate': 'Video',
};

export const isJobActive = (job: Pick<JobRunDto, 'status'>) =>
  job.status === 'pending' ||
  job.status === 'queued' ||
  job.status === 'running' ||
  job.status === 'retrying';

export const jobKindLabel = (kind: string) => kindLabel[kind] ?? kind;

export function JobStatusBadge({ job }: { job: Pick<JobRunDto, 'status' | 'progress'> }) {
  const active = job.status === 'running' || job.status === 'retrying';
  return (
    <Badge variant={variant[job.status]}>
      {active && <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-current" />}
      {statusLabel[job.status]}
      {active ? ` · ${job.progress}%` : ''}
    </Badge>
  );
}

export function JobProgressBar({ job }: { job: Pick<JobRunDto, 'status' | 'progress'> }) {
  if (job.status !== 'running' && job.status !== 'retrying') return null;
  return (
    <div
      className="h-1 w-full overflow-hidden rounded-full bg-zinc-100"
      role="progressbar"
      aria-label="Job progress"
      aria-valuenow={job.progress}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full bg-brand-500 transition-all"
        style={{ width: `${job.progress}%` }}
      />
    </div>
  );
}
