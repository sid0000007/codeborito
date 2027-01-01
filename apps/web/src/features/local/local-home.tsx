'use client';

import { useQuery } from '@tanstack/react-query';
import type { LocalInfo } from '@app/shared';
import { ArrowRight, FolderGit2, GitBranch } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { buttonClasses } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { LocalSignInHint } from './local-sign-in-hint';
import { useErrorText, useLocalMode } from './use-local-mode';

/**
 * The root page. Hosted (and while the mode is being asked): the dashboard, unchanged. In the
 * local CLI there is exactly one repository, so `/` goes straight to it.
 */
export function LocalHome({ hosted }: { hosted: ReactNode }) {
  const mode = useLocalMode();
  if (mode.kind === 'local') return <OpenProject info={mode.info} />;
  if (mode.kind === 'signed-out')
    return (
      <>
        <PageHeader eyebrow="Welcome" title="Sign in" />
        <LocalSignInHint />
      </>
    );
  return hosted;
}

function OpenProject({ info }: { info: LocalInfo }) {
  const router = useRouter();
  const errorText = useErrorText();
  const list = useQuery({
    queryKey: learningKeys.repositories,
    queryFn: ({ signal }) => learningApi.repositories(signal),
  });
  const target = list.data?.find((r) => r.monitoringEnabled) ?? list.data?.[0];
  useEffect(() => {
    if (target) router.replace(`/repositories/${target.id}`);
  }, [router, target]);

  return (
    <>
      <PageHeader eyebrow="Welcome back" title={info.project.name} />
      {list.error ? (
        <ErrorState
          title="Project unavailable"
          message={errorText(list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : list.data && !target ? (
        <EmptyState
          title="Waiting for the first sync"
          description="codeborito is reading this project. This page updates when it is ready."
        />
      ) : (
        <section
          aria-labelledby="open-project"
          className="flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-card sm:flex-row sm:items-center sm:p-6"
        >
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-50">
            <FolderGit2 className="size-6 text-brand-600" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="open-project" className="text-[17px] font-semibold text-zinc-900">
              {info.project.name}
            </h2>
            <p className="flex items-center gap-1.5 text-sm text-zinc-500">
              <GitBranch className="size-3.5" aria-hidden />
              {info.project.branch}
              <span aria-hidden>·</span>
              <Spinner className="size-3.5" label="Opening your project" />
              Opening your project
            </p>
          </div>
          <Link
            href={`/repositories/${target?.id ?? info.project.repositoryId}`}
            className={buttonClasses({ className: 'w-full sm:w-auto' })}
          >
            Open your project
            <ArrowRight aria-hidden />
          </Link>
        </section>
      )}
    </>
  );
}
