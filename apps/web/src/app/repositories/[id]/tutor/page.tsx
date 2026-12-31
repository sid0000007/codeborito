'use client';

import type { ConversationSummary, TutorMessageDto } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquarePlus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { LocalSignInHint } from '@/features/local/local-sign-in-hint';
import { errorText, isLocal, LOCAL_AI_SETUP, localizedMessage } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';
import { TUTOR_MAX_QUESTION, tutorApi, tutorKeys } from '@/features/tutor/api';
import { AssistantMessage, StreamingAnswer, UserBubble } from '@/features/tutor/tutor-message';
import { type PendingAnswer, useTutorChat } from '@/features/tutor/use-tutor-chat';

const STARTERS = [
  'How does a request reach a route handler here?',
  'Where is data validated?',
  'What should I learn next?',
];

export default function TutorPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading tutor" />}>
      <Tutor />
    </Suspense>
  );
}

function Tutor() {
  const { id: repositoryId } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const cache = useQueryClient();
  const selected = params.get('c');
  const chat = useTutorChat(repositoryId);
  const mode = useLocalMode();
  const [draft, setDraft] = useState(() => (params.get('q') ?? '').slice(0, TUTOR_MAX_QUESTION));

  const list = useQuery({
    queryKey: tutorKeys.conversations(repositoryId),
    queryFn: ({ signal }) => tutorApi.conversations(repositoryId, signal),
    retry: (count, error) =>
      !(error instanceof ApiClientError && error.status === 401) && count < 2,
  });
  const repositories = useQuery({
    queryKey: learningKeys.repositories,
    queryFn: ({ signal }) => learningApi.repositories(signal),
  });
  const pendingHere =
    chat.pending !== null &&
    (chat.pending.conversationId === null ||
      selected === null ||
      chat.pending.conversationId === selected);
  const detail = useQuery({
    queryKey: tutorKeys.conversation(selected ?? ''),
    queryFn: ({ signal }) => tutorApi.conversation(selected!, signal),
    enabled: selected !== null,
    refetchOnWindowFocus: false,
    // An answer written elsewhere (another tab, or interrupted here) is polled until it settles.
    refetchInterval: (query) =>
      !pendingHere && query.state.data?.messages.some((m) => m.status === 'streaming')
        ? 3000
        : false,
  });
  const remove = useMutation({
    mutationFn: tutorApi.deleteConversation,
    onSuccess: (_, id) => {
      cache.removeQueries({ queryKey: tutorKeys.conversation(id) });
      void cache.invalidateQueries({ queryKey: tutorKeys.conversations(repositoryId) });
      if (id === selected) router.replace(`/repositories/${repositoryId}/tutor`, { scroll: false });
    },
  });

  const select = (id: string | null) => {
    if (id === selected) return;
    chat.stop();
    chat.clearError();
    router.replace(`/repositories/${repositoryId}/tutor${id ? `?c=${id}` : ''}`, { scroll: false });
  };

  const enabled = list.data?.enabled ?? false;
  const streaming = chat.pending !== null;

  const submit = async (question: string) => {
    const text = question.trim();
    if (!text || streaming || !enabled) return;
    setDraft('');
    const outcome = await chat.ask(selected, text, (id) =>
      router.replace(`/repositories/${repositoryId}/tutor?c=${id}`, { scroll: false }),
    );
    // Nothing was saved: give the question back so it is not lost.
    if (outcome === 'rejected') setDraft((current) => current || text);
  };

  const repositoryName =
    detail.data?.repository.fullName ??
    repositories.data?.find((r) => r.id === repositoryId)?.fullName ??
    'Repository';

  if (list.isPending) return <LoadingState label="Loading conversations" />;
  if (list.error) {
    const signedOut = list.error instanceof ApiClientError && list.error.status === 401;
    if (signedOut && isLocal(mode)) return <LocalSignInHint />;
    if (signedOut && mode.kind === 'pending') return <LoadingState label="Loading conversations" />;
    return signedOut ? (
      <div className="space-y-3">
        <p>{list.error.message}</p>
        <a className="underline" href="/api/v1/auth/github/login">
          Sign in with GitHub
        </a>
      </div>
    ) : (
      <ErrorState
        title="Tutor unavailable"
        message={errorText(list.error, mode)}
        onRetry={() => void list.refetch()}
      />
    );
  }

  return (
    <>
      <PageHeader
        title="Ask the tutor"
        description={`Questions about ${repositoryName}, answered from its code and lessons.`}
      />
      <p className="mb-6 text-sm">
        <Link href={`/repositories/${repositoryId}`} className="underline">
          ← {repositoryName}
        </Link>
      </p>

      {!enabled && (
        <div
          role="status"
          className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {isLocal(mode) ? (
            <>
              AI is off, so the tutor can’t answer questions. {LOCAL_AI_SETUP} Past conversations
              can still be read.
            </>
          ) : (
            <>
              The tutor needs <code className="font-mono">OPENROUTER_API_KEY</code> on the server.
              Add it to the API environment and restart the API to ask questions. Past conversations
              can still be read.
            </>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <ConversationList
          conversations={list.data.conversations}
          selected={selected}
          onSelect={select}
          deleting={remove.isPending ? remove.variables : null}
          onDelete={(c) => {
            if (window.confirm(`Delete the conversation “${c.title}”? This cannot be undone.`))
              remove.mutate(c.id);
          }}
          error={remove.error?.message ?? null}
        />

        <Card className="flex min-h-[32rem] flex-col">
          {selected && detail.isPending && !pendingHere ? (
            <LoadingState label="Loading conversation" />
          ) : selected && detail.error && !pendingHere ? (
            <CardContent className="pt-5">
              <ErrorState
                title="Conversation unavailable"
                message={errorText(detail.error, mode)}
                onRetry={() => void detail.refetch()}
              />
              <Button variant="secondary" className="mt-4" onClick={() => select(null)}>
                Start a new conversation
              </Button>
            </CardContent>
          ) : (
            <ChatView
              messages={detail.data && selected ? detail.data.messages : []}
              pending={pendingHere ? chat.pending : null}
              streaming={streaming}
              enabled={enabled}
              error={chat.error && localizedMessage(chat.error, mode)}
              draft={draft}
              onDraft={setDraft}
              onAsk={(q) => void submit(q)}
              onStop={chat.stop}
            />
          )}
        </Card>
      </div>
    </>
  );
}

function ConversationList({
  conversations,
  selected,
  onSelect,
  onDelete,
  deleting,
  error,
}: {
  conversations: ConversationSummary[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onDelete: (c: ConversationSummary) => void;
  deleting: string | null | undefined;
  error: string | null;
}) {
  return (
    <Card className="self-start">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Conversations</CardTitle>
        <Button size="sm" variant="secondary" onClick={() => onSelect(null)}>
          <MessageSquarePlus className="size-4" aria-hidden />
          New
        </Button>
      </CardHeader>
      <CardContent>
        {error && <p className="mb-2 text-sm text-red-700">{error}</p>}
        {conversations.length === 0 ? (
          <CardDescription>No conversations yet. Ask your first question.</CardDescription>
        ) : (
          <ul className="-mx-2 space-y-0.5" aria-label="Conversations">
            {conversations.map((c) => (
              <li key={c.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  aria-current={c.id === selected ? 'page' : undefined}
                  className={cn(
                    'min-w-0 flex-1 rounded-md px-2 py-1.5 text-left text-sm hover:bg-zinc-100',
                    'focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none',
                    c.id === selected && 'bg-zinc-100 font-medium',
                  )}
                >
                  <span className="block truncate">{c.title}</span>
                  <span className="block text-xs font-normal text-zinc-500">
                    {c.messages} message{c.messages === 1 ? '' : 's'} ·{' '}
                    {new Date(c.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="px-2 text-zinc-500"
                  aria-label={`Delete conversation ${c.title}`}
                  disabled={deleting === c.id}
                  onClick={() => onDelete(c)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** The question each assistant message answers (the nearest earlier user message). */
function questionFor(messages: TutorMessageDto[], index: number): string | null {
  for (let i = index - 1; i >= 0; i--)
    if (messages[i]!.role === 'user') return messages[i]!.content;
  return null;
}

function ChatView({
  messages,
  pending,
  streaming,
  enabled,
  error,
  draft,
  onDraft,
  onAsk,
  onStop,
}: {
  messages: TutorMessageDto[];
  pending: PendingAnswer | null;
  streaming: boolean;
  enabled: boolean;
  error: string | null;
  draft: string;
  onDraft: (value: string) => void;
  onAsk: (question: string) => void;
  onStop: () => void;
}) {
  // While a question streams here, hide the server's copies of it (shown from local state).
  const shown = pending
    ? messages.filter((m) => m.id !== pending.user?.id && m.status !== 'streaming')
    : messages;
  const empty = shown.length === 0 && !pending;

  const log = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const stuckToBottom = useRef(true);

  // Follow new content while the reader is at the bottom of the log.
  useLayoutEffect(() => {
    const el = log.current;
    if (el && stuckToBottom.current) el.scrollTop = el.scrollHeight;
  }, [shown.length, pending?.text, pending?.question]);

  // Focus: Stop while an answer streams (the textarea is disabled), back to the composer after.
  const wasStreaming = useRef(streaming);
  useEffect(() => {
    if (streaming) stopButton.current?.focus();
    else if (wasStreaming.current) textarea.current?.focus();
    wasStreaming.current = streaming;
  }, [streaming]);

  const canAsk = enabled && !streaming;
  const send = () => {
    if (canAsk && draft.trim()) onAsk(draft);
  };

  return (
    <>
      <div
        ref={log}
        role="log"
        aria-live="polite"
        aria-busy={streaming}
        aria-label="Conversation"
        onScroll={(e) => {
          const el = e.currentTarget;
          stuckToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="max-h-[65vh] flex-1 space-y-4 overflow-y-auto p-5"
      >
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 py-10 text-center">
            <div className="space-y-1">
              <p className="font-medium text-zinc-900">Ask about this repository</p>
              <p className="text-sm text-zinc-500">
                Answers cite the code and lessons they come from.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {STARTERS.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="secondary"
                  disabled={!canAsk}
                  onClick={() => onAsk(s)}
                >
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {shown.map((m, i) => {
              if (m.role === 'user') return <UserBubble key={m.id} text={m.content} />;
              const question = questionFor(shown, i);
              return (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  retryDisabled={!canAsk}
                  onRetry={question ? () => onAsk(question) : undefined}
                />
              );
            })}
            {pending && (
              <>
                <UserBubble text={pending.user?.content ?? pending.question} />
                <StreamingAnswer text={pending.text} />
              </>
            )}
          </>
        )}
      </div>

      <form
        className="space-y-2 border-t border-zinc-200 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <label htmlFor="tutor-question" className="sr-only">
          Your question
        </label>
        <textarea
          id="tutor-question"
          ref={textarea}
          value={draft}
          maxLength={TUTOR_MAX_QUESTION}
          rows={3}
          disabled={!canAsk}
          placeholder={
            enabled ? 'Ask about this code… (Enter to send, Shift+Enter for a new line)' : ''
          }
          aria-describedby="tutor-question-count"
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          className="w-full resize-y rounded-md border border-zinc-300 px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
        />
        <div className="flex items-center gap-3">
          <span
            id="tutor-question-count"
            className={cn(
              'text-xs',
              draft.length >= TUTOR_MAX_QUESTION ? 'text-red-700' : 'text-zinc-500',
            )}
          >
            {draft.length}/{TUTOR_MAX_QUESTION}
          </span>
          <span role="status" className="sr-only">
            {streaming ? 'The tutor is answering.' : ''}
          </span>
          {streaming ? (
            <Button ref={stopButton} variant="secondary" className="ml-auto" onClick={onStop}>
              Stop
            </Button>
          ) : (
            <Button type="submit" className="ml-auto" disabled={!canAsk || !draft.trim()}>
              Send
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
