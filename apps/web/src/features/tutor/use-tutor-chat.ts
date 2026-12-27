'use client';

import type { ConversationDetail, TutorMessageDto } from '@app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@/lib/api-client';
import { tutorApi, tutorKeys } from './api';

export interface PendingAnswer {
  /** null until the conversation has been created (first question on a fresh page). */
  conversationId: string | null;
  question: string;
  /** The saved question, once the server confirmed it. */
  user: TutorMessageDto | null;
  text: string;
}

/** done: answer stored · failed: stream ended in an error · aborted: Stop/navigation · rejected: nothing was saved. */
export type AskOutcome = 'done' | 'failed' | 'aborted' | 'rejected';

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

function describe(error: unknown): string {
  if (error instanceof ApiClientError && error.code === 'CONFLICT')
    return 'An answer is still being written in this conversation. Wait for it to finish, then ask again.';
  return error instanceof Error ? error.message : 'The tutor could not answer.';
}

/**
 * Streams tutor answers. Keeps the in-flight question and answer text locally, then writes the
 * stored messages into the conversation query when the stream ends. Aborts on unmount.
 */
export function useTutorChat(repositoryId: string) {
  const cache = useQueryClient();
  const [pending, setPending] = useState<PendingAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const stop = useCallback(() => controller.current?.abort(), []);

  const ask = useCallback(
    async (
      conversationId: string | null,
      question: string,
      onCreated?: (id: string) => void,
    ): Promise<AskOutcome> => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setError(null);
      setPending({ conversationId, question, user: null, text: '' });

      let id = conversationId;
      let user: TutorMessageDto | null = null;
      let outcome: AskOutcome = 'rejected';
      const append = (...messages: TutorMessageDto[]) =>
        id &&
        cache.setQueryData<ConversationDetail>(tutorKeys.conversation(id), (detail) =>
          detail
            ? {
                ...detail,
                messages: [
                  ...detail.messages.filter((m) => !messages.some((n) => n.id === m.id)),
                  ...messages,
                ],
              }
            : detail,
        );

      try {
        if (!id) {
          const created = await tutorApi.createConversation(
            repositoryId,
            question.replace(/\s+/g, ' ').trim().slice(0, 100),
          );
          id = created.id;
          setPending((p) => p && { ...p, conversationId: created.id });
          onCreated?.(created.id);
        }
        if (abort.signal.aborted) return 'aborted';
        for await (const event of tutorApi.ask(id, question, abort.signal)) {
          if (event.type === 'user') {
            user = event.message;
            setPending((p) => p && { ...p, user: event.message });
          } else if (event.type === 'delta') {
            setPending((p) => p && { ...p, text: p.text + event.text });
          } else if (event.type === 'done') {
            append(...(user ? [user] : []), event.message);
            setPending(null);
            outcome = 'done';
          } else {
            // The stored answer (if any) is marked failed; show the error only if nothing was saved.
            outcome = user ? 'failed' : 'rejected';
            if (!user) setError(event.message);
          }
        }
        if (outcome === 'rejected' && user) outcome = 'failed';
      } catch (e) {
        if (isAbort(e)) outcome = 'aborted';
        else {
          outcome = user ? 'failed' : 'rejected';
          setError(describe(e));
        }
      } finally {
        if (controller.current === abort) controller.current = null;
        if (outcome !== 'done' && user) append(user);
        setPending(null);
        if (id) void cache.invalidateQueries({ queryKey: tutorKeys.conversation(id) });
        void cache.invalidateQueries({ queryKey: tutorKeys.conversations(repositoryId) });
      }
      return outcome;
    },
    [cache, repositoryId],
  );

  return { pending, error, clearError: () => setError(null), ask, stop };
}
