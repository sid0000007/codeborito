import { diagramAnswerSchema, type DiagramAnswer, type DiagramSpec } from './spec';

export interface DiagramContext {
  /** Ref ids the diagram may point at (for example S1..S8 for a lecture's sources). */
  refs: ReadonlySet<string>;
}

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  return [...new Set(ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false))))];
}

/** Problems a schema cannot express: dangling ids, duplicate ids, unknown refs. */
export function semanticProblems(spec: DiagramSpec, ctx: DiagramContext): string[] {
  const problems: string[] = [];
  const check = (ids: string[], what: string, endpoints: [string, string][], where: string) => {
    for (const d of duplicates(ids)) problems.push(`duplicate ${what} id "${d}"`);
    const known = new Set(ids);
    for (const [from, to] of endpoints)
      for (const id of [from, to])
        if (!known.has(id)) problems.push(`${where} refers to unknown ${what} "${id}"`);
  };
  let refs: (string | null)[] = [];
  if (spec.kind === 'flowchart') {
    const ids = spec.nodes.map((n) => n.id);
    check(
      ids,
      'node',
      spec.edges.map((e) => [e.from, e.to]),
      'an edge',
    );
    const known = new Set(ids);
    const grouped = spec.groups.flatMap((g) => g.nodes);
    for (const id of grouped)
      if (!known.has(id)) problems.push(`group refers to unknown node "${id}"`);
    for (const d of duplicates(grouped)) problems.push(`node "${d}" is in more than one group`);
    for (const d of duplicates(spec.groups.map((g) => g.id)))
      problems.push(`duplicate group id "${d}"`);
    for (const g of spec.groups)
      if (known.has(g.id)) problems.push(`group id "${g.id}" is also a node id`);
    refs = spec.nodes.map((n) => n.ref);
  } else if (spec.kind === 'sequence') {
    check(
      spec.participants.map((p) => p.id),
      'participant',
      spec.steps.map((s) => [s.from, s.to]),
      'a step',
    );
    refs = spec.participants.map((p) => p.ref);
  } else {
    check(
      spec.entities.map((e) => e.id),
      'entity',
      spec.relations.map((r) => [r.from, r.to]),
      'a relation',
    );
    for (const e of spec.entities)
      for (const d of duplicates(e.fields.map((f) => f.name)))
        problems.push(`entity ${e.id} repeats field "${d}"`);
    refs = spec.entities.map((e) => e.ref);
  }
  for (const r of refs) if (r && !ctx.refs.has(r)) problems.push(`unknown source ref "${r}"`);
  return problems;
}

export type DiagramCheck = { ok: true; answer: DiagramAnswer } | { ok: false; problems: string[] };

/** Schema plus semantic validation of one diagram answer. */
export function checkDiagram(raw: unknown, ctx: DiagramContext): DiagramCheck {
  const parsed = diagramAnswerSchema.safeParse(raw);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || 'answer'}: ${i.message}`),
    };
  const problems = semanticProblems(parsed.data.diagram, ctx);
  return problems.length ? { ok: false, problems } : { ok: true, answer: parsed.data };
}
