'use client';

import type { DiagramDto, JobRunDto } from '@app/shared';
import { FileCode, Workflow } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
import { lineRange } from '@/features/lessons/format';
import { CardIconTitle } from '@/features/lessons/section-heading';
import { MermaidDiagram } from './mermaid-diagram';

/** Whether the section renders anything: diagrams, or a job drawing them / that failed to. */
export const diagramsVisible = (diagrams: DiagramDto[], job: JobRunDto | null) =>
  diagrams.length > 0 || (job !== null && (isJobActive(job) || job.status === 'failed'));

export function DiagramsSection({
  diagrams,
  job,
}: {
  diagrams: DiagramDto[];
  job: JobRunDto | null;
}) {
  if (!diagramsVisible(diagrams, job)) return null;

  if (diagrams.length === 0)
    return (
      <section id="diagrams" className="scroll-mt-24">
        <div
          className="space-y-3 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-4 text-sm text-zinc-600 sm:p-5"
          aria-live="polite"
        >
          <p className="flex items-center gap-2">
            <Workflow className="size-[18px] shrink-0 text-brand-500" aria-hidden />
            {job && isJobActive(job)
              ? `Drawing diagrams${job.message ? ` · ${job.message}` : '…'}`
              : 'Diagrams could not be generated.'}
          </p>
          {job && <JobProgressBar job={job} />}
        </div>
      </section>
    );

  return (
    <section id="diagrams" className="scroll-mt-24 space-y-6">
      {diagrams.map((diagram) => (
        <Card key={diagram.id}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardIconTitle icon={<Workflow />}>{diagram.title}</CardIconTitle>
              <Badge variant="neutral">
                {diagram.method === 'llm' ? 'Generated from the lecture' : 'Code map'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-zinc-700">
            <div className="rounded-lg bg-zinc-50 p-3 sm:p-4">
              <MermaidDiagram source={diagram.mermaid} title={diagram.title} />
            </div>
            {diagram.caption && (
              <p className="text-[15px] leading-6 text-zinc-600">{diagram.caption}</p>
            )}
            {diagram.refs.length > 0 && <RefList refs={diagram.refs} />}
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

/** Code locations a diagram or simulation points at. */
export function RefList({
  refs,
}: {
  refs: { label: string; path: string; startLine: number; endLine: number }[];
}) {
  return (
    <ul className="space-y-1.5 border-t border-zinc-200 pt-3">
      {refs.map((ref, i) => (
        <li
          key={`${ref.label}:${ref.path}:${ref.startLine}:${ref.endLine}:${i}`}
          className="flex items-start gap-2 text-[13px] leading-5"
        >
          <FileCode className="mt-0.5 size-3.5 shrink-0 text-brand-500" aria-hidden />
          <span className="min-w-0">
            <span className="font-semibold text-zinc-800">{ref.label}</span>
            <span className="text-zinc-400"> — </span>
            <span className="font-mono text-xs break-all text-zinc-600">
              {ref.path}:{lineRange(ref.startLine, ref.endLine)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
