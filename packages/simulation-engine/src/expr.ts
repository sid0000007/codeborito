import type { Scalar, Value } from './spec';

/**
 * A tiny, sandboxed expression language: literals (numbers, "strings", true/false, [lists]),
 * variables, + - * / %, comparisons, && || !, ?: and a fixed set of pure functions. It is
 * parsed into an AST and interpreted; nothing is ever passed to eval.
 */
export class SimulationError extends Error {}

export type Expr =
  | { t: 'lit'; v: Value }
  | { t: 'var'; name: string }
  | { t: 'list'; items: Expr[] }
  | { t: 'un'; op: '!' | '-'; e: Expr }
  | { t: 'bin'; op: string; l: Expr; r: Expr }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr }
  | { t: 'call'; fn: string; args: Expr[] };

type Tok = { k: 'num' | 'str' | 'id' | 'op'; v: string; pos: number };

const MAX_SOURCE = 200;
const MAX_DEPTH = 24;

function tokenize(src: string): Tok[] {
  if (src.length > MAX_SOURCE)
    throw new SimulationError(`expression longer than ${MAX_SOURCE} characters`);
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const start = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      while (i < src.length && /[0-9.]/.test(src[i]!)) i++;
      out.push({ k: 'num', v: src.slice(start, i), pos: start });
    } else if (/[A-Za-z_]/.test(c)) {
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i]!)) i++;
      out.push({ k: 'id', v: src.slice(start, i), pos: start });
    } else if (c === '"' || c === "'") {
      i++;
      let s = '';
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) i++;
        s += src[i++];
      }
      if (src[i] !== c) throw new SimulationError(`unterminated string at ${start}`);
      i++;
      out.push({ k: 'str', v: s, pos: start });
    } else {
      const two = src.slice(i, i + 2);
      if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
        out.push({ k: 'op', v: two, pos: i });
        i += 2;
      } else if ('+-*/%<>!?:(),[]'.includes(c)) {
        out.push({ k: 'op', v: c, pos: i });
        i++;
      } else throw new SimulationError(`unexpected character "${c}" at ${i}`);
    }
  }
  return out;
}

/** Functions available to expressions, with their arity. */
export const FUNCTIONS: Record<string, [number, number]> = {
  len: [1, 1],
  first: [1, 1],
  last: [1, 1],
  rest: [1, 1],
  push: [2, 2],
  contains: [2, 2],
  min: [2, 2],
  max: [2, 2],
  abs: [1, 1],
  floor: [1, 1],
  random: [1, 1],
  str: [1, 1],
};

const BINARY: [string[], number][] = [
  [['||'], 1],
  [['&&'], 2],
  [['==', '!='], 3],
  [['<', '<=', '>', '>='], 4],
  [['+', '-'], 5],
  [['*', '/', '%'], 6],
];
const precedence = new Map(BINARY.flatMap(([ops, p]) => ops.map((o) => [o, p] as const)));

export function parseExpr(src: string): Expr {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const take = (v?: string) => {
    const t = toks[i];
    if (!t || (v !== undefined && t.v !== v))
      throw new SimulationError(
        v ? `expected "${v}"${t ? ` at ${t.pos}` : ' at the end'}` : 'unexpected end',
      );
    i++;
    return t;
  };
  const primary = (depth: number): Expr => {
    if (depth > MAX_DEPTH) throw new SimulationError('expression nested too deeply');
    const t = take();
    if (t.k === 'num') {
      const v = Number(t.v);
      if (!Number.isFinite(v)) throw new SimulationError(`bad number "${t.v}"`);
      return { t: 'lit', v };
    }
    if (t.k === 'str') return { t: 'lit', v: t.v };
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' };
      if (peek()?.v === '(') {
        if (!(t.v in FUNCTIONS)) throw new SimulationError(`unknown function "${t.v}"`);
        take('(');
        const args: Expr[] = [];
        if (peek()?.v !== ')') {
          args.push(expression(0, depth + 1));
          while (peek()?.v === ',') {
            take(',');
            args.push(expression(0, depth + 1));
          }
        }
        take(')');
        const [lo, hi] = FUNCTIONS[t.v]!;
        if (args.length < lo || args.length > hi)
          throw new SimulationError(`${t.v}() takes ${lo === hi ? lo : `${lo}-${hi}`} argument(s)`);
        return { t: 'call', fn: t.v, args };
      }
      return { t: 'var', name: t.v };
    }
    if (t.v === '(') {
      const e = expression(0, depth + 1);
      take(')');
      return e;
    }
    if (t.v === '[') {
      const items: Expr[] = [];
      if (peek()?.v !== ']') {
        items.push(expression(0, depth + 1));
        while (peek()?.v === ',') {
          take(',');
          items.push(expression(0, depth + 1));
        }
      }
      take(']');
      return { t: 'list', items };
    }
    if (t.v === '!' || t.v === '-') return { t: 'un', op: t.v, e: primary(depth + 1) };
    throw new SimulationError(`unexpected "${t.v}" at ${t.pos}`);
  };
  const expression = (minPrec: number, depth: number): Expr => {
    let left = primary(depth);
    for (;;) {
      const t = peek();
      const p = t && t.k === 'op' ? precedence.get(t.v) : undefined;
      if (p === undefined || p <= minPrec) break;
      take();
      left = { t: 'bin', op: t!.v, l: left, r: expression(p, depth + 1) };
    }
    if (minPrec === 0 && peek()?.v === '?') {
      take('?');
      const a = expression(0, depth + 1);
      take(':');
      return { t: 'cond', c: left, a, b: expression(0, depth + 1) };
    }
    return left;
  };
  if (!toks.length) throw new SimulationError('empty expression');
  const e = expression(0, 0);
  if (i < toks.length) throw new SimulationError(`unexpected "${toks[i]!.v}" at ${toks[i]!.pos}`);
  return e;
}

/** Variable names an expression reads. */
export function freeVariables(e: Expr, out = new Set<string>()): Set<string> {
  switch (e.t) {
    case 'var':
      out.add(e.name);
      break;
    case 'list':
      e.items.forEach((x) => freeVariables(x, out));
      break;
    case 'un':
      freeVariables(e.e, out);
      break;
    case 'bin':
      freeVariables(e.l, out);
      freeVariables(e.r, out);
      break;
    case 'cond':
      freeVariables(e.c, out);
      freeVariables(e.a, out);
      freeVariables(e.b, out);
      break;
    case 'call':
      e.args.forEach((x) => freeVariables(x, out));
      break;
  }
  return out;
}

export interface EvalContext {
  vars: ReadonlyMap<string, Value>;
  /** Deterministic integer in [0, n). */
  random: (n: number) => number;
}

const MAX_LIST = 50;
const MAX_STRING = 200;

const num = (v: Value, what: string): number => {
  if (typeof v !== 'number') throw new SimulationError(`${what} needs a number, got ${show(v)}`);
  return v;
};
const list = (v: Value, what: string): Scalar[] => {
  if (!Array.isArray(v)) throw new SimulationError(`${what} needs a list, got ${show(v)}`);
  return v;
};
const scalar = (v: Value, what: string): Scalar => {
  if (Array.isArray(v)) throw new SimulationError(`${what} cannot hold a list`);
  return v;
};
const checkNumber = (n: number): number => {
  if (!Number.isFinite(n)) throw new SimulationError('arithmetic produced a non-finite number');
  // Rounded so results never depend on floating-point noise across platforms.
  return Math.round(n * 1e9) / 1e9;
};

export function show(v: Value): string {
  return Array.isArray(v)
    ? `[${v.map((x) => show(x)).join(', ')}]`
    : typeof v === 'string'
      ? v
      : String(v);
}

function equal(a: Value, b: Value): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
    );
  return a === b;
}

export function evaluate(e: Expr, ctx: EvalContext): Value {
  switch (e.t) {
    case 'lit':
      return e.v;
    case 'var': {
      const v = ctx.vars.get(e.name);
      if (v === undefined) throw new SimulationError(`unknown variable "${e.name}"`);
      return v;
    }
    case 'list': {
      if (e.items.length > MAX_LIST)
        throw new SimulationError(`lists hold at most ${MAX_LIST} items`);
      return e.items.map((x) => scalar(evaluate(x, ctx), 'a list item'));
    }
    case 'un': {
      const v = evaluate(e.e, ctx);
      if (e.op === '!') {
        if (typeof v !== 'boolean') throw new SimulationError(`! needs a boolean, got ${show(v)}`);
        return !v;
      }
      return checkNumber(-num(v, 'unary -'));
    }
    case 'cond': {
      const c = evaluate(e.c, ctx);
      if (typeof c !== 'boolean')
        throw new SimulationError(`a condition must be boolean, got ${show(c)}`);
      return evaluate(c ? e.a : e.b, ctx);
    }
    case 'bin': {
      if (e.op === '&&' || e.op === '||') {
        const l = evaluate(e.l, ctx);
        if (typeof l !== 'boolean') throw new SimulationError(`${e.op} needs booleans`);
        if (e.op === '&&' ? !l : l) return l;
        const r = evaluate(e.r, ctx);
        if (typeof r !== 'boolean') throw new SimulationError(`${e.op} needs booleans`);
        return r;
      }
      const l = evaluate(e.l, ctx);
      const r = evaluate(e.r, ctx);
      switch (e.op) {
        case '==':
          return equal(l, r);
        case '!=':
          return !equal(l, r);
        case '+':
          if (typeof l === 'string' || typeof r === 'string') {
            const s = show(l) + show(r);
            if (s.length > MAX_STRING) throw new SimulationError('string too long');
            return s;
          }
          return checkNumber(num(l, '+') + num(r, '+'));
        case '-':
          return checkNumber(num(l, '-') - num(r, '-'));
        case '*':
          return checkNumber(num(l, '*') * num(r, '*'));
        case '/':
        case '%': {
          const d = num(r, e.op);
          if (d === 0) throw new SimulationError('division by zero');
          return checkNumber(e.op === '/' ? num(l, '/') / d : num(l, '%') % d);
        }
        default: {
          if (
            typeof l !== typeof r ||
            Array.isArray(l) ||
            Array.isArray(r) ||
            typeof l === 'boolean'
          )
            throw new SimulationError(`${e.op} compares two numbers or two strings`);
          const a = l as number | string;
          const b = r as number | string;
          return e.op === '<' ? a < b : e.op === '<=' ? a <= b : e.op === '>' ? a > b : a >= b;
        }
      }
    }
    case 'call': {
      const a = e.args.map((x) => evaluate(x, ctx));
      switch (e.fn) {
        case 'len': {
          const v = a[0]!;
          if (typeof v === 'string') return v.length;
          return list(v, 'len()').length;
        }
        case 'first':
        case 'last': {
          const l = list(a[0]!, `${e.fn}()`);
          if (!l.length) throw new SimulationError(`${e.fn}() of an empty list`);
          return e.fn === 'first' ? l[0]! : l[l.length - 1]!;
        }
        case 'rest':
          return list(a[0]!, 'rest()').slice(1);
        case 'push': {
          const l = list(a[0]!, 'push()');
          if (l.length >= MAX_LIST)
            throw new SimulationError(`lists hold at most ${MAX_LIST} items`);
          return [...l, scalar(a[1]!, 'push()')];
        }
        case 'contains':
          return list(a[0]!, 'contains()').some((x) => x === a[1]);
        case 'min':
          return Math.min(num(a[0]!, 'min()'), num(a[1]!, 'min()'));
        case 'max':
          return Math.max(num(a[0]!, 'max()'), num(a[1]!, 'max()'));
        case 'abs':
          return Math.abs(num(a[0]!, 'abs()'));
        case 'floor':
          return Math.floor(num(a[0]!, 'floor()'));
        case 'random': {
          const n = num(a[0]!, 'random()');
          if (!Number.isInteger(n) || n < 1 || n > 1_000_000)
            throw new SimulationError('random(n) needs a whole number from 1 to 1000000');
          return ctx.random(n);
        }
        case 'str':
          return show(a[0]!);
      }
      throw new SimulationError(`unknown function "${e.fn}"`);
    }
  }
}

/** The type a value belongs to, as declared in specs. */
export function typeOf(v: Value): 'number' | 'boolean' | 'string' | 'list' {
  return Array.isArray(v) ? 'list' : (typeof v as 'number' | 'boolean' | 'string');
}
