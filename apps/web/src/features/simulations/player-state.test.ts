import { compileSimulation, defaultInputs, runSimulation } from '@app/simulation-engine';
import { describe, expect, it } from 'vitest';
import {
  activeActors,
  canAdvance,
  clampCursor,
  frameAt,
  shownVariables,
  sliderValues,
  stateAt,
} from './player-state';

const spec = {
  title: 'Cache lookup',
  goal: 'Toggle the cache and watch how many database reads happen.',
  seed: 7,
  maxSteps: 40,
  variables: [
    { name: 'cached', type: 'boolean', initial: 'false' },
    { name: 'requests', type: 'number', initial: '2' },
    { name: 'reads', type: 'number', initial: '0' },
    { name: 'served', type: 'number', initial: '0' },
  ],
  controls: [
    {
      variable: 'cached',
      label: 'Cache enabled',
      kind: 'toggle',
      min: null,
      max: null,
      step: null,
      options: null,
    },
    {
      variable: 'requests',
      label: 'Requests',
      kind: 'slider',
      min: 1,
      max: 4,
      step: 1,
      options: null,
    },
  ],
  actors: [
    { id: 'client', label: 'Client', kind: 'client', ref: null },
    { id: 'api', label: 'API', kind: 'server', ref: 'S1' },
    { id: 'db', label: 'Database', kind: 'database', ref: null },
  ],
  steps: [
    {
      id: 'ask',
      when: null,
      actor: 'client',
      message: { from: 'client', to: 'api', label: 'GET /item' },
      set: [],
      narration: 'Request {served + 1} arrives.',
      next: null,
      end: false,
    },
    {
      id: 'read',
      when: '!cached || reads == 0',
      actor: 'api',
      message: { from: 'api', to: 'db', label: 'SELECT' },
      set: [{ variable: 'reads', value: 'reads + 1' }],
      narration: 'The API reads the database ({reads} reads).',
      next: null,
      end: false,
    },
    {
      id: 'reply',
      when: null,
      actor: 'api',
      message: { from: 'api', to: 'client', label: '200 OK' },
      set: [{ variable: 'served', value: 'served + 1' }],
      narration: 'Served {served} of {requests}.',
      next: null,
      end: false,
    },
    {
      id: 'loop',
      when: 'served < requests',
      actor: null,
      message: null,
      set: [],
      narration: 'Another request.',
      next: 'ask',
      end: false,
    },
    {
      id: 'done',
      when: null,
      actor: null,
      message: null,
      set: [],
      narration: 'Done after {reads} reads.',
      next: null,
      end: true,
    },
  ],
  watch: ['reads', 'served'],
};

describe('simulation player state', () => {
  const sim = compileSimulation(spec);

  it('runs a real spec deterministically', () => {
    const inputs = { ...defaultInputs(sim), cached: true, requests: 3 };
    const a = runSimulation(sim, inputs);
    const b = runSimulation(sim, inputs);
    expect(a.status).toBe('ended');
    expect(b).toEqual(a);
    expect(stateAt(a, a.frames.length - 1)).toMatchObject({ reads: 1, served: 3 });
    const uncached = runSimulation(sim, { ...inputs, cached: false });
    expect(stateAt(uncached, uncached.frames.length - 1)).toMatchObject({ reads: 3, served: 3 });
  });

  it('reads state and active actors at a cursor', () => {
    const trace = runSimulation(sim, defaultInputs(sim));
    expect(frameAt(trace, -1)).toBeNull();
    expect(stateAt(trace, -1)).toEqual(trace.initial);
    expect(activeActors(frameAt(trace, 0))).toEqual(new Set(['client', 'api']));
    expect(activeActors(null).size).toBe(0);
    expect(frameAt(trace, 0)?.narration).toBe('Request 1 arrives.');
  });

  it('clamps the cursor between the initial state and the last frame', () => {
    expect(clampCursor(-5, 4)).toBe(-1);
    expect(clampCursor(9, 4)).toBe(3);
    expect(clampCursor(2, 4)).toBe(2);
    expect(clampCursor(0, 0)).toBe(-1);
    expect(canAdvance(-1, 1)).toBe(true);
    expect(canAdvance(0, 1)).toBe(false);
  });

  it('lists watched variables, or all when the watch list is empty', () => {
    const state = { a: 1, b: 2, c: 3 };
    expect(shownVariables(['c', 'a'], state)).toEqual(['c', 'a']);
    expect(shownVariables([], state)).toEqual(['a', 'b', 'c']);
    expect(shownVariables(['missing'], state)).toEqual(['a', 'b', 'c']);
  });

  it('lists slider values including max', () => {
    expect(sliderValues({ min: 1, max: 4, step: 1 })).toEqual([1, 2, 3, 4]);
    expect(sliderValues({ min: 0, max: 1, step: 0.4 })).toEqual([0, 0.4, 0.8, 1]);
    expect(sliderValues({ min: 5, max: 5, step: 1 })).toEqual([5]);
    expect(sliderValues({ min: 0, max: 10, step: null })).toHaveLength(11);
  });
});
