'use client';

import { jobEventSchema } from '@app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { learningKeys } from './api';

export type StreamState = 'connecting' | 'live' | 'offline';

/**
 * Subscribes to GET /api/v1/events and refreshes affected queries when a job changes.
 * Events are only refresh hints: state always comes from the REST endpoints.
 */
export function useJobEvents(enabled = true): StreamState {
  const cache = useQueryClient();
  const [state, setState] = useState<StreamState>('connecting');
  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource('/api/v1/events');
    source.onopen = () => setState('live');
    source.onerror = () =>
      setState(source.readyState === EventSource.CLOSED ? 'offline' : 'connecting');
    source.addEventListener('job', (event) => {
      const parsed = jobEventSchema.safeParse(JSON.parse((event as MessageEvent<string>).data));
      if (!parsed.success) return;
      const { job } = parsed.data;
      void cache.invalidateQueries({ queryKey: ['jobs'] });
      void cache.invalidateQueries({ queryKey: learningKeys.repositories, exact: true });
      const finished = job.status === 'succeeded' || job.status === 'failed';
      if (job.repositoryId && finished)
        void cache.invalidateQueries({ queryKey: learningKeys.repository(job.repositoryId) });
      // An open lesson page shows lecture, diagram, simulation and video job progress, so refresh it on every change.
      if (
        job.kind === 'lecture.generate' ||
        job.kind === 'diagram.generate' ||
        job.kind === 'simulation.generate' ||
        job.kind === 'video.generate'
      )
        void cache.invalidateQueries({ queryKey: ['lessons'] });
    });
    return () => source.close();
  }, [cache, enabled]);
  return state;
}
