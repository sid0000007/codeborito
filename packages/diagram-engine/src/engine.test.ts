import { describe, expect, it } from 'vitest';
import { codeMapDiagram } from './fallback';
import { escapeLabel, toMermaid } from './mermaid';
import { parseMermaid } from './parse';
import type { DiagramSpec } from './spec';
import { checkDiagram } from './validate';

const ctx = { refs: new Set(['S1', 'S2']) };
const nasty = 'end "quoted" [x] {y} <b>z</b> | a; b: c # %% graph';

const flow: DiagramSpec = {
  kind: 'flowchart',
  direction: 'LR',
  nodes: [
    { id: 'end', label: nasty, shape: 'round', ref: 'S1' },
    { id: 'api', label: 'API (Express)', shape: 'box', ref: null },
    { id: 'db', label: 'Postgres', shape: 'database', ref: 'S2' },
    { id: 'q', label: 'Valid?', shape: 'decision', ref: null },
    { id: 'jobs', label: 'Queue', shape: 'queue', ref: null },
    { id: 'gh', label: 'GitHub', shape: 'external', ref: null },
  ],
  edges: [
    { from: 'end', to: 'api', label: nasty.slice(0, 40), style: 'solid' },
    { from: 'api', to: 'q', label: null, style: 'solid' },
    { from: 'q', to: 'db', label: 'yes', style: 'solid' },
    { from: 'api', to: 'jobs', label: 'enqueue', style: 'dashed' },
    { from: 'gh', to: 'api', label: null, style: 'dashed' },
  ],
  groups: [{ id: 'server', label: 'Server "side"', nodes: ['api', 'q'] }],
};
const seq: DiagramSpec = {
  kind: 'sequence',
  participants: [
    { id: 'user', label: 'User', type: 'actor', ref: null },
    { id: 'end', label: nasty, type: 'participant', ref: 'S1' },
    { id: 'db', label: 'DB', type: 'database', ref: null },
  ],
  steps: [
    { from: 'user', to: 'end', label: nasty, kind: 'call' },
    { from: 'end', to: 'db', label: 'insert', kind: 'async' },
    { from: 'end', to: 'user', label: '201 Created', kind: 'reply' },
  ],
};
const er: DiagramSpec = {
  kind: 'er',
  entities: [
    {
      id: 'users',
      fields: [
        { name: 'id', type: 'uuid', key: 'PK' },
        { name: 'email', type: 'text', key: 'UK' },
      ],
      ref: 'S2',
    },
    {
      id: 'todos',
      fields: [
        { name: 'user_id', type: 'uuid', key: 'FK' },
        { name: 'done', type: 'boolean', key: null },
      ],
      ref: null,
    },
    { id: 'tags', fields: [], ref: null },
  ],
  relations: [
    { from: 'users', to: 'todos', cardinality: 'one-to-many', label: nasty.slice(0, 30) },
    { from: 'todos', to: 'tags', cardinality: 'many-to-many', label: 'tagged' },
    { from: 'users', to: 'users', cardinality: 'one-to-one', label: 'invited by' },
  ],
};

describe('toMermaid', () => {
  it.each([flow, seq, er])(
    'produces source Mermaid accepts ($kind), even with hostile labels',
    async (spec) => {
      const source = toMermaid(spec);
      expect(await parseMermaid(source)).toMatchObject({ ok: true });
      expect(source).not.toContain('<b>');
    },
  );

  it('is deterministic', () => {
    expect(toMermaid(flow)).toBe(toMermaid(structuredClone(flow)));
  });

  it('escapes labels', () => {
    expect(escapeLabel('a "b"\n<c> [d]')).toBe('a #quot;b#quot; c d');
  });
});

describe('parseMermaid', () => {
  it('reports syntax errors', async () => {
    const result = await parseMermaid('flowchart LR\n  a --> ');
    expect(result.ok).toBe(false);
  });
});

describe('checkDiagram', () => {
  const answer = (diagram: DiagramSpec) => ({
    title: 'Request flow',
    caption: 'How a request moves.',
    diagram,
  });

  it('accepts a coherent diagram', () => {
    expect(checkDiagram(answer(flow), ctx)).toMatchObject({ ok: true });
  });

  it('rejects dangling edges, duplicate ids, unknown refs and bad groups', () => {
    const broken: DiagramSpec = {
      ...flow,
      nodes: [...flow.nodes, { id: 'api', label: 'dup', shape: 'box', ref: 'S9' }],
      edges: [...flow.edges, { from: 'api', to: 'ghost', label: null, style: 'solid' }],
      groups: [...flow.groups, { id: 'other', label: 'x', nodes: ['api', 'nope'] }],
    };
    const result = checkDiagram(answer(broken), ctx);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual(
      expect.arrayContaining([
        'duplicate node id "api"',
        'an edge refers to unknown node "ghost"',
        'group refers to unknown node "nope"',
        'node "api" is in more than one group',
        'unknown source ref "S9"',
      ]),
    );
  });

  it('rejects schema violations with paths', () => {
    const result = checkDiagram({ title: 'x', caption: 'short', diagram: { kind: 'pie' } }, ctx);
    expect(result.ok).toBe(false);
  });

  it('checks sequence and ER endpoints', () => {
    const s = checkDiagram(
      answer({
        ...seq,
        steps: [{ from: 'user', to: 'nobody', label: 'x', kind: 'call' }],
      } as DiagramSpec),
      ctx,
    );
    const e = checkDiagram(
      answer({
        ...er,
        relations: [{ from: 'users', to: 'ghost', cardinality: 'one-to-one', label: 'x' }],
      } as DiagramSpec),
      ctx,
    );
    expect(s.ok || e.ok).toBe(false);
  });
});

describe('codeMapDiagram', () => {
  it('maps lecture sections to cited files and always parses', async () => {
    const answer = codeMapDiagram({
      title: 'HTTP "routing" [basics]',
      sections: [
        { heading: 'Routes', ref: 'S1' },
        { heading: 'Middleware', ref: 'S2' },
        { heading: 'Errors', ref: 'S1' },
        { heading: 'Summary', ref: null },
      ],
      sources: new Map([
        ['S1', { path: 'lib/router/index.js' }],
        ['S2', { path: 'lib/middleware/init.js' }],
      ]),
    });
    expect(checkDiagram(answer, ctx)).toMatchObject({ ok: true });
    expect(await parseMermaid(toMermaid(answer.diagram))).toMatchObject({ ok: true });
    if (answer.diagram.kind !== 'flowchart') throw new Error('expected flowchart');
    expect(answer.diagram.nodes.filter((n) => n.shape === 'database')).toHaveLength(2);
  });

  it('handles a lecture without sections', async () => {
    const answer = codeMapDiagram({ title: 'Empty', sections: [], sources: new Map() });
    expect(await parseMermaid(toMermaid(answer.diagram))).toMatchObject({ ok: true });
  });
});
