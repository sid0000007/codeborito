'use client';

import { useQuery } from '@tanstack/react-query';
import { queryKeys, systemApi } from '@/lib/api';

export function useReadiness() {
  return useQuery({
    queryKey: queryKeys.system.readiness,
    queryFn: ({ signal }) => systemApi.getReadiness(signal),
    refetchInterval: 15_000,
  });
}
