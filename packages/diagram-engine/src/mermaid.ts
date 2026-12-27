import type { DiagramSpec, ErSpec, FlowchartSpec, SequenceSpec } from './spec';

/** Text inside a quoted Mermaid label: quotes become entities; markup and newlines are dropped. */
export function escapeLabel(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, '#quot;')
    .replace(/[<>]/g, '')
    .replace(/[{}[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text in sequence messages and ER labels (unquoted in Mermaid's grammar). */
function plain(text: string): string {
  return (
    escapeLabel(text)
      .replace(/#quot;/g, "'")
      .replace(/[;:#%]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || '-'
  );
}

const SHAPES: Record<FlowchartSpec['nodes'][number]['shape'], [string, string]> = {
  box: ['[', ']'],
  round: ['(', ')'],
  database: ['[(', ')]'],
  decision: ['{', '}'],
  queue: ['[[', ']]'],
  external: ['>', ']'],
};

/** Mermaid ids must not collide with keywords; a prefix keeps every id safe. */
const nid = (id: string) => `n_${id}`;

function flowchart(spec: FlowchartSpec): string {
  const lines = [`flowchart ${spec.direction}`];
  const grouped = new Set(spec.groups.flatMap((g) => g.nodes));
  const node = (n: FlowchartSpec['nodes'][number]) => {
    const [open, close] = SHAPES[n.shape];
    return `${nid(n.id)}${open}"${escapeLabel(n.label)}"${close}`;
  };
  for (const n of spec.nodes) if (!grouped.has(n.id)) lines.push(`  ${node(n)}`);
  for (const g of spec.groups) {
    lines.push(`  subgraph g_${g.id}["${escapeLabel(g.label)}"]`);
    for (const id of g.nodes) lines.push(`    ${node(spec.nodes.find((n) => n.id === id)!)}`);
    lines.push('  end');
  }
  for (const e of spec.edges) {
    const arrow = e.style === 'dashed' ? '-.->' : '-->';
    const label = e.label ? `|"${escapeLabel(e.label)}"|` : '';
    lines.push(`  ${nid(e.from)} ${arrow}${label} ${nid(e.to)}`);
  }
  return lines.join('\n');
}

function sequence(spec: SequenceSpec): string {
  const lines = ['sequenceDiagram'];
  for (const p of spec.participants)
    // Mermaid 13 has no `database` keyword in sequence diagrams; databases are plain participants.
    lines.push(
      `  ${p.type === 'actor' ? 'actor' : 'participant'} ${nid(p.id)} as ${plain(p.label)}`,
    );
  const arrow = { call: '->>', async: '-)', reply: '-->>' } as const;
  for (const s of spec.steps)
    lines.push(`  ${nid(s.from)}${arrow[s.kind]}${nid(s.to)}: ${plain(s.label)}`);
  return lines.join('\n');
}

const CARDINALITY = {
  'one-to-one': '||--||',
  'one-to-many': '||--o{',
  'many-to-many': '}o--o{',
} as const;

function er(spec: ErSpec): string {
  const lines = ['erDiagram'];
  for (const e of spec.entities) {
    if (!e.fields.length) {
      lines.push(`  ${e.id}`);
      continue;
    }
    lines.push(`  ${e.id} {`);
    for (const f of e.fields) lines.push(`    ${f.type} ${f.name}${f.key ? ` ${f.key}` : ''}`);
    lines.push('  }');
  }
  for (const r of spec.relations)
    lines.push(`  ${r.from} ${CARDINALITY[r.cardinality]} ${r.to} : "${plain(r.label)}"`);
  return lines.join('\n');
}

/** Deterministic Mermaid source for a (semantically valid) spec. */
export function toMermaid(spec: DiagramSpec): string {
  return spec.kind === 'flowchart'
    ? flowchart(spec)
    : spec.kind === 'sequence'
      ? sequence(spec)
      : er(spec);
}
