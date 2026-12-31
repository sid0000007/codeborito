'use client';

import type { RepositoryAnalysis } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, jobKindLabel } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { LessonsCard } from '@/features/lessons/lessons-card';
import { localizedMessage } from '@/features/local/mode';
import { useErrorText, useLocalMode } from '@/features/local/use-local-mode';
import {
  ConceptsCard,
  CurrentPhaseCard,
  PhaseListCard,
  PhaseTimelineCard,
} from '@/features/phases/phase-view';

type Analysis = NonNullable<RepositoryAnalysis['analysis']>;

const SIGNAL_GROUPS: Record<string, string> = {
  http: 'HTTP & APIs',
  db: 'Data layer',
  auth: 'Authentication',
  security: 'Security',
  jobs: 'Background jobs',
  cache: 'Caching',
  realtime: 'Realtime',
  testing: 'Testing',
  validation: 'Validation',
  config: 'Configuration',
  ui: 'User interface',
  infra: 'Infrastructure',
  ci: 'CI/CD',
  observability: 'Observability',
  errors: 'Error handling',
  architecture: 'Architecture',
  ai: 'AI',
  docs: 'Documentation',
};

const groupOf = (kind: string) => SIGNAL_GROUPS[kind.split('.')[0]!] ?? 'Other';
function groupBy<T>(items: readonly T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return [...groups];
}

const formatBytes = (bytes: number) =>
  bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

export default function RepositoryPage() {
  const { id } = useParams<{ id: string }>();
  const stream = useJobEvents();
  const errorText = useErrorText();
  const mode = useLocalMode();
  const cache = useQueryClient();
  const analysis = useQuery({
    queryKey: learningKeys.analysis(id),
    queryFn: ({ signal }) => learningApi.analysis(id, signal),
  });
  const phases = useQuery({
    queryKey: learningKeys.phases(id),
    queryFn: ({ signal }) => learningApi.phases(id, signal),
  });
  const concepts = useQuery({
    queryKey: learningKeys.concepts(id),
    queryFn: ({ signal }) => learningApi.concepts(id, signal),
  });
  const jobs = useQuery({
    queryKey: learningKeys.jobs(id),
    queryFn: ({ signal }) => learningApi.jobs(id, signal),
  });
  const sync = useMutation({
    mutationFn: () => learningApi.sync(id),
    onSuccess: () => cache.invalidateQueries({ queryKey: ['jobs'] }),
  });
  const retry = useMutation({
    mutationFn: learningApi.retry,
    onSuccess: () => cache.invalidateQueries({ queryKey: ['jobs'] }),
  });

  if (analysis.isPending) return <LoadingState label="Loading analysis" />;
  if (analysis.error)
    return (
      <ErrorState
        title="Analysis unavailable"
        message={errorText(analysis.error)}
        onRetry={() => void analysis.refetch()}
      />
    );
  const { repository, snapshot, analysis: result, recentCommits } = analysis.data;

  return (
    <>
      <PageHeader
        title={repository.fullName}
        description={
          snapshot
            ? `Snapshot ${snapshot.commitSha.slice(0, 7)} of ${repository.defaultBranch} · ${snapshot.fileCount} files · ${formatBytes(snapshot.totalBytes)}`
            : `Not synced yet · ${repository.defaultBranch}`
        }
        actions={
          <div className="flex items-center gap-3">
            <Badge variant={stream === 'live' ? 'success' : 'neutral'}>
              {stream === 'live' ? 'Live updates' : 'Reconnecting'}
            </Badge>
            <Link
              href={`/repositories/${id}/tutor`}
              className="inline-flex h-10 items-center rounded-md border border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-900 hover:bg-zinc-100"
            >
              Ask the tutor
            </Link>
            <Button onClick={() => sync.mutate()} disabled={sync.isPending}>
              Sync now
            </Button>
          </div>
        }
      />
      <p className="mb-6 text-sm">
        <Link href="/repositories" className="underline">
          ← All repositories
        </Link>
      </p>
      {(sync.error || retry.error) && (
        <ErrorState
          className="mb-6"
          title="Request failed"
          message={errorText((sync.error ?? retry.error)!)}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {!result ? (
            <EmptyState
              title={snapshot ? 'Analysis has not finished yet' : 'Waiting for the first sync'}
              description="Progress appears under Jobs. This page refreshes when the job finishes."
            />
          ) : result.status !== 'succeeded' ? (
            <EmptyState
              title={result.status === 'running' ? 'Analysing this commit…' : 'Analysis failed'}
              description="See Jobs for details. A failed job can be retried."
            />
          ) : (
            <>
              {phases.data?.detection && (
                <>
                  <CurrentPhaseCard detection={phases.data.detection} />
                  <PhaseTimelineCard detection={phases.data.detection} />
                  <PhaseListCard detection={phases.data.detection} />
                </>
              )}
              {phases.error && (
                <ErrorState title="Phases unavailable" message={errorText(phases.error)} />
              )}
              <LessonsCard repositoryId={id} />
              {concepts.data && concepts.data.detectionId && <ConceptsCard data={concepts.data} />}
              <AnalysisView analysis={result} />
            </>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Jobs</CardTitle>
              <CardDescription>
                Sync, analysis and phase detection for this repository.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {jobs.isPending ? (
                <LoadingState label="Loading jobs" />
              ) : jobs.error ? (
                <ErrorState message={errorText(jobs.error)} onRetry={() => void jobs.refetch()} />
              ) : jobs.data.length === 0 ? (
                <p className="text-sm text-zinc-500">No jobs yet.</p>
              ) : (
                <ul className="space-y-3">
                  {jobs.data.slice(0, 8).map((job) => (
                    <li key={job.id} className="space-y-1 text-sm">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{jobKindLabel(job.kind)}</span>
                        <JobStatusBadge job={job} />
                        <span className="ml-auto text-xs text-zinc-500">
                          {new Date(job.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <JobProgressBar job={job} />
                      {job.message && job.status !== 'succeeded' && (
                        <p className="text-zinc-500">{job.message}</p>
                      )}
                      {job.status === 'failed' && (
                        <div className="flex items-start gap-2">
                          <p className="flex-1 text-red-700">
                            {job.error && localizedMessage(job.error, mode)}
                          </p>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={retry.isPending}
                            onClick={() => retry.mutate(job.id)}
                          >
                            Retry
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent commits</CardTitle>
            </CardHeader>
            <CardContent>
              {recentCommits.length === 0 ? (
                <p className="text-sm text-zinc-500">No commits recorded yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {recentCommits.map((c) => (
                    <li key={c.sha}>
                      <span className="font-mono text-xs text-zinc-500">{c.sha.slice(0, 7)}</span>{' '}
                      {c.subject}
                      <span className="block text-xs text-zinc-500">
                        {c.authorName} · {new Date(c.authoredAt).toLocaleDateString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function AnalysisView({ analysis }: { analysis: Analysis }) {
  const totalLines = analysis.languages.reduce((sum, l) => sum + l.lines, 0);
  const technologiesByCategory = groupBy(analysis.technologies, (t) => t.category);
  const signalsByGroup = groupBy(analysis.signals, (s) => groupOf(s.kind));
  const skipped = Object.entries(analysis.skipped);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Languages</CardTitle>
          <CardDescription>
            {analysis.analysedFiles} files analysed
            {skipped.length > 0 &&
              ` · skipped: ${skipped.map(([reason, n]) => `${n} ${reason}`).join(', ')}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {analysis.languages.length === 0 && (
            <p className="text-sm text-zinc-500">No source code found.</p>
          )}
          {analysis.languages.map((l) => {
            const share = totalLines ? (l.lines / totalLines) * 100 : 0;
            return (
              <div key={l.language} className="text-sm">
                <div className="flex justify-between">
                  <span>{l.language}</span>
                  <span className="text-zinc-500">
                    {l.files} files · {l.lines.toLocaleString()} lines · {share.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-100">
                  <div className="h-full rounded-full bg-zinc-700" style={{ width: `${share}%` }} />
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Technologies</CardTitle>
          <CardDescription>
            From {analysis.manifests.length} manifest
            {analysis.manifests.length === 1 ? '' : 's'} and project files.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {technologiesByCategory.map(([category, items]) => (
            <div key={category}>
              <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">
                {category}
              </p>
              <div className="flex flex-wrap gap-2">
                {items.map((t) => (
                  <Badge
                    key={t.key}
                    title={t.evidence.map((e) => `${e.path}:${e.startLine}`).join('\n')}
                  >
                    {t.name}
                    {t.version ? ` ${t.version}` : ''}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What the code does</CardTitle>
          <CardDescription>
            Engineering signals found in the code, each with the files and lines that show it.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {signalsByGroup.map(([group, items]) => (
            <div key={group}>
              <p className="mb-1 text-sm font-semibold">{group}</p>
              <ul className="space-y-1 text-sm">
                {items.map((s) => (
                  <li key={`${s.kind}:${s.key}`}>
                    <details>
                      <summary className="cursor-pointer">
                        <span className="font-mono text-xs">{s.kind}</span> · {s.key} ·{' '}
                        {s.occurrences}× ·{' '}
                        <span className="text-zinc-500">{Math.round(s.confidence * 100)}%</span>
                      </summary>
                      <ul className="mt-1 ml-4 font-mono text-xs text-zinc-600">
                        {s.evidence.map((e) => (
                          <li key={`${e.path}:${e.startLine}`}>
                            {e.path}:{e.startLine}
                            {e.endLine !== e.startLine ? `–${e.endLine}` : ''}
                          </li>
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
    </>
  );
}
