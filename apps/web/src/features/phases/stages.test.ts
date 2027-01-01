import { describe, expect, it } from 'vitest';
import { stepStates } from './stages';

const phase = (
  key: string,
  ordinal: number,
  status: 'current' | 'established' | 'emerging' | 'absent',
) => ({
  key,
  ordinal,
  status,
  name: key,
  description: '',
  established: 0,
  activity: 0,
  evidence: [],
  commits: [],
});

describe('stepStates', () => {
  const phases = [phase('c', 3, 'absent'), phase('a', 1, 'established'), phase('b', 2, 'current')];

  it('marks phases before the current one as done, in catalog order', () => {
    expect(stepStates({ current: { key: 'b', name: 'b', description: '' }, phases })).toEqual([
      'done',
      'current',
      'upcoming',
    ]);
  });

  it('falls back to established phases without a current one', () => {
    expect(
      stepStates({
        current: null,
        phases: phases.map((p) => ({
          ...p,
          status: p.key === 'b' ? ('emerging' as const) : p.status,
        })),
      }),
    ).toEqual(['done', 'upcoming', 'upcoming']);
  });
});
