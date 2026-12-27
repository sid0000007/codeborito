import { dryRun, exampleSimulation } from '@app/simulation-engine';
import { describe, expect, it } from 'vitest';
import type { LectureSpec } from '../lectures/spec';
import { fakeLlmProvider } from '../llm/fake';
import { LlmError } from '../llm/types';
import {
  buildSimulationPrompt,
  generateSimulation,
  type SimulationCall,
  walkthroughSimulation,
} from './generate';

const lecture: LectureSpec = {
  title: 'Caching {reads}',
  summary: 'Why reads go through Redis.',
  objectives: ['a', 'b'],
  sections: [
    {
      heading: 'The handler',
      body: 'It reads a user. Then it returns JSON.',
      code: {
        path: 'src/users.ts',
        startLine: 4,
        endLine: 30,
        language: 'ts',
        content: 'x',
        note: 'Note the cache key.',
      },
    },
    {
      heading: 'The database',
      body: 'Postgres holds {users}.',
      code: {
        path: 'src/db.ts',
        startLine: 1,
        endLine: 12,
        language: 'ts',
        content: 'y',
        note: null,
      },
    },
    { heading: 'Recap', body: 'Short.', code: null },
  ],
  takeaways: ['Cache hits skip the database.', 'b'],
  quiz: [],
  sources: [
    { path: 'src/users.ts', startLine: 4, endLine: 30, cited: true },
    { path: 'src/db.ts', startLine: 1, endLine: 12, cited: true },
  ],
};

const calls = () => {
  const list: SimulationCall[] = [];
  return { list, onCall: async (c: SimulationCall) => void list.push(c) };
};

describe('generateSimulation', () => {
  it('accepts a spec that passes the dry run and resolves actor refs to code', async () => {
    const { list, onCall } = calls();
    const out = await generateSimulation(fakeLlmProvider([exampleSimulation]), lecture, onCall);
    expect(out).toMatchObject({ attempts: 1, simulation: { method: 'llm', dryRuns: 6 } });
    expect(out.simulation.refs).toEqual([
      { actor: 'api', label: 'API handler', path: 'src/users.ts', startLine: 4, endLine: 30 },
      { actor: 'db', label: 'Postgres', path: 'src/db.ts', startLine: 1, endLine: 12 },
    ]);
    expect(list.map((c) => c.status)).toEqual(['ok']);
  });

  it('repairs a spec that loops forever, telling the model why', async () => {
    const looping = structuredClone(exampleSimulation);
    looping.steps[5]!.when = 'true';
    const llm = fakeLlmProvider([looping, exampleSimulation]);
    const out = await generateSimulation(llm, lecture, calls().onCall);
    expect(out.attempts).toBe(2);
    expect(llm.requests[1]!.user).toMatch(/did not finish within 60 steps/);
  });

  it('rejects unknown refs, missing controls and broken expressions', async () => {
    const bad = structuredClone(exampleSimulation);
    bad.actors[1]!.ref = 'S9';
    bad.steps[2]!.set[0]!.value = 'dbQueries +';
    const noControls = { ...structuredClone(exampleSimulation), controls: [] };
    const llm = fakeLlmProvider([bad, noControls, 'not json']);
    const out = await generateSimulation(llm, lecture, calls().onCall);
    expect(out.simulation.method).toBe('fallback');
    expect(llm.requests[1]!.user).toContain('unknown source ref "S9"');
    expect(llm.requests[1]!.user).toContain('set dbQueries');
    expect(llm.requests[2]!.user).toContain('add at least one control');
  });

  it('uses the walkthrough without an LLM; the walkthrough passes its own dry run', async () => {
    const out = await generateSimulation(null, lecture, calls().onCall);
    expect(out.simulation.method).toBe('fallback');
    const spec = walkthroughSimulation(lecture);
    expect(dryRun(spec)).toMatchObject({ ok: true });
    expect(spec.steps.map((s) => s.id)).toEqual([
      'part1',
      'detail1',
      'part2',
      'detail2',
      'part3',
      'detail3',
      'recap',
    ]);
    expect(spec.steps[0]!.narration).toBe('The handler (src/users.ts:4): It reads a user.');
    expect(spec.steps[1]!.narration).toBe('Note the cache key.');
    expect(out.simulation.refs.map((r) => r.path)).toEqual(['src/users.ts', 'src/db.ts']);
  });

  it('builds a walkthrough even for a lecture without sources or sections', () => {
    const bare = { ...lecture, sections: [], sources: [] };
    expect(dryRun(walkthroughSimulation(bare)).ok).toBe(true);
  });

  it('rethrows provider errors after recording them', async () => {
    const { list, onCall } = calls();
    await expect(
      generateSimulation(fakeLlmProvider([new LlmError('down', true)]), lecture, onCall),
    ).rejects.toThrow('down');
    expect(list[0]!.status).toBe('error');
  });

  it('describes the language and the sources in the prompt', () => {
    const p = buildSimulationPrompt(lecture);
    expect(p.system).toContain('random');
    expect(p.user).toContain('S2: src/db.ts:1-12');
  });
});
