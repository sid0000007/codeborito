import type { Evidence, Signal } from '../intelligence/types';
import { PHASES, phasesForKind, type PhaseDefinition } from './catalog';

/** Bump when scoring changes; stored per detection so results stay reproducible. */
export const PHASE_DETECTOR_VERSION = 1;

export interface CommitInput {
  sha: string;
  authoredAt: Date;
  subject: string;
  files: string[];
}

export interface PhaseInput {
  signals: Signal[];
  /** Signal kinds per file, from the analysis run. */
  fileKinds: Record<string, string[]>;
  /** Recent commits, any order. */
  commits: CommitInput[];
}

export type PhaseStatus = 'current' | 'established' | 'emerging' | 'absent';

export interface PhaseScore {
  key: string;
  name: string;
  ordinal: number;
  /** 0..1: how firmly the snapshot shows this concern (signal coverage and confidence). */
  established: number;
  /** 0..1: share of recent, recency-weighted commit work that went into this phase. */
  activity: number;
  status: PhaseStatus;
  evidence: Evidence[];
  /** Most recent commits that worked on this phase. */
  commits: { sha: string; subject: string }[];
}

export interface TimelineWeek {
  /** Monday of the ISO week, YYYY-MM-DD (UTC). */
  week: string;
  commits: number;
  /** Commit weight per phase key in this week (sums to the number of mapped commits). */
  phases: Record<string, number>;
  dominant: string | null;
}

export interface RuleDetection {
  detectorVersion: number;
  /** The phase recent work concentrates on (null for a repository with no usable history). */
  currentPhase: string | null;
  confidence: number;
  /** Top activity share minus the runner-up's; small margins are ambiguous. */
  margin: number;
  phases: PhaseScore[];
  timeline: TimelineWeek[];
  /** Commits used for scoring and how they mapped to phases, newest first. */
  mappedCommits: {
    sha: string;
    subject: string;
    authoredAt: Date;
    files: string[];
    phases: Record<string, number>;
  }[];
  rationale: string;
}

const ESTABLISHED_THRESHOLD = 0.5;
const RECENT_COMMITS = 50;
const HALF_LIFE_DAYS = 14;
const SUBJECT_WEIGHT = 0.5;
const DAY_MS = 86_400_000;

const TESTING = PHASES.find((p) => p.key === 'testing')!;
const FOUNDATION = PHASES.find((p) => p.key === 'foundation')!;

/** Kinds most files have in passing; they say what a file is about only when nothing else does. */
const INCIDENTAL_KINDS = new Set(['config.env', 'errors.custom', 'docs.readme']);

/** Merges and dependency upgrades say little about what the team is building. */
const NOISE_SUBJECT =
  /^(merge (pull request|branch|remote-tracking)|revert "|(chore|build|fix)?\(?deps?(-dev)?\)?:)|\b(bump|dependabot|renovate)\b/i;

/** Phase weights of one changed path: tests and docs are attributed to their own phase only. */
export function phasesForPath(path: string, fileKinds: Record<string, string[]>): string[] {
  if (TESTING.pathPatterns.some((re) => re.test(path))) return ['testing'];
  if (/\.(md|mdx|rst|txt)$/i.test(path)) return ['foundation'];
  const out = new Set<string>();
  const kinds = fileKinds[path] ?? [];
  const primary = kinds.filter((k) => !INCIDENTAL_KINDS.has(k));
  for (const kind of primary.length ? primary : kinds)
    for (const p of phasesForKind(kind)) out.add(p);
  for (const phase of PHASES)
    if (phase !== FOUNDATION && phase.pathPatterns.some((re) => re.test(path))) out.add(phase.key);
  if (!out.size && FOUNDATION.pathPatterns.some((re) => re.test(path))) out.add('foundation');
  return [...out];
}

/**
 * How one commit's work divides between phases. Each mapped file splits one unit between its
 * phases; the total is normalised to 1, and a subject that names a phase adds a bonus to it.
 */
export function commitPhases(
  commit: Pick<CommitInput, 'subject' | 'files'>,
  fileKinds: Record<string, string[]>,
): Record<string, number> {
  const weights: Record<string, number> = {};
  let mappedFiles = 0;
  for (const path of commit.files) {
    const phases = phasesForPath(path, fileKinds);
    if (!phases.length) continue;
    mappedFiles++;
    for (const p of phases) weights[p] = (weights[p] ?? 0) + 1 / phases.length;
  }
  if (mappedFiles) for (const p in weights) weights[p] = weights[p]! / mappedFiles;
  const named = PHASES.filter((p) => p.subjectPattern.test(commit.subject)).map((p) => p.key);
  for (const p of named) weights[p] = (weights[p] ?? 0) + SUBJECT_WEIGHT / named.length;
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  if (!total) return {};
  const out: Record<string, number> = {};
  for (const p of Object.keys(weights).sort()) out[p] = round(weights[p]! / total);
  return out;
}

function establishedScore(phase: PhaseDefinition, signals: Signal[]) {
  const matching = signals.filter((s) => phasesForKind(s.kind).includes(phase.key));
  // Noisy-OR: each signal independently "proves" the phase with 60% of its confidence.
  const score = 1 - matching.reduce((acc, s) => acc * (1 - 0.6 * s.confidence), 1);
  const evidence = matching
    .sort((a, b) => b.confidence - a.confidence || b.occurrences - a.occurrences)
    .flatMap((s) => s.evidence.slice(0, 2))
    .slice(0, 6);
  return { score, evidence };
}

export function weekOf(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Deterministic phase scoring from snapshot signals and commit history. */
export function detectPhases(input: PhaseInput): RuleDetection {
  const commits = [...input.commits]
    .filter((c) => !NOISE_SUBJECT.test(c.subject))
    .sort((a, b) => b.authoredAt.getTime() - a.authoredAt.getTime() || a.sha.localeCompare(b.sha));
  const mapped = commits.map((c) => ({
    sha: c.sha,
    subject: c.subject,
    authoredAt: c.authoredAt,
    files: c.files.slice(0, 5),
    phases: commitPhases(c, input.fileKinds),
  }));

  // Activity: recency-weighted share of the most recent commits.
  const newest = mapped[0]?.authoredAt.getTime() ?? 0;
  const activityRaw: Record<string, number> = {};
  const recentByPhase: Record<string, { sha: string; subject: string }[]> = {};
  for (const c of mapped.slice(0, RECENT_COMMITS)) {
    const decay = 0.5 ** ((newest - c.authoredAt.getTime()) / DAY_MS / HALF_LIFE_DAYS);
    for (const [p, w] of Object.entries(c.phases)) {
      activityRaw[p] = (activityRaw[p] ?? 0) + w * decay;
      const list = (recentByPhase[p] ??= []);
      if (list.length < 5 && w >= 0.25) list.push({ sha: c.sha, subject: c.subject });
    }
  }
  const activityTotal = Object.values(activityRaw).reduce((a, b) => a + b, 0);

  const phases: PhaseScore[] = PHASES.map((phase) => {
    const { score, evidence } = establishedScore(phase, input.signals);
    return {
      key: phase.key,
      name: phase.name,
      ordinal: phase.ordinal,
      established: round(score),
      activity: activityTotal ? round((activityRaw[phase.key] ?? 0) / activityTotal) : 0,
      status: 'absent' as PhaseStatus,
      evidence,
      commits: recentByPhase[phase.key] ?? [],
    };
  });

  const byActivity = [...phases].sort((a, b) => b.activity - a.activity || a.ordinal - b.ordinal);
  let current: PhaseScore | null = null;
  let confidence = 0;
  let margin = 0;
  if (activityTotal > 0) {
    current = byActivity[0]!;
    margin = round(current.activity - (byActivity[1]?.activity ?? 0));
    // Confidence grows with the winner's share and its lead, and with how much history exists.
    const history = Math.min(1, mapped.length / 10);
    confidence = round(
      Math.min(
        0.95,
        (0.5 * current.activity + 0.5 * Math.min(1, margin * 2)) * (0.6 + 0.4 * history),
      ),
    );
  } else {
    // No usable history: the most advanced concern the snapshot already shows.
    const established = phases.filter((p) => p.established >= ESTABLISHED_THRESHOLD);
    current = established.at(-1) ?? null;
    confidence = current ? round(Math.min(0.5, current.established * 0.5)) : 0;
  }
  for (const p of phases)
    p.status =
      p === current
        ? 'current'
        : p.established >= ESTABLISHED_THRESHOLD
          ? 'established'
          : p.established > 0 || p.activity > 0
            ? 'emerging'
            : 'absent';

  // Timeline over the full history (oldest week first).
  const weeks = new Map<string, TimelineWeek>();
  for (const c of mapped) {
    const key = weekOf(c.authoredAt);
    const week = weeks.get(key) ?? { week: key, commits: 0, phases: {}, dominant: null };
    week.commits++;
    for (const [p, w] of Object.entries(c.phases))
      week.phases[p] = round((week.phases[p] ?? 0) + w);
    weeks.set(key, week);
  }
  const timeline = [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week));
  for (const w of timeline) {
    const top = Object.entries(w.phases).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    w.dominant = top?.[0] ?? null;
  }

  return {
    detectorVersion: PHASE_DETECTOR_VERSION,
    currentPhase: current?.key ?? null,
    confidence,
    margin,
    phases,
    timeline,
    mappedCommits: mapped,
    rationale: ruleRationale(current, phases, mapped.length, activityTotal > 0),
  };
}

function ruleRationale(
  current: PhaseScore | null,
  phases: PhaseScore[],
  commitCount: number,
  fromHistory: boolean,
): string {
  if (!current) return 'Not enough code or history to place this repository in a phase yet.';
  const established = phases
    .filter((p) => p.status === 'established')
    .map((p) => p.name.toLowerCase());
  const base = fromHistory
    ? `${Math.round(current.activity * 100)}% of recent commit work (of ${commitCount} commits) went into ${current.name.toLowerCase()}` +
      (current.commits[0] ? `, most recently "${current.commits[0].subject}".` : '.')
    : `No commit history is available; ${current.name.toLowerCase()} is the most advanced concern the code already shows.`;
  return established.length ? `${base} Already in place: ${established.join(', ')}.` : base;
}
