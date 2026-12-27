import { CONCEPTS, phaseByKey } from '../phases/catalog';

export interface PlannedLesson {
  conceptKey: string;
  phaseKey: string;
  ordinal: number;
  reason: string;
}

const catalogIndex = new Map(CONCEPTS.map((c, i) => [c.key, i]));
const byKey = new Map(CONCEPTS.map((c) => [c.key, c]));

/**
 * Orders lessons for the concepts a repository uses: concepts of the phase being worked on
 * first, then by phase order. A concept's prerequisites (when the repository uses them) always
 * come before it, pulled forward to where the dependent concept would be.
 */
export function planLessons(conceptKeys: string[], currentPhase: string | null): PlannedLesson[] {
  const present = new Set(conceptKeys.filter((k) => byKey.has(k)));
  const own = (key: string) => {
    const c = byKey.get(key)!;
    return (
      (c.phase === currentPhase ? 0 : 1) * 1e6 +
      phaseByKey.get(c.phase)!.ordinal * 1e3 +
      catalogIndex.get(key)!
    );
  };
  const prereqs = (key: string) => byKey.get(key)!.prerequisites.filter((p) => present.has(p));

  // Effective priority: the best of a concept's own and that of anything depending on it.
  const effective = new Map<string, { priority: number; pulledBy: string | null }>();
  for (const key of present) effective.set(key, { priority: own(key), pulledBy: null });
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of present)
      for (const p of prereqs(key)) {
        const mine = effective.get(key)!;
        const theirs = effective.get(p)!;
        if (mine.priority < theirs.priority) {
          effective.set(p, { priority: mine.priority, pulledBy: mine.pulledBy ?? key });
          changed = true;
        }
      }
  }

  const placed: string[] = [];
  const remaining = new Set(present);
  while (remaining.size) {
    const ready = [...remaining].filter((k) => prereqs(k).every((p) => !remaining.has(p)));
    const next = ready.sort(
      (a, b) => effective.get(a)!.priority - effective.get(b)!.priority || own(a) - own(b),
    )[0]!;
    placed.push(next);
    remaining.delete(next);
  }

  return placed.map((key, i) => {
    const concept = byKey.get(key)!;
    const pulledBy = effective.get(key)!.pulledBy;
    const phase = phaseByKey.get(concept.phase)!;
    const reason = pulledBy
      ? `Comes before ${byKey.get(pulledBy)!.name}, which builds on it.`
      : concept.phase === currentPhase
        ? `Your recent work is in ${phase.name.toLowerCase()}.`
        : `Used in your code (${phase.name.toLowerCase()}).`;
    return { conceptKey: key, phaseKey: concept.phase, ordinal: i + 1, reason };
  });
}
