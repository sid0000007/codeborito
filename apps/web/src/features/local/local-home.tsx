'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { LocalSignInHint } from './local-sign-in-hint';
import { useErrorText, useLocalMode } from './use-local-mode';

/**
 * The root page. Hosted (and while the mode is being asked): the dashboard, unchanged. In the
 * local CLI there is exactly one repository, so `/` goes straight to it.
 */
export function LocalHome({ hosted }: { hosted: ReactNode }) {
  const mode = useLocalMode();
  if (mode.kind === 'local') return <OpenProject />;
  if (mode.kind === 'signed-out')
    return (
      <>
        <PageHeader title="Sign in" />
        <LocalSignInHint />
      </>
    );
  return hosted;
}

function OpenProject() {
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

  if (list.error)
    return (
      <ErrorState
        title="Project unavailable"
        message={errorText(list.error)}
        onRetry={() => void list.refetch()}
      />
    );
  if (list.data && !target)
    return (
      <EmptyState
        title="Waiting for the first sync"
        description="codeborito is reading this project. This page updates when it is ready."
      />
    );
  return <LoadingState label="Opening your project" />;
}
