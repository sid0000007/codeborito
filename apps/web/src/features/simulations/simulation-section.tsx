'use client';

import type { JobRunDto, SimulationDto } from '@app/shared';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
import { SimulationPlayer } from './simulation-player';

export function SimulationSection({
  simulation,
  job,
}: {
  simulation: SimulationDto | null;
  job: JobRunDto | null;
}) {
  if (!simulation) {
    if (job && isJobActive(job))
      return (
        <div className="space-y-2 text-sm text-zinc-500">
          <p>Building the simulation{job.message ? ` · ${job.message}` : '…'}</p>
          <JobProgressBar job={job} />
        </div>
      );
    if (job?.status === 'failed')
      return <p className="text-sm text-zinc-500">The simulation could not be generated.</p>;
    return null;
  }
  // A new simulation starts with fresh inputs and playback.
  return <SimulationPlayer key={simulation.id} simulation={simulation} />;
}
