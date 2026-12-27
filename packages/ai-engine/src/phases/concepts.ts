import type { Evidence, Signal } from '../intelligence/types';
import { CONCEPTS } from './catalog';

export interface ConceptUse {
  key: string;
  name: string;
  phase: string;
  confidence: number;
  occurrences: number;
  evidence: Evidence[];
  prerequisites: string[];
  /** Prerequisites the repository does not use yet: candidates to teach first. */
  missingPrerequisites: string[];
}

/** Concepts in use: a concept is present when any of its signal kinds was detected. */
export function mapConcepts(signals: Signal[]): ConceptUse[] {
  const byKind = new Map<string, Signal[]>();
  for (const s of signals) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);

  const used = CONCEPTS.flatMap((concept) => {
    const matching = concept.signalKinds.flatMap((k) => byKind.get(k) ?? []);
    if (!matching.length) return [];
    matching.sort((a, b) => b.confidence - a.confidence || b.occurrences - a.occurrences);
    return [
      {
        key: concept.key,
        name: concept.name,
        phase: concept.phase,
        confidence: Math.round(matching[0]!.confidence * 1000) / 1000,
        occurrences: matching.reduce((n, s) => n + s.occurrences, 0),
        evidence: matching.flatMap((s) => s.evidence).slice(0, 5),
        prerequisites: concept.prerequisites,
        missingPrerequisites: [] as string[],
      },
    ];
  });
  const present = new Set(used.map((c) => c.key));
  for (const c of used) c.missingPrerequisites = c.prerequisites.filter((p) => !present.has(p));
  return used;
}
