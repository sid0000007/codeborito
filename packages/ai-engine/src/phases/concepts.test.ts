import { describe, expect, it } from 'vitest';
import { CONCEPTS, PHASES, phasesForKind } from './catalog';
import { mapConcepts } from './concepts';
import { analyseFixture } from './test-helpers';

describe('catalog', () => {
  it('is internally consistent', () => {
    const phases = new Set(PHASES.map((p) => p.key));
    const concepts = new Set(CONCEPTS.map((c) => c.key));
    expect(concepts.size).toBe(CONCEPTS.length);
    for (const c of CONCEPTS) {
      expect(phases.has(c.phase), c.key).toBe(true);
      for (const p of c.prerequisites) expect(concepts.has(p), `${c.key} → ${p}`).toBe(true);
      // Every concept signal kind must also count towards the concept's phase.
      for (const kind of c.signalKinds)
        expect(phasesForKind(kind), `${c.key}: ${kind}`).toContain(c.phase);
    }
  });

  it('has no prerequisite cycles', () => {
    const prereqs = new Map(CONCEPTS.map((c) => [c.key, c.prerequisites]));
    const visit = (key: string, path: string[]): void => {
      expect(path, `cycle through ${key}`).not.toContain(key);
      for (const p of prereqs.get(key)!) visit(p, [...path, key]);
    };
    for (const c of CONCEPTS) visit(c.key, []);
  });
});

describe('mapConcepts', () => {
  it('finds the concepts the node-api fixture uses, with evidence', async () => {
    const { result } = await analyseFixture('node-api');
    const concepts = mapConcepts(result.signals);
    const keys = concepts.map((c) => c.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'env-config',
        'http-routing',
        'request-validation',
        'error-handling',
        'orm-schema',
        'migrations',
        'queries',
        'transactions',
        'token-auth',
        'job-queues',
        'unit-testing',
        'containers',
        'ci-pipelines',
      ]),
    );
    expect(keys).not.toContain('ui-components');
    const tx = concepts.find((c) => c.key === 'transactions')!;
    expect(tx.evidence[0]!.path).toBe('src/server.ts');
    expect(tx.missingPrerequisites).toEqual([]);
  });

  it('lists prerequisites the repository does not use yet', async () => {
    const { result } = await analyseFixture('next-app');
    const e2e = mapConcepts(result.signals).find((c) => c.key === 'e2e-testing');
    expect(e2e?.missingPrerequisites).toEqual(['integration-testing']);
  });
});
