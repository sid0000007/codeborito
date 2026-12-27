import {
  evaluate,
  freeVariables,
  parseExpr,
  show,
  SimulationError,
  typeOf,
  type Expr,
} from './expr';
import {
  MAX_STEPS_CAP,
  simulationSpecSchema,
  type SimulationSpec,
  type SimStep,
  type Value,
} from './spec';

type Part = { text: string } | { expr: Expr };

interface CompiledStep {
  step: SimStep;
  when: Expr | null;
  set: { variable: string; value: Expr }[];
  narration: Part[];
  next: number | null;
}

export interface CompiledSimulation {
  spec: SimulationSpec;
  steps: CompiledStep[];
  initial: { name: string; type: SimulationSpec['variables'][number]['type']; expr: Expr }[];
}

export type Inputs = Record<string, Value>;

export interface Frame {
  /** Position in the run (0-based). */
  index: number;
  stepId: string;
  actor: string | null;
  message: { from: string; to: string; label: string } | null;
  narration: string;
  /** Every variable after the step ran. */
  state: Record<string, Value>;
  /** Variables whose value this step changed. */
  changed: string[];
}

export interface Trace {
  status: 'ended' | 'step-limit' | 'error';
  frames: Frame[];
  /** The state before the first step, after inputs were applied. */
  initial: Record<string, Value>;
  error: string | null;
}

/** Template parts: literal text and `{expression}` holes. */
function parseTemplate(text: string): Part[] {
  const parts: Part[] = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) {
      parts.push({ text: text.slice(i) });
      break;
    }
    const close = text.indexOf('}', open);
    if (close < 0) throw new SimulationError('narration has "{" without "}"');
    if (open > i) parts.push({ text: text.slice(i, open) });
    parts.push({ expr: parseExpr(text.slice(open + 1, close)) });
    i = close + 1;
  }
  return parts;
}

/**
 * Static checks and compilation: schema, unique ids, every reference (actors, variables, steps)
 * declared, every expression parsed and reading only declared variables, controls consistent
 * with their variable's type. Throws SimulationError listing all problems.
 */
export function compileSimulation(raw: unknown): CompiledSimulation {
  const parsed = simulationSpecSchema.safeParse(raw);
  if (!parsed.success)
    throw new SimulationError(
      parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || 'spec'}: ${i.message}`)
        .join('; '),
    );
  const spec = parsed.data;
  const problems: string[] = [];
  const unique = (ids: string[], what: string) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) problems.push(`duplicate ${what} "${id}"`);
      seen.add(id);
    }
    return seen;
  };
  const vars = unique(
    spec.variables.map((v) => v.name),
    'variable',
  );
  const actors = unique(
    spec.actors.map((a) => a.id),
    'actor',
  );
  const stepIds = unique(
    spec.steps.map((s) => s.id),
    'step',
  );
  const reserved = new Set(['true', 'false']);
  for (const v of spec.variables)
    if (reserved.has(v.name)) problems.push(`"${v.name}" cannot be a variable name`);

  const compileExpr = (src: string, where: string, known: ReadonlySet<string>): Expr => {
    try {
      const e = parseExpr(src);
      for (const name of freeVariables(e))
        if (!known.has(name)) problems.push(`${where}: unknown variable "${name}"`);
      return e;
    } catch (error) {
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
      return { t: 'lit', v: 0 };
    }
  };

  const declared = new Set<string>();
  const initial = spec.variables.map((v) => {
    const expr = compileExpr(v.initial, `variable ${v.name}`, declared);
    declared.add(v.name);
    return { name: v.name, type: v.type, expr };
  });

  const typeByVar = new Map(spec.variables.map((v) => [v.name, v.type]));
  const controlled = new Set<string>();
  for (const c of spec.controls) {
    const type = typeByVar.get(c.variable);
    if (!type) {
      problems.push(`control "${c.label}": unknown variable "${c.variable}"`);
      continue;
    }
    if (controlled.has(c.variable)) problems.push(`variable "${c.variable}" has two controls`);
    controlled.add(c.variable);
    if (c.kind === 'toggle' && type !== 'boolean')
      problems.push(`toggle "${c.label}" needs a boolean variable`);
    if (c.kind === 'slider') {
      if (type !== 'number') problems.push(`slider "${c.label}" needs a number variable`);
      if (c.min === null || c.max === null || c.min >= c.max)
        problems.push(`slider "${c.label}" needs min < max`);
      else if ((c.max - c.min) / (c.step ?? 1) > 1000)
        problems.push(`slider "${c.label}" has too many positions`);
    }
    if (c.kind === 'choice') {
      if (type !== 'string') problems.push(`choice "${c.label}" needs a string variable`);
      if (!c.options || c.options.length < 2)
        problems.push(`choice "${c.label}" needs at least two options`);
      else if (new Set(c.options).size !== c.options.length)
        problems.push(`choice "${c.label}" repeats an option`);
    }
  }
  for (const w of spec.watch) if (!vars.has(w)) problems.push(`watch: unknown variable "${w}"`);

  const index = new Map(spec.steps.map((s, i) => [s.id, i]));
  const steps = spec.steps.map((step): CompiledStep => {
    const where = `step ${step.id}`;
    if (step.actor && !actors.has(step.actor))
      problems.push(`${where}: unknown actor "${step.actor}"`);
    if (step.message)
      for (const a of [step.message.from, step.message.to])
        if (!actors.has(a)) problems.push(`${where}: message uses unknown actor "${a}"`);
    if (step.next && !stepIds.has(step.next))
      problems.push(`${where}: next is unknown step "${step.next}"`);
    if (step.next && step.end) problems.push(`${where}: a step cannot both end and jump`);
    for (const s of step.set)
      if (!vars.has(s.variable)) problems.push(`${where}: sets unknown variable "${s.variable}"`);
    let narration: Part[] = [{ text: step.narration }];
    try {
      narration = parseTemplate(step.narration);
      for (const p of narration)
        if ('expr' in p)
          for (const name of freeVariables(p.expr))
            if (!vars.has(name)) problems.push(`${where} narration: unknown variable "${name}"`);
    } catch (error) {
      problems.push(
        `${where} narration: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return {
      step,
      when: step.when ? compileExpr(step.when, `${where} when`, vars) : null,
      set: step.set.map((s) => ({
        variable: s.variable,
        value: compileExpr(s.value, `${where} set ${s.variable}`, vars),
      })),
      narration,
      next: step.next ? (index.get(step.next) ?? null) : null,
    };
  });
  if (!spec.steps.some((s) => s.end)) problems.push('no step ends the simulation');
  if (problems.length) throw new SimulationError([...new Set(problems)].slice(0, 12).join('; '));
  return { spec, steps, initial };
}

/** mulberry32: small, fast, and identical on every platform. */
function prng(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(r * n);
  };
}

const snapshot = (vars: Map<string, Value>) =>
  Object.fromEntries([...vars].map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]));

/** Checks an input against its control; returns the value or throws. */
function coerceInput(sim: CompiledSimulation, name: string, value: Value): Value {
  const c = sim.spec.controls.find((x) => x.variable === name);
  if (!c) throw new SimulationError(`"${name}" is not controllable`);
  if (c.kind === 'toggle' && typeof value === 'boolean') return value;
  if (c.kind === 'slider' && typeof value === 'number' && Number.isFinite(value))
    return Math.min(c.max!, Math.max(c.min!, value));
  if (c.kind === 'choice' && typeof value === 'string' && c.options!.includes(value)) return value;
  throw new SimulationError(`invalid value ${show(value)} for "${c.label}"`);
}

/**
 * Runs a compiled simulation. Pure and deterministic: the result depends only on the spec and
 * the inputs. Runtime errors end the run with status "error" instead of throwing.
 */
export function runSimulation(sim: CompiledSimulation, inputs: Inputs = {}): Trace {
  const random = prng(sim.spec.seed);
  const vars = new Map<string, Value>();
  const frames: Frame[] = [];
  const typeOfVar = new Map(sim.initial.map((v) => [v.name, v.type]));
  const assign = (name: string, value: Value) => {
    if (typeOf(value) !== typeOfVar.get(name))
      throw new SimulationError(
        `"${name}" is a ${typeOfVar.get(name)}, cannot hold ${show(value)}`,
      );
    vars.set(name, value);
  };
  let initial: Record<string, Value> = {};
  try {
    for (const v of sim.initial) {
      const value = evaluate(v.expr, { vars, random });
      if (typeOf(value) !== v.type)
        throw new SimulationError(`initial value of "${v.name}" is not a ${v.type}`);
      vars.set(v.name, value);
    }
    for (const [name, value] of Object.entries(inputs)) assign(name, coerceInput(sim, name, value));
    initial = snapshot(vars);
    const limit = Math.min(sim.spec.maxSteps, MAX_STEPS_CAP);
    let pc = 0;
    // Skipped steps count toward the budget too, so a loop of false conditions still stops.
    for (let budget = limit * 4; budget > 0 && pc < sim.steps.length; budget--) {
      if (frames.length >= limit) return { status: 'step-limit', frames, initial, error: null };
      const cs = sim.steps[pc]!;
      const ctx = { vars, random };
      if (cs.when) {
        const ok = evaluate(cs.when, ctx);
        if (typeof ok !== 'boolean')
          throw new SimulationError(`step ${cs.step.id}: condition is not boolean`);
        if (!ok) {
          pc++;
          continue;
        }
      }
      const before = snapshot(vars);
      for (const s of cs.set) assign(s.variable, evaluate(s.value, ctx));
      const narration = cs.narration
        .map((p) => ('text' in p ? p.text : show(evaluate(p.expr, ctx))))
        .join('')
        .slice(0, 400);
      const state = snapshot(vars);
      frames.push({
        index: frames.length,
        stepId: cs.step.id,
        actor: cs.step.actor,
        message: cs.step.message,
        narration,
        state,
        changed: Object.keys(state).filter(
          (k) => show(state[k]!) !== show(before[k]!) || typeOf(state[k]!) !== typeOf(before[k]!),
        ),
      });
      if (cs.step.end) return { status: 'ended', frames, initial, error: null };
      pc = cs.next ?? pc + 1;
    }
    if (pc >= sim.steps.length) return { status: 'ended', frames, initial, error: null };
    return { status: 'step-limit', frames, initial, error: null };
  } catch (error) {
    return {
      status: 'error',
      frames,
      initial,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Default inputs: each controlled variable's initial value. */
export function defaultInputs(sim: CompiledSimulation): Inputs {
  const trace = runSimulation({ ...sim, steps: [] });
  return Object.fromEntries(sim.spec.controls.map((c) => [c.variable, trace.initial[c.variable]!]));
}

/** The input combinations a dry run covers: every toggle/choice value and slider min/default/max. */
export function inputCombinations(sim: CompiledSimulation, cap = 32): Inputs[] {
  const defaults = defaultInputs(sim);
  let combos: Inputs[] = [{}];
  for (const c of sim.spec.controls) {
    const values: Value[] =
      c.kind === 'toggle'
        ? [false, true]
        : c.kind === 'choice'
          ? c.options!
          : [...new Set([c.min!, defaults[c.variable] as number, c.max!])];
    combos = combos.flatMap((combo) => values.map((v) => ({ ...combo, [c.variable]: v })));
  }
  if (combos.length <= cap) return combos;
  // Deterministic, evenly spread subset.
  return Array.from({ length: cap }, (_, i) => combos[Math.floor((i * combos.length) / cap)]!);
}

export interface DryRunResult {
  ok: boolean;
  problems: string[];
  runs: { inputs: Inputs; status: Trace['status']; frames: number }[];
}

/**
 * The gate before persistence: the spec must compile, and every covered input combination must
 * finish (reach an end) without errors in at least two frames. Controls that never change the
 * run are reported, since they would mislead the learner.
 */
export function dryRun(raw: unknown): DryRunResult {
  let sim: CompiledSimulation;
  try {
    sim = compileSimulation(raw);
  } catch (error) {
    return {
      ok: false,
      problems: [error instanceof Error ? error.message : String(error)],
      runs: [],
    };
  }
  const problems: string[] = [];
  const runs: DryRunResult['runs'] = [];
  const traces: { inputs: Inputs; key: string }[] = [];
  for (const inputs of inputCombinations(sim)) {
    const trace = runSimulation(sim, inputs);
    runs.push({ inputs, status: trace.status, frames: trace.frames.length });
    const label = Object.keys(inputs).length
      ? `with ${Object.entries(inputs)
          .map(([k, v]) => `${k}=${show(v)}`)
          .join(', ')}`
      : 'with default inputs';
    if (trace.status === 'error') problems.push(`${label}: ${trace.error}`);
    else if (trace.status === 'step-limit')
      problems.push(`${label}: did not finish within ${sim.spec.maxSteps} steps`);
    else if (trace.frames.length < 2)
      problems.push(`${label}: only ${trace.frames.length} step ran`);
    traces.push({ inputs, key: JSON.stringify(trace.frames.map((f) => [f.stepId, f.narration])) });
  }
  for (const c of sim.spec.controls) {
    const keys = new Set(traces.map((t) => t.key));
    const differs = traces.some((a) =>
      traces.some(
        (b) =>
          a.key !== b.key &&
          Object.keys(a.inputs).every((k) => k === c.variable || a.inputs[k] === b.inputs[k]),
      ),
    );
    if (keys.size > 0 && !differs) problems.push(`control "${c.label}" never changes what happens`);
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)].slice(0, 12), runs };
}
