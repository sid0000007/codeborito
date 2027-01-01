import type { RepositoryPhases } from '@app/shared';

type Detection = NonNullable<RepositoryPhases['detection']>;

export type StepState = 'done' | 'current' | 'upcoming';

/**
 * Where each phase sits on the stepper. Phases before the current one (in catalog order) count as
 * done; without a current phase, the ones already established in the code do.
 */
export function stepStates(detection: Pick<Detection, 'current' | 'phases'>): StepState[] {
  const ordered = [...detection.phases].sort((a, b) => a.ordinal - b.ordinal);
  const currentKey =
    detection.current?.key ?? ordered.find((p) => p.status === 'current')?.key ?? null;
  const at = currentKey ? ordered.findIndex((p) => p.key === currentKey) : -1;
  return ordered.map((p, i) => {
    if (at < 0) return p.status === 'established' ? 'done' : 'upcoming';
    return i < at ? 'done' : i === at ? 'current' : 'upcoming';
  });
}
