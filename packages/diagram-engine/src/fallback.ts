import type { DiagramAnswer, FlowchartSpec } from './spec';

export interface CodeMapInput {
  title: string;
  /** Lecture sections, in order, with the source ref each one cites. */
  sections: { heading: string; ref: string | null }[];
  /** Sources by ref id (S1..). */
  sources: Map<string, { path: string }>;
}

const short = (path: string) => {
  const parts = path.split('/');
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path;
};

/**
 * The deterministic diagram used when the LLM is unavailable or its diagrams fail validation:
 * a map from the lecture's sections to the files they cite.
 */
export function codeMapDiagram(input: CodeMapInput): DiagramAnswer {
  const nodes: FlowchartSpec['nodes'] = [
    { id: 'topic', label: input.title.slice(0, 80), shape: 'round', ref: null },
  ];
  const edges: FlowchartSpec['edges'] = [];
  const fileNode = new Map<string, string>();
  input.sections.slice(0, 7).forEach((section, i) => {
    const id = `sec${i + 1}`;
    nodes.push({
      id,
      label: section.heading.slice(0, 80) || `Part ${i + 1}`,
      shape: 'box',
      ref: null,
    });
    edges.push({ from: 'topic', to: id, label: null, style: 'solid' });
    const source = section.ref ? input.sources.get(section.ref) : undefined;
    if (!section.ref || !source) return;
    let file = fileNode.get(source.path);
    if (!file) {
      file = `file${fileNode.size + 1}`;
      fileNode.set(source.path, file);
      nodes.push({ id: file, label: short(source.path), shape: 'database', ref: section.ref });
    }
    edges.push({ from: id, to: file, label: 'shown in', style: 'dashed' });
  });
  if (nodes.length < 2) nodes.push({ id: 'empty', label: 'No sections', shape: 'box', ref: null });
  if (!edges.length) edges.push({ from: 'topic', to: nodes[1]!.id, label: null, style: 'solid' });
  const files = [...fileNode.values()];
  return {
    title: `Where “${input.title.slice(0, 60)}” lives in the code`,
    caption: 'Each part of the lecture and the file it shows. Dashed arrows lead to the code.',
    diagram: {
      kind: 'flowchart',
      direction: 'LR',
      nodes,
      edges,
      groups: files.length ? [{ id: 'code', label: 'Your repository', nodes: files }] : [],
    },
  };
}
