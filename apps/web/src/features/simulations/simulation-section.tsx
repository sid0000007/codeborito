'use client';

import type { JobRunDto, SimulationDto } from '@app/shared';
import { Zap } from 'lucide-react';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
import { SimulationPlayer } from './simulation-player';

/** Whether the section renders anything: a simulation, or a job building one / that failed to. */
export const simulationVisible = (simulation: SimulationDto | null, job: JobRunDto | null) =>
  simulation !== null || (job !== null && (isJobActive(job) || job.status === 'failed'));

export function SimulationSection({
  simulation,
  job,
}: {
  simulation: SimulationDto | null;
  job: JobRunDto | null;
}) {
  if (!simulationVisible(simulation, job)) return null;
  return (
    <section id="simulation" className="scroll-mt-24">
      {simulation ? (
        // A new simulation starts with fresh inputs and playback.
        <SimulationPlayer key={simulation.id} simulation={simulation} />
      ) : (
        <div
          className="space-y-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 text-sm text-zinc-600 sm:p-5"
          aria-live="polite"
        >
          <p className="flex items-center gap-2">
            <Zap className="size-[18px] shrink-0 text-brand-500" aria-hidden />
            {job && isJobActive(job)
              ? `Building the simulation${job.message ? ` · ${job.message}` : '…'}`
              : 'The simulation could not be generated.'}
          </p>
          {job && <JobProgressBar job={job} />}
        </div>
      )}
    </section>
  );
}
