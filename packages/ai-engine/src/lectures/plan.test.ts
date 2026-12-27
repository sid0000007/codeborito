import { describe, expect, it } from 'vitest';
import { planLessons } from './plan';

describe('planLessons', () => {
  it('puts the current phase first and prerequisites before dependents', () => {
    const plan = planLessons(
      [
        'ci-pipelines',
        'unit-testing',
        'http-routing',
        'token-auth',
        'sessions-cookies',
        'orm-schema',
        'migrations',
      ],
      'auth',
    );
    expect(plan.map((p) => p.conceptKey)).toEqual([
      'http-routing', // prerequisite of the auth concepts, pulled forward
      'sessions-cookies',
      'token-auth',
      'orm-schema',
      'migrations',
      'unit-testing', // prerequisite of ci-pipelines
      'ci-pipelines',
    ]);
    expect(plan[0]).toMatchObject({
      ordinal: 1,
      reason: 'Comes before Sessions and cookies, which builds on it.',
    });
    expect(plan[1]!.reason).toBe('Your recent work is in authentication and security.');
    expect(plan[3]!.reason).toBe('Used in your code (data layer).');
  });

  it('ignores unknown keys and handles no current phase', () => {
    expect(planLessons(['nope', 'containers'], null)).toEqual([
      {
        conceptKey: 'containers',
        phaseKey: 'delivery',
        ordinal: 1,
        reason: 'Used in your code (delivery and operations).',
      },
    ]);
  });
});
