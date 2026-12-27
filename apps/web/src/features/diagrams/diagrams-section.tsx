'use client';

import type { DiagramDto, JobRunDto } from '@app/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
import { lineRange } from '@/features/lessons/format';
import { MermaidDiagram } from './mermaid-diagram';

export function DiagramsSection({
  diagrams,
  job,
}: {
  diagrams: DiagramDto[];
  job: JobRunDto | null;
}) {
  if (diagrams.length === 0) {
    if (job && isJobActive(job))
      return (
        <div className="space-y-2 text-sm text-zinc-500">
          <p>Drawing diagrams{job.message ? ` · ${job.message}` : '…'}</p>
          <JobProgressBar job={job} />
        </div>
      );
    if (job?.status === 'failed')
      return <p className="text-sm text-zinc-500">Diagrams could not be generated.</p>;
    return null;
  }

  return diagrams.map((diagram) => (
    <Card key={diagram.id}>
      <CardHeader>
        <CardTitle>{diagram.title}</CardTitle>
        <CardDescription>
          {diagram.method === 'llm' ? 'Generated from the lecture' : 'Code map'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-zinc-800">
        <MermaidDiagram source={diagram.mermaid} title={diagram.title} />
        {diagram.caption && <p className="text-zinc-600">{diagram.caption}</p>}
        {diagram.refs.length > 0 && (
          <ul className="space-y-1 font-mono text-xs text-zinc-600">
            {diagram.refs.map((ref) => (
              <li
                key={`${ref.label}:${ref.path}:${ref.startLine}:${ref.endLine}`}
                className="break-all"
              >
                {ref.label} — {ref.path}:{lineRange(ref.startLine, ref.endLine)}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  ));
}
