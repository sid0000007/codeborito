'use client';

import type { Citation, RepositoryConcepts, RepositoryPhases } from '@app/shared';
import { Check, ChevronDown } from 'lucide-react';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { stepStates } from './stages';

type Detection = NonNullable<RepositoryPhases['detection']>;
type Phase = Detection['phases'][number];

const statusBadge: Record<Phase['status'], { label: string; variant: BadgeVariant }> = {
  current: { label: 'Current', variant: 'accent' },
  established: { label: 'In place', variant: 'success' },
  emerging: { label: 'Emerging', variant: 'info' },
  absent: { label: 'Not yet', variant: 'neutral' },
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

const overline = 'text-xs font-bold tracking-wide uppercase';

function CitationLine({ c }: { c: Citation }) {
  return c.kind === 'code' ? (
    <li className="font-mono text-xs break-all text-zinc-600">
      {c.path}:{c.startLine}
      {c.endLine !== c.startLine ? `–${c.endLine}` : ''}
    </li>
  ) : (
    <li className="text-xs text-zinc-600">
      <span className="font-mono font-semibold text-brand-600">{c.sha.slice(0, 7)}</span>{' '}
      {c.subject}
    </li>
  );
}

function llmNote(d: Detection): string | null {
  if (!d.llm) return 'Decided by rules (no LLM configured).';
  if (d.llm.status === 'accepted')
    return d.rulePhase && d.rulePhase !== d.current?.key
      ? `Chosen by ${d.llm.model ?? 'the LLM'} among the rule engine's candidates (rules alone picked ${d.rulePhase}).`
      : `Confirmed by ${d.llm.model ?? 'the LLM'}, citing the evidence below.`;
  return `Decided by rules; the LLM was ${d.llm.status}${d.llm.reason ? `: ${d.llm.reason}` : ''}.`;
}

/** All phases as a horizontal stepper with an orange "You are here" marker on the current one. */
export function StageStepperCard({ detection }: { detection: Detection }) {
  if (detection.status !== 'succeeded' || detection.phases.length === 0) return null;
  const phases = [...detection.phases].sort((a, b) => a.ordinal - b.ordinal);
  const states = stepStates(detection);
  const done = states.filter((s) => s === 'done').length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your stage</CardTitle>
        <CardDescription>
          {detection.current
            ? `Stage ${states.indexOf('current') + 1} of ${phases.length} · ${done} behind you`
            : `${phases.length} engineering stages, from first commit to production`}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0 sm:px-0">
        <div className="overflow-x-auto px-5 pb-1 sm:px-6">
          <ol aria-label="Engineering stages" className="flex min-w-max lg:min-w-0">
            {phases.map((p, i) => {
              const state = states[i]!;
              const lineIn = i > 0 && state !== 'upcoming';
              const lineOut = i < phases.length - 1 && states[i + 1] !== 'upcoming';
              return (
                <li
                  key={p.key}
                  aria-current={state === 'current' ? 'step' : undefined}
                  className="relative flex w-24 shrink-0 flex-col items-center pt-6 text-center lg:w-auto lg:min-w-20 lg:flex-1"
                >
                  {state === 'current' && (
                    <span className="absolute top-0 text-[11px] font-bold tracking-wide whitespace-nowrap text-accent-600 uppercase">
                      You are here
                    </span>
                  )}
                  {i > 0 && (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-[39px] right-1/2 left-0 h-0.5',
                        lineIn ? 'bg-brand-500' : 'bg-zinc-200',
                      )}
                    />
                  )}
                  {i < phases.length - 1 && (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-[39px] right-0 left-1/2 h-0.5',
                        lineOut ? 'bg-brand-500' : 'bg-zinc-200',
                      )}
                    />
                  )}
                  <span
                    className={cn(
                      'relative z-10 grid size-8 place-items-center rounded-full text-sm font-semibold',
                      state === 'done' && 'bg-brand-500 text-white',
                      state === 'current' && 'bg-accent-700 text-white ring-4 ring-accent-100',
                      state === 'upcoming' && 'border border-zinc-300 bg-white text-zinc-500',
                    )}
                  >
                    {state === 'done' ? (
                      <Check className="size-4" strokeWidth={3} aria-hidden />
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span
                    className={cn(
                      'mt-2 px-1 text-xs leading-4 sm:text-[13px]',
                      state === 'current'
                        ? 'font-semibold text-zinc-900'
                        : state === 'done'
                          ? 'text-zinc-700'
                          : 'text-zinc-500',
                    )}
                  >
                    {p.name}
                  </span>
                  <span className="sr-only">
                    {state === 'done'
                      ? ' (done)'
                      : state === 'current'
                        ? ' (current)'
                        : ' (upcoming)'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}

export function CurrentPhaseCard({ detection }: { detection: Detection }) {
  if (detection.status !== 'succeeded')
    return (
      <Card>
        <CardHeader>
          <p className={cn(overline, 'text-zinc-500')}>Current stage</p>
          <CardTitle>Engineering phase</CardTitle>
          <CardDescription>
            {detection.status === 'running'
              ? 'Detecting the phase of this commit…'
              : `Phase detection failed: ${detection.error ?? 'unknown error'}`}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  return (
    <Card>
      <CardHeader className="gap-2">
        <p className={cn(overline, 'text-accent-600')}>Current stage</p>
        <h2 className="text-2xl leading-8 font-semibold tracking-tight text-zinc-900">
          {detection.current ? detection.current.name : 'No phase yet'}
        </h2>
        {detection.current?.description && (
          <p className="text-[15px] text-zinc-500">{detection.current.description}</p>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        {detection.rationale && (
          <p className="text-[15px] leading-6 text-zinc-700">{detection.rationale}</p>
        )}
        {detection.confidence !== null && (
          <div className="flex items-center gap-3 text-sm">
            <span className="shrink-0 text-zinc-500">Confidence</span>
            <div
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100"
              role="meter"
              aria-label="Confidence"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(detection.confidence * 100)}
            >
              <div
                className="h-full rounded-full bg-brand-500"
                style={{ width: pct(detection.confidence) }}
              />
            </div>
            <span className="w-10 shrink-0 text-right font-semibold text-zinc-900 tabular-nums">
              {pct(detection.confidence)}
            </span>
          </div>
        )}
        {detection.citations.length > 0 && (
          <div>
            <p className={cn(overline, 'mb-2 text-zinc-500')}>Evidence</p>
            <ul className="space-y-1.5 rounded-lg bg-zinc-50 p-3">
              {detection.citations.map((c, i) => (
                <CitationLine key={i} c={c} />
              ))}
            </ul>
          </div>
        )}
        <p className="border-t border-zinc-100 pt-3 text-xs text-zinc-500">{llmNote(detection)}</p>
      </CardContent>
    </Card>
  );
}

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div
      className="flex items-center gap-2 text-xs text-zinc-500"
      title={`${label}: ${pct(value)}`}
    >
      <span className="w-20 shrink-0">{label}</span>
      <div
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
      >
        <div className="h-full rounded-full bg-brand-500" style={{ width: pct(value) }} />
      </div>
      <span className="w-9 shrink-0 text-right tabular-nums">{pct(value)}</span>
    </div>
  );
}

export function PhaseListCard({ detection }: { detection: Detection }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Phases</CardTitle>
        <CardDescription>
          “In code” is how firmly the snapshot shows the concern; “recent work” is its share of
          recent commits, weighted towards the newest.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="divide-y divide-zinc-100">
          {detection.phases.map((p) => (
            <li key={p.key} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <details className="group">
                <summary className="-mx-2 flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-2 text-sm hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 font-semibold text-zinc-900">
                    <span className="text-zinc-400">{p.ordinal}.</span> {p.name}
                  </span>
                  <Badge variant={statusBadge[p.status].variant}>
                    {statusBadge[p.status].label}
                  </Badge>
                  <ChevronDown
                    className="size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180"
                    aria-hidden
                  />
                </summary>
                <div className="mt-2 space-y-2 rounded-lg bg-zinc-50 p-3">
                  <p className="text-xs text-zinc-500">{p.description}</p>
                  <ul className="space-y-1">
                    {p.evidence.map((e) => (
                      <CitationLine key={`${e.path}:${e.startLine}`} c={{ kind: 'code', ...e }} />
                    ))}
                    {p.commits.map((c) => (
                      <CitationLine key={c.sha} c={{ kind: 'commit', ...c }} />
                    ))}
                  </ul>
                </div>
              </details>
              <Meter label="In code" value={p.established} />
              <Meter label="Recent work" value={p.activity} />
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/** Phases × weeks heatmap: one hue (brand), stronger = more of that week's commit work. */
export function PhaseTimelineCard({ detection }: { detection: Detection }) {
  const weeks = detection.timeline.slice(-16);
  if (!weeks.length) return null;
  const max = Math.max(...weeks.flatMap((w) => Object.values(w.phases)), 0.001);
  const fmt = (week: string) =>
    new Date(`${week}T00:00:00Z`).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Timeline</CardTitle>
        <CardDescription>
          Where commit work went each week (last {weeks.length} weeks with commits). Darker means
          more work.
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0 sm:px-0">
        <div className="overflow-x-auto px-5 sm:px-6">
          <table className="border-separate border-spacing-1 text-xs">
            <caption className="sr-only">Commit work per phase and week</caption>
            <thead>
              <tr>
                <th scope="col" className="sr-only">
                  Phase
                </th>
                {weeks.map((w, i) => (
                  <th
                    key={w.week}
                    scope="col"
                    className="h-6 align-bottom font-normal whitespace-nowrap text-zinc-500"
                  >
                    {/* Every other label keeps the header readable; all weeks stay in aria. */}
                    <span
                      aria-hidden
                      className={cn('block w-6 text-left text-[10px]', i % 2 && 'invisible')}
                    >
                      {fmt(w.week)}
                    </span>
                    <span className="sr-only">{fmt(w.week)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detection.phases.map((p) => (
                <tr key={p.key}>
                  <th
                    scope="row"
                    className="pr-2 text-left font-normal whitespace-nowrap text-zinc-600"
                  >
                    {p.name}
                  </th>
                  {weeks.map((w) => {
                    const v = w.phases[p.key] ?? 0;
                    const label = `${p.name}, week of ${fmt(w.week)}: ${v.toFixed(1)} of ${w.commits} commits`;
                    return (
                      <td key={w.week} className="p-0">
                        <div
                          className="size-6 rounded-md bg-zinc-100"
                          style={
                            v
                              ? {
                                  backgroundColor: `color-mix(in srgb, var(--color-brand-500) ${Math.round(
                                    (0.15 + 0.85 * (v / max)) * 100,
                                  )}%, transparent)`,
                                }
                              : undefined
                          }
                          title={label}
                          aria-label={label}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex items-center gap-1.5 px-5 text-[11px] text-zinc-500 sm:px-6">
          <span>Less</span>
          {[0, 0.25, 0.5, 0.75, 1].map((step) => (
            <span
              key={step}
              aria-hidden
              className="size-3 rounded-sm bg-zinc-100"
              style={
                step
                  ? {
                      backgroundColor: `color-mix(in srgb, var(--color-brand-500) ${Math.round(
                        (0.15 + 0.85 * step) * 100,
                      )}%, transparent)`,
                    }
                  : undefined
              }
            />
          ))}
          <span>More</span>
        </div>
      </CardContent>
    </Card>
  );
}

export function ConceptsCard({ data }: { data: RepositoryConcepts }) {
  const groups = new Map<string, RepositoryConcepts['concepts']>();
  for (const c of data.concepts) groups.set(c.phaseName, [...(groups.get(c.phaseName) ?? []), c]);
  const names = new Map(data.concepts.map((c) => [c.key, c.name]));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Concepts in use</CardTitle>
        <CardDescription>
          {data.concepts.length} concepts this code relies on. Missing prerequisites are worth
          learning first.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {data.concepts.length === 0 && (
          <p className="text-sm text-zinc-500">No concepts detected yet.</p>
        )}
        {[...groups].map(([phase, items]) => (
          <div key={phase}>
            <p className={cn(overline, 'mb-1 text-zinc-500')}>{phase}</p>
            <ul className="space-y-0.5 text-sm">
              {items.map((c) => (
                <li key={c.key}>
                  <details className="group">
                    <summary className="-mx-2 flex min-h-10 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-2 py-1.5 hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">
                      <span className="font-medium text-zinc-900">{c.name}</span>
                      <span className="text-xs text-zinc-500">
                        {c.occurrences}× · {pct(c.confidence)}
                      </span>
                      {c.missingPrerequisites.length > 0 && (
                        <Badge variant="warning" className="whitespace-normal">
                          needs {c.missingPrerequisites.map((k) => names.get(k) ?? k).join(', ')}
                        </Badge>
                      )}
                      <ChevronDown
                        className="ml-auto size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180"
                        aria-hidden
                      />
                    </summary>
                    <div className="mt-1 mb-2 space-y-2 rounded-lg bg-zinc-50 p-3">
                      <p className="text-xs text-zinc-500">{c.description}</p>
                      <ul className="space-y-1">
                        {c.evidence.map((e) => (
                          <CitationLine
                            key={`${e.path}:${e.startLine}`}
                            c={{ kind: 'code', ...e }}
                          />
                        ))}
                      </ul>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
