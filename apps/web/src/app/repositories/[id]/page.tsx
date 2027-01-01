'use client';

import type { LocalInfo, RepositoryAnalysis } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, Cloud, MessageSquare, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClasses } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, jobKindLabel } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { ContinueLearningCard, LessonsCard } from '@/features/lessons/lessons-card';
import { localizedMessage } from '@/features/local/mode';
import { useErrorText, useLocalMode } from '@/features/local/use-local-mode';
import {
  ConceptsCard,
  CurrentPhaseCard,
  PhaseListCard,
  PhaseTimelineCard,
  StageStepperCard,
} from '@/features/phases/phase-view';
import { cn } from '@/lib/utils';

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

  const live = stream === 'live';
  const detection = phases.data?.detection ?? null;

  return (
    <>
      <Link
        href="/repositories"
        className="-ml-1 mb-3 inline-flex min-h-10 items-center gap-1.5 rounded-full px-1 text-sm font-semibold text-zinc-500 hover:text-brand-600"
      >
        <ArrowLeft className="size-4" aria-hidden />
        All repositories
      </Link>
      <PageHeader
        eyebrow="Repository"
        title={repository.fullName}
        description={
          snapshot
            ? `Snapshot ${snapshot.commitSha.slice(0, 7)} of ${repository.defaultBranch} · ${snapshot.fileCount} files · ${formatBytes(snapshot.totalBytes)}`
            : `Not synced yet · ${repository.defaultBranch}`
        }
        actions={
          <>
            <Badge variant={live ? 'success' : 'neutral'} className="h-8 px-3" role="status">
              <span className="relative flex size-2" aria-hidden>
                {live && (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                )}
                <span
                  className={cn(
                    'relative inline-flex size-2 rounded-full',
                    live ? 'bg-emerald-500' : 'bg-zinc-400',
                  )}
                />
              </span>
              {live ? 'Live updates' : 'Reconnecting'}
            </Badge>
            <Link
              href={`/repositories/${id}/tutor`}
              className={buttonClasses({ variant: 'outline', className: 'flex-1 sm:flex-none' })}
            >
              <MessageSquare aria-hidden />
              Ask the tutor
            </Link>
            <Button
              onClick={() => sync.mutate()}
              disabled={sync.isPending}
              className="flex-1 sm:flex-none"
            >
              <RefreshCw className={cn(sync.isPending && 'animate-spin')} aria-hidden />
              Sync now
            </Button>
          </>
        }
      />
      {(sync.error || retry.error) && (
        <ErrorState
          className="mb-6"
          title="Request failed"
          message={errorText((sync.error ?? retry.error)!)}
        />
      )}

      {result?.status === 'succeeded' && detection && (
        <div className="mb-6">
          <StageStepperCard detection={detection} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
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
              {detection && <CurrentPhaseCard detection={detection} />}
              {phases.error && (
                <ErrorState title="Phases unavailable" message={errorText(phases.error)} />
              )}
              <ContinueLearningCard repositoryId={id} />
              <LessonsCard repositoryId={id} />
              {detection && (
                <>
                  <PhaseTimelineCard detection={detection} />
                  <PhaseListCard detection={detection} />
                </>
              )}
              {concepts.data && concepts.data.detectionId && <ConceptsCard data={concepts.data} />}
              <AnalysisView analysis={result} />
            </>
          )}
        </div>

        <aside className="min-w-0 space-y-6" aria-label="Repository activity">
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
                <ul className="divide-y divide-zinc-100">
                  {jobs.data.slice(0, 8).map((job) => (
                    <li key={job.id} className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-zinc-900">{jobKindLabel(job.kind)}</p>
                          <p className="text-xs text-zinc-500">
                            {new Date(job.createdAt).toLocaleString(undefined, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}
                          </p>
                        </div>
                        <JobStatusBadge job={job} />
                      </div>
                      <JobProgressBar job={job} />
                      {job.message && job.status !== 'succeeded' && (
                        <p className="text-xs text-zinc-500">{job.message}</p>
                      )}
                      {job.status === 'failed' && (
                        <div className="flex items-start gap-2 rounded-lg bg-red-50 p-2.5">
                          <p className="min-w-0 flex-1 text-xs break-words text-red-700">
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
                <ul className="divide-y divide-zinc-100">
                  {recentCommits.map((c) => (
                    <li key={c.sha} className="py-2.5 text-sm first:pt-0 last:pb-0">
                      <p className="text-zinc-800">
                        <span className="mr-1.5 font-mono text-xs font-semibold text-brand-600">
                          {c.sha.slice(0, 7)}
                        </span>
                        <span className="break-words">{c.subject}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {c.authorName} · {new Date(c.authoredAt).toLocaleDateString()}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {mode.kind === 'local' && <PrivacyCard ai={mode.info.ai} />}
        </aside>
      </div>
    </>
  );
}

/** Local CLI only: where the code goes when the AI works on it. */
function PrivacyCard({ ai }: { ai: LocalInfo['ai'] }) {
  const stays = !ai.configured || ai.local;
  return (
    <section
      aria-labelledby="privacy-title"
      className={cn(
        'flex gap-3 rounded-xl border p-5 shadow-card',
        stays ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50',
      )}
    >
      {stays ? (
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
      ) : (
        <Cloud className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden />
      )}
      <div className="space-y-1">
        <h2
          id="privacy-title"
          className={cn('text-[15px] font-semibold', stays ? 'text-emerald-900' : 'text-amber-900')}
        >
          {stays ? 'Your code stays here' : 'Code excerpts leave this machine'}
        </h2>
        <p className={cn('text-sm', stays ? 'text-emerald-800' : 'text-amber-800')}>
          {!ai.configured
            ? 'No AI is configured, so everything is worked out on this computer.'
            : ai.local
              ? `The AI (${ai.label ?? 'a local model'}) runs on this computer: your code never leaves it.`
              : `Lectures and the tutor send the code excerpts they need to ${ai.label ?? 'the configured provider'}.`}
        </p>
      </div>
    </section>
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
        <CardContent className="space-y-3">
          {analysis.languages.length === 0 && (
            <p className="text-sm text-zinc-500">No source code found.</p>
          )}
          {analysis.languages.map((l) => {
            const share = totalLines ? (l.lines / totalLines) * 100 : 0;
            return (
              <div key={l.language} className="space-y-1.5 text-sm">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <span className="font-semibold text-zinc-900">{l.language}</span>
                  <span className="text-xs text-zinc-500 tabular-nums">
                    {l.files} files · {l.lines.toLocaleString()} lines · {share.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
                  <div
                    className="h-full rounded-full bg-brand-500"
                    style={{ width: `${share}%` }}
                  />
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
        <CardContent className="space-y-4">
          {technologiesByCategory.map(([category, items]) => (
            <div key={category}>
              <p className="mb-2 text-xs font-bold tracking-wide text-zinc-500 uppercase">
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
        <CardContent className="space-y-5">
          {signalsByGroup.map(([group, items]) => (
            <div key={group}>
              <p className="mb-1 text-xs font-bold tracking-wide text-zinc-500 uppercase">
                {group}
              </p>
              <ul className="space-y-0.5 text-sm">
                {items.map((s) => (
                  <li key={`${s.kind}:${s.key}`}>
                    <details className="group">
                      <summary className="-mx-2 flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">
                        <span className="min-w-0 flex-1 break-words">
                          <span className="font-mono text-xs text-brand-700">{s.kind}</span>
                          <span className="text-zinc-700"> · {s.key} · </span>
                          <span className="text-zinc-500">
                            {s.occurrences}× · {Math.round(s.confidence * 100)}%
                          </span>
                        </span>
                        <ChevronDown
                          className="size-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180"
                          aria-hidden
                        />
                      </summary>
                      <ul className="mt-1 mb-2 space-y-1 rounded-lg bg-zinc-50 p-3 font-mono text-xs break-all text-zinc-600">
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
