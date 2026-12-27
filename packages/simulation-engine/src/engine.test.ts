import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileSimulation, dryRun, inputCombinations, runSimulation, type Inputs } from './engine';
import { evaluate, parseExpr, SimulationError } from './expr';
import { cacheSpec } from './fixtures';
import { MAX_STEPS_CAP, type SimulationSpec, type Value } from './spec';

const vars = (o: Record<string, Value>) => ({ vars: new Map(Object.entries(o)), random: () => 0 });
const ev = (src: string, o: Record<string, Value> = {}) => evaluate(parseExpr(src), vars(o));

describe('expressions', () => {
  it('evaluates arithmetic, logic, lists and strings with precedence', () => {
    expect(ev('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(ev('(1 + 2) * 3 % 4')).toBe(1);
    expect(ev('!a && b || c', { a: false, b: true, c: false })).toBe(true);
    expect(ev('len(push(q, 3)) == 3 && first(q) == 1 && last(rest(q)) == 2', { q: [1, 2] })).toBe(
      true,
    );
    expect(ev('n > 2 ? "big" : "small"', { n: 3 })).toBe('big');
    expect(ev('"hit " + str(n)', { n: 2 })).toBe('hit 2');
    expect(ev('0.1 + 0.2')).toBe(0.3);
    expect(ev('contains(["a", "b"], "b")')).toBe(true);
  });

  it('rejects unsafe or malformed input with SimulationError', () => {
    for (const bad of [
      'constructor.constructor("x")()',
      'a.b',
      'eval(1)',
      '1 +',
      '"open',
      '[1,',
      'x = 1',
      '`x`',
      '',
    ])
      expect(() => parseExpr(bad), bad).toThrow(SimulationError);
    for (const [src, o] of [
      ['1 / 0', {}],
      ['first(q)', { q: [] }],
      ['"a" < 1', {}],
      ['!1', {}],
      ['missing + 1', {}],
      ['random(0)', {}],
    ] as const)
      expect(() => ev(src, o as Record<string, Value>), src).toThrow(SimulationError);
  });

  it('never throws anything but SimulationError, whatever the input (property)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (src) => {
        try {
          ev(src, { a: 1, b: true, s: 'x', q: [1, 2] });
        } catch (error) {
          if (!(error instanceof SimulationError)) throw error;
        }
      }),
      { numRuns: 2000 },
    );
  });
});

describe('the cache simulation', () => {
  const sim = compileSimulation(cacheSpec);

  it('runs to the end and teaches the right numbers', () => {
    const on = runSimulation(sim, { cacheOn: true, requests: 3 });
    const off = runSimulation(sim, { cacheOn: false, requests: 3 });
    expect(on.status).toBe('ended');
    expect(on.frames.at(-1)!.narration).toBe('3 requests needed 1 database queries.');
    expect(off.frames.at(-1)!.narration).toBe('3 requests needed 3 database queries.');
    expect(on.frames.map((f) => f.stepId).slice(0, 6)).toEqual([
      'request',
      'query',
      'store',
      'respond',
      'again',
      'request',
    ]);
    expect(on.frames[1]!.changed).toEqual(['dbQueries']);
    expect(on.frames[0]!.narration).toBe('Request 1 of 3 arrives.');
  });

  it('clamps slider input and rejects invalid inputs', () => {
    expect(runSimulation(sim, { requests: 99 }).initial.requests).toBe(5);
    expect(runSimulation(sim, { cacheOn: 'yes' }).status).toBe('error');
    expect(runSimulation(sim, { served: 3 }).error).toMatch(/not controllable/);
  });

  it('passes the dry run over every control combination', () => {
    const result = dryRun(cacheSpec);
    expect(result.problems).toEqual([]);
    expect(result.runs).toHaveLength(2 * 3);
    expect(result.runs.every((r) => r.status === 'ended')).toBe(true);
  });
});

describe('static checks and the dry run', () => {
  const variant = (patch: (s: SimulationSpec) => void) => {
    const s = structuredClone(cacheSpec);
    patch(s);
    return dryRun(s);
  };

  it('reports dangling references, bad expressions and bad controls', () => {
    const r = variant((s) => {
      s.steps[0]!.actor = 'ghost';
      s.steps[1]!.next = 'nowhere';
      s.steps[2]!.set.push({ variable: 'nope', value: '1' });
      s.steps[3]!.when = 'cacheOn &&';
      s.controls[1]!.kind = 'choice';
    });
    expect(r.ok).toBe(false);
    const text = r.problems.join('\n');
    for (const p of [
      'unknown actor "ghost"',
      'unknown step "nowhere"',
      'unknown variable "nope"',
      'when:',
      'choice "Requests"',
    ])
      expect(text).toContain(p);
  });

  it('fails runs that loop forever, error at runtime, or never end', () => {
    expect(variant((s) => (s.steps[5]!.when = 'true')).problems.join()).toMatch(/did not finish/);
    expect(variant((s) => (s.steps[2]!.set[0]!.value = '"text"')).problems.join()).toMatch(
      /is a number/,
    );
    expect(variant((s) => s.steps.forEach((x) => (x.end = false))).problems.join()).toMatch(
      /no step ends/,
    );
  });

  it('flags a control that never changes the run', () => {
    const r = variant((s) => {
      s.steps[1]!.when = 'contains(cache, key)';
      s.steps[3]!.when = null;
    });
    expect(r.problems).toContain('control "Cache enabled" never changes what happens');
  });

  it('caps input combinations deterministically', () => {
    const s = structuredClone(cacheSpec);
    s.controls.push({
      variable: 'key',
      label: 'Key',
      kind: 'choice',
      min: null,
      max: null,
      step: null,
      options: ['a', 'b', 'c', 'd', 'e', 'f'],
    });
    const sim = compileSimulation(s);
    expect(inputCombinations(sim, 10)).toEqual(inputCombinations(sim, 10));
    expect(inputCombinations(sim, 10)).toHaveLength(10);
  });
});

/** Arbitrary (often nonsensical) but schema-valid specs: random jumps, conditions and updates. */
const arbitrarySpec: fc.Arbitrary<SimulationSpec> = fc
  .record({
    seed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
    maxSteps: fc.integer({ min: 1, max: MAX_STEPS_CAP }),
    steps: fc.array(
      fc.record({
        when: fc.constantFrom(null, 'n < 5', 'random(2) == 0', 'flag', 'len(q) > 2', 'n % 3 == 1'),
        set: fc.subarray([
          { variable: 'n', value: 'n + 1' },
          { variable: 'q', value: 'len(q) < 40 ? push(q, random(10)) : rest(q)' },
          { variable: 'flag', value: '!flag' },
        ]),
        next: fc.option(fc.nat(9), { nil: null }),
        end: fc.boolean(),
      }),
      { minLength: 2, maxLength: 10 },
    ),
  })
  .map(({ seed, maxSteps, steps }) => {
    const ids = steps.map((_, i) => `s${i}`);
    return {
      title: 'Arbitrary',
      goal: 'Property testing the engine.',
      seed,
      maxSteps,
      variables: [
        { name: 'n', type: 'number', initial: '0' },
        { name: 'q', type: 'list', initial: '[]' },
        { name: 'flag', type: 'boolean', initial: 'false' },
      ],
      controls: [
        {
          variable: 'flag',
          label: 'Flag',
          kind: 'toggle',
          min: null,
          max: null,
          step: null,
          options: null,
        },
      ],
      actors: [{ id: 'a', label: 'A', kind: 'component', ref: null }],
      steps: steps.map((s, i) => ({
        id: ids[i]!,
        when: s.when,
        actor: 'a',
        message: null,
        set: s.set,
        narration: 'n={n} q={len(q)}',
        next:
          s.end || i === steps.length - 1 || s.next === null ? null : ids[s.next % steps.length]!,
        end: s.end || i === steps.length - 1,
      })),
      watch: [],
    } satisfies SimulationSpec;
  });

describe('engine properties', () => {
  it('is deterministic: the same spec and inputs give the same trace', () => {
    fc.assert(
      fc.property(arbitrarySpec, fc.boolean(), (spec, flag) => {
        const inputs: Inputs = { flag };
        const a = runSimulation(compileSimulation(spec), inputs);
        const b = runSimulation(compileSimulation(structuredClone(spec)), inputs);
        expect(b).toEqual(a);
      }),
      { numRuns: 300 },
    );
  });

  it('is pure: running never mutates the spec, and traces do not alias state', () => {
    fc.assert(
      fc.property(arbitrarySpec, (spec) => {
        const before = structuredClone(spec);
        const sim = compileSimulation(spec);
        const trace = runSimulation(sim);
        expect(spec).toEqual(before);
        for (let i = 1; i < trace.frames.length; i++)
          expect(trace.frames[i]!.state.q).not.toBe(trace.frames[i - 1]!.state.q);
      }),
      { numRuns: 200 },
    );
  });

  it('always terminates within maxSteps and never throws', () => {
    fc.assert(
      fc.property(arbitrarySpec, fc.boolean(), (spec, flag) => {
        const trace = runSimulation(compileSimulation(spec), { flag });
        expect(trace.frames.length).toBeLessThanOrEqual(spec.maxSteps);
        expect(['ended', 'step-limit', 'error']).toContain(trace.status);
        trace.frames.forEach((f, i) => expect(f.index).toBe(i));
      }),
      { numRuns: 500 },
    );
  });

  it('keeps every variable at its declared type in every frame', () => {
    fc.assert(
      fc.property(arbitrarySpec, (spec) => {
        for (const f of runSimulation(compileSimulation(spec)).frames) {
          expect(typeof f.state.n).toBe('number');
          expect(Array.isArray(f.state.q)).toBe(true);
          expect(typeof f.state.flag).toBe('boolean');
        }
      }),
      { numRuns: 200 },
    );
  });

  it('dry runs are deterministic too', () => {
    fc.assert(
      fc.property(arbitrarySpec, (spec) => {
        expect(dryRun(spec)).toEqual(dryRun(structuredClone(spec)));
      }),
      { numRuns: 100 },
    );
  });
});
