'use client';

import type { Citation, RepositoryConcepts, RepositoryPhases } from '@app/shared';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type Detection = NonNullable<RepositoryPhases['detection']>;
type Phase = Detection['phases'][number];

const statusBadge: Record<Phase['status'], { label: string; variant: BadgeVariant }> = {
  current: { label: 'Current', variant: 'info' },
  established: { label: 'In place', variant: 'success' },
  emerging: { label: 'Emerging', variant: 'neutral' },
  absent: { label: 'Not yet', variant: 'neutral' },
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

function CitationLine({ c }: { c: Citation }) {
  return c.kind === 'code' ? (
    <li className="font-mono text-xs text-zinc-600">
      {c.path}:{c.startLine}
      {c.endLine !== c.startLine ? `–${c.endLine}` : ''}
    </li>
  ) : (
    <li className="text-xs text-zinc-600">
      <span className="font-mono text-zinc-500">{c.sha.slice(0, 7)}</span> {c.subject}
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

export function CurrentPhaseCard({ detection }: { detection: Detection }) {
  if (detection.status !== 'succeeded')
    return (
      <Card>
        <CardHeader>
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
      <CardHeader>
        <CardTitle>
          {detection.current ? `Current phase: ${detection.current.name}` : 'No phase yet'}
        </CardTitle>
        <CardDescription>
          {detection.current?.description}
          {detection.confidence !== null && ` · confidence ${pct(detection.confidence)}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {detection.rationale && <p>{detection.rationale}</p>}
        {detection.citations.length > 0 && (
          <div>
            <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">
              Evidence
            </p>
            <ul className="space-y-0.5">
              {detection.citations.map((c, i) => (
                <CitationLine key={i} c={c} />
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-zinc-500">{llmNote(detection)}</p>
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
        className="h-1.5 flex-1 rounded-full bg-zinc-100"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
      >
        <div className="h-full rounded-full bg-zinc-700" style={{ width: pct(value) }} />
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
        <ol className="space-y-4">
          {detection.phases.map((p) => (
            <li key={p.key} className="space-y-1">
              <details>
                <summary className="flex cursor-pointer items-center gap-2 text-sm">
                  <span className="font-medium">
                    {p.ordinal}. {p.name}
                  </span>
                  <Badge variant={statusBadge[p.status].variant}>
                    {statusBadge[p.status].label}
                  </Badge>
                </summary>
                <div className="mt-2 ml-4 space-y-1">
                  <p className="text-xs text-zinc-500">{p.description}</p>
                  <ul className="space-y-0.5">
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

/** Phases × weeks heatmap: one hue, darker = more of that week's commit work. */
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
      <CardContent className="overflow-x-auto">
        <table className="text-xs">
          <caption className="sr-only">Commit work per phase and week</caption>
          <thead>
            <tr>
              <th scope="col" className="sr-only">
                Phase
              </th>
              {weeks.map((w) => (
                <th key={w.week} scope="col" className="px-0.5 pb-1 font-normal text-zinc-500">
                  <span className="block w-6 origin-bottom-left -rotate-45 whitespace-nowrap">
                    {fmt(w.week)}
                  </span>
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
                    <td key={w.week} className="p-px">
                      <div
                        className="h-5 w-6 rounded-sm ring-1 ring-zinc-100 ring-inset"
                        style={{
                          backgroundColor: v
                            ? `rgb(39 39 42 / ${0.12 + 0.88 * (v / max)})`
                            : undefined,
                        }}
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
      <CardContent className="space-y-4">
        {data.concepts.length === 0 && (
          <p className="text-sm text-zinc-500">No concepts detected yet.</p>
        )}
        {[...groups].map(([phase, items]) => (
          <div key={phase}>
            <p className="mb-1 text-sm font-semibold">{phase}</p>
            <ul className="space-y-1 text-sm">
              {items.map((c) => (
                <li key={c.key}>
                  <details>
                    <summary className="cursor-pointer">
                      {c.name}{' '}
                      <span className="text-xs text-zinc-500">
                        · {c.occurrences}× · {pct(c.confidence)}
                      </span>
                      {c.missingPrerequisites.length > 0 && (
                        <Badge variant="warning" className="ml-2">
                          needs {c.missingPrerequisites.map((k) => names.get(k) ?? k).join(', ')}
                        </Badge>
                      )}
                    </summary>
                    <p className="mt-1 ml-4 text-xs text-zinc-500">{c.description}</p>
                    <ul className="mt-1 ml-4">
                      {c.evidence.map((e) => (
                        <CitationLine key={`${e.path}:${e.startLine}`} c={{ kind: 'code', ...e }} />
                      ))}
                    </ul>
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
