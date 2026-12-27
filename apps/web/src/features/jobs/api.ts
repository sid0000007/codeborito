import {
  jobListSchema,
  jobRunSchema,
  lessonDetailSchema,
  lessonListSchema,
  lessonProgressSchema,
  type LessonProgressInput,
  repositoryAnalysisSchema,
  repositoryConceptsSchema,
  repositoryListSchema,
  repositoryPhasesSchema,
} from '@app/shared';
import { apiClient } from '@/lib/api';

export const learningKeys = {
  repositories: ['repositories'] as const,
  repository: (id: string) => ['repositories', id] as const,
  analysis: (id: string) => ['repositories', id, 'analysis'] as const,
  phases: (id: string) => ['repositories', id, 'phases'] as const,
  concepts: (id: string) => ['repositories', id, 'concepts'] as const,
  jobs: (repositoryId?: string) => ['jobs', repositoryId ?? 'all'] as const,
  lessons: (repositoryId: string) => ['repositories', repositoryId, 'lessons'] as const,
  lesson: (id: string) => ['lessons', id] as const,
};

export const learningApi = {
  repositories: (signal?: AbortSignal) =>
    apiClient.get('/api/v1/repositories', repositoryListSchema, signal ? { signal } : {}),
  analysis: (id: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/repositories/${id}/analysis`,
      repositoryAnalysisSchema,
      signal ? { signal } : {},
    ),
  phases: (id: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/repositories/${id}/phases`,
      repositoryPhasesSchema,
      signal ? { signal } : {},
    ),
  concepts: (id: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/repositories/${id}/concepts`,
      repositoryConceptsSchema,
      signal ? { signal } : {},
    ),
  jobs: (repositoryId?: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/jobs${repositoryId ? `?repositoryId=${repositoryId}` : ''}`,
      jobListSchema,
      signal ? { signal } : {},
    ),
  sync: (id: string) =>
    apiClient.request(`/api/v1/repositories/${id}/sync`, { method: 'POST', schema: jobRunSchema }),
  retry: (jobId: string) =>
    apiClient.request(`/api/v1/jobs/${jobId}/retry`, { method: 'POST', schema: jobRunSchema }),
  lessons: (repositoryId: string, signal?: AbortSignal) =>
    apiClient.get(
      `/api/v1/repositories/${repositoryId}/lessons`,
      lessonListSchema,
      signal ? { signal } : {},
    ),
  lesson: (id: string, signal?: AbortSignal) =>
    apiClient.get(`/api/v1/lessons/${id}`, lessonDetailSchema, signal ? { signal } : {}),
  generateLecture: (id: string) =>
    apiClient.request(`/api/v1/lessons/${id}/generate`, { method: 'POST', schema: jobRunSchema }),
  regenerateLecture: (id: string) =>
    apiClient.request(`/api/v1/lessons/${id}/regenerate`, {
      method: 'POST',
      schema: jobRunSchema,
    }),
  createVideo: (id: string, force = false) =>
    apiClient.request(`/api/v1/lessons/${id}/video`, {
      method: 'POST',
      schema: jobRunSchema,
      body: { force },
    }),
  saveProgress: (id: string, input: LessonProgressInput) =>
    apiClient.request(`/api/v1/lessons/${id}/progress`, {
      method: 'PUT',
      schema: lessonProgressSchema,
      body: input,
    }),
};
