import type { Evidence, Signal } from '../types';

/** One observation in one file, before aggregation. */
export interface RawSignal {
  kind: string;
  key: string;
  /** 0.9 for structural (AST/file) evidence, 0.7 for an import alone. */
  strength: number;
  evidence: Evidence;
}

export const MAX_SIGNAL_EVIDENCE = 5;

const byLocation = (a: Evidence, b: Evidence) =>
  a.path === b.path ? a.startLine - b.startLine : a.path < b.path ? -1 : 1;

/**
 * Groups observations by (kind, key). Confidence is the strongest observation, raised slightly
 * by repetition. Output order and evidence selection are deterministic.
 */
export function aggregateSignals(raw: readonly RawSignal[]): Signal[] {
  const groups = new Map<string, RawSignal[]>();
  for (const r of raw) {
    const id = `${r.kind}\u0000${r.key}`;
    const group = groups.get(id);
    if (group) group.push(r);
    else groups.set(id, [r]);
  }
  const signals: Signal[] = [];
  for (const group of groups.values()) {
    const unique = new Map<string, RawSignal>();
    for (const r of group) {
      const id = `${r.evidence.path}:${r.evidence.startLine}`;
      const prev = unique.get(id);
      if (!prev || prev.strength < r.strength) unique.set(id, r);
    }
    const all = [...unique.values()];
    const strongest = Math.max(...all.map((r) => r.strength));
    const confidence = Math.min(0.99, strongest + 0.02 * (all.length - 1));
    signals.push({
      kind: group[0]!.kind,
      key: group[0]!.key,
      occurrences: all.length,
      confidence: Math.round(confidence * 100) / 100,
      evidence: all
        .map((r) => r.evidence)
        .sort(byLocation)
        .slice(0, MAX_SIGNAL_EVIDENCE),
    });
  }
  return signals.sort((a, b) =>
    a.kind === b.kind ? a.key.localeCompare(b.key) : a.kind.localeCompare(b.kind),
  );
}
