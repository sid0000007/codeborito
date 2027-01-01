'use client';

import type { ConversationSummary, TutorMessageDto } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronDown, MessageSquare, Plus, Send, Square, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, buttonClasses } from '@/components/ui/button';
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

  const [pickerOpen, setPickerOpen] = useState(false);
  const select = (id: string | null) => {
    setPickerOpen(false);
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

  const conversations = list.data?.conversations ?? [];
  const current = conversations.find((c) => c.id === selected) ?? null;
  const firstMessage = detail.data && selected ? detail.data.messages[0] : undefined;
  const chatTitle = selected
    ? (detail.data?.conversation.title ?? current?.title ?? 'Conversation')
    : 'New conversation';
  const startedAt = firstMessage ? new Date(firstMessage.createdAt).toLocaleString() : null;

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
      <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-card">
        <p className="text-[15px] text-zinc-700">{list.error.message}</p>
        <a className={buttonClasses()} href="/api/v1/auth/github/login">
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

  const deleting = remove.isPending ? remove.variables : null;
  const onDelete = (c: ConversationSummary) => {
    if (window.confirm(`Delete the conversation “${c.title}”? This cannot be undone.`))
      remove.mutate(c.id);
  };
  const removeError = remove.error?.message ?? null;

  return (
    // On desktop the tutor fills the viewport below the top bar (4rem) and page padding (5rem).
    <div className="flex flex-col gap-4 lg:h-[calc(100dvh-9rem)] lg:min-h-[34rem]">
      <div className="flex shrink-0 flex-col gap-1">
        <Link
          href={`/repositories/${repositoryId}`}
          className="inline-flex min-h-10 w-fit items-center gap-1.5 rounded-full text-sm font-semibold text-brand-600 hover:text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none sm:min-h-0"
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="truncate">{repositoryName}</span>
        </Link>
        <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-zinc-900">
          Ask the tutor
        </h1>
        <p className="text-[15px] text-zinc-500">
          Questions about {repositoryName}, answered from its code and lessons.
        </p>
      </div>

      {!enabled && (
        <div
          role="status"
          className="shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900"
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

      {/* Below lg: conversations collapse into a disclosure above the chat. */}
      <div className="shrink-0 lg:hidden">
        <div className="flex gap-2">
          <button
            type="button"
            aria-expanded={pickerOpen}
            aria-controls="tutor-conversations-mobile"
            onClick={() => setPickerOpen((open) => !open)}
            className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full border border-zinc-300 bg-white px-4 text-left text-sm text-zinc-800 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
          >
            <span className="shrink-0 font-semibold">Conversations</span>
            <span className="min-w-0 flex-1 truncate text-zinc-500">
              {current?.title ?? (selected ? '' : 'New conversation')}
            </span>
            <ChevronDown
              className={cn(
                'size-4 shrink-0 text-zinc-500 transition-transform',
                pickerOpen && 'rotate-180',
              )}
              aria-hidden
            />
          </button>
          <Button
            variant="subtle"
            size="icon"
            aria-label="New conversation"
            onClick={() => select(null)}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        {pickerOpen && (
          <div
            id="tutor-conversations-mobile"
            className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 p-2"
          >
            <ConversationItems
              conversations={conversations}
              selected={selected}
              onSelect={select}
              onDelete={onDelete}
              deleting={deleting}
              error={removeError}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col gap-6 lg:min-h-0 lg:flex-1 lg:flex-row">
        <aside
          aria-label="Conversations"
          className="hidden w-72 shrink-0 flex-col gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-3 lg:flex"
        >
          <Button className="w-full" onClick={() => select(null)}>
            <Plus aria-hidden />
            New conversation
          </Button>
          <div className="flex min-h-0 flex-1 flex-col">
            <p className="mb-2 px-2 text-xs font-bold tracking-wide text-zinc-500 uppercase">
              Recent
            </p>
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
              <ConversationItems
                conversations={conversations}
                selected={selected}
                onSelect={select}
                onDelete={onDelete}
                deleting={deleting}
                error={removeError}
              />
            </div>
          </div>
        </aside>

        {/* No overflow-hidden here: the composer is sticky to the window below lg. */}
        <section
          aria-label="Chat"
          className="flex min-h-[28rem] min-w-0 flex-1 flex-col rounded-xl border border-zinc-200 bg-white shadow-card lg:min-h-0"
        >
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <h2 className="truncate text-[17px] leading-6 font-semibold text-zinc-900">
                {chatTitle}
              </h2>
              <p className="truncate text-xs text-zinc-500">
                {repositoryName}
                {startedAt && ` · Started ${startedAt}`}
              </p>
            </div>
          </header>
          {selected && detail.isPending && !pendingHere ? (
            <LoadingState label="Loading conversation" className="flex-1" />
          ) : selected && detail.error && !pendingHere ? (
            <div className="p-4 sm:p-5">
              <ErrorState
                title="Conversation unavailable"
                message={errorText(detail.error, mode)}
                onRetry={() => void detail.refetch()}
              />
              <Button variant="secondary" className="mt-4" onClick={() => select(null)}>
                Start a new conversation
              </Button>
            </div>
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
        </section>
      </div>
    </div>
  );
}

function ConversationItems({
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
    <>
      {error && <p className="mb-2 px-2 text-sm text-red-700">{error}</p>}
      {conversations.length === 0 ? (
        <p className="px-2 py-1 text-sm text-zinc-500">
          No conversations yet. Ask your first question.
        </p>
      ) : (
        <ul className="space-y-1" aria-label="Conversations">
          {conversations.map((c) => {
            const active = c.id === selected;
            return (
              <li
                key={c.id}
                className={cn(
                  'group flex items-center gap-1 rounded-lg border',
                  active
                    ? 'border-zinc-200 bg-white shadow-card'
                    : 'border-transparent hover:bg-white/70',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  aria-current={active ? 'page' : undefined}
                  className="min-w-0 flex-1 rounded-lg px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
                >
                  <span
                    className={cn(
                      'block truncate text-sm font-semibold',
                      active ? 'text-brand-700' : 'text-zinc-800',
                    )}
                  >
                    {c.title}
                  </span>
                  <span className="block text-xs text-zinc-500">
                    {c.messages} message{c.messages === 1 ? '' : 's'} ·{' '}
                    {new Date(c.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-zinc-400 hover:text-red-700 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"
                  aria-label={`Delete conversation ${c.title}`}
                  disabled={deleting === c.id}
                  onClick={() => onDelete(c)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </>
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
  const stuckToPageBottom = useRef(true);

  // Below lg the page scrolls, not the log: remember whether the reader is at its bottom.
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      stuckToPageBottom.current = doc.scrollHeight - window.scrollY - window.innerHeight < 96;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Follow new content while the reader is at the bottom of the log (or of the page on mobile).
  useLayoutEffect(() => {
    const el = log.current;
    if (!el || empty) return;
    if (el.scrollHeight > el.clientHeight + 1) {
      if (stuckToBottom.current) el.scrollTop = el.scrollHeight;
    } else if (stuckToPageBottom.current && window.scrollY > 0) {
      window.scrollTo({ top: document.documentElement.scrollHeight });
    }
  }, [empty, shown.length, pending?.text, pending?.question]);

  // The composer grows with its text, up to a limit (then it scrolls).
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [draft]);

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
  const suggest = (question: string) => {
    onDraft(question);
    textarea.current?.focus();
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
        className="flex-1 space-y-6 px-4 py-5 sm:px-6 lg:min-h-0 lg:overflow-y-auto"
      >
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 py-10 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-brand-50">
              <MessageSquare className="size-6 text-brand-600" aria-hidden />
            </div>
            <div className="max-w-sm space-y-1">
              <p className="text-[17px] font-semibold text-zinc-900">Ask about your code</p>
              <p className="text-sm leading-6 text-zinc-500">
                The tutor answers from this repository and its lessons, and cites the files it used.
              </p>
            </div>
            <div className="flex max-w-lg flex-wrap justify-center gap-2">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={!canAsk}
                  onClick={() => suggest(s)}
                  className="min-h-10 rounded-full border border-zinc-200 bg-white px-4 py-2 text-left text-sm text-zinc-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:text-zinc-400 disabled:hover:border-zinc-200 disabled:hover:bg-white"
                >
                  {s}
                </button>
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
        className="sticky bottom-0 shrink-0 rounded-b-xl border-t border-zinc-200 bg-white/95 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:px-4 lg:static lg:bg-white"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {error && (
          <p role="alert" className="mb-2 px-1 text-sm text-red-700">
            {error}
          </p>
        )}
        <label htmlFor="tutor-question" className="sr-only">
          Your question
        </label>
        <div
          className={cn(
            'flex items-end gap-2 rounded-2xl border border-zinc-300 bg-white p-1.5 pl-4 transition-colors',
            'focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100',
            !canAsk && 'bg-zinc-50',
          )}
        >
          <textarea
            id="tutor-question"
            ref={textarea}
            value={draft}
            maxLength={TUTOR_MAX_QUESTION}
            rows={1}
            disabled={!canAsk}
            placeholder={enabled ? 'Ask about this code…' : 'The tutor is off'}
            aria-describedby="tutor-question-hint tutor-question-count"
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            className="max-h-48 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15px] leading-6 text-zinc-900 placeholder:text-zinc-400 focus:outline-none disabled:cursor-not-allowed disabled:text-zinc-500"
          />
          {streaming ? (
            <Button ref={stopButton} variant="secondary" onClick={onStop}>
              <Square className="fill-current" aria-hidden />
              Stop
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              aria-label="Send question"
              disabled={!canAsk || !draft.trim()}
            >
              <Send aria-hidden />
            </Button>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-3 px-1 text-xs text-zinc-500">
          <span id="tutor-question-hint" className="min-w-0 truncate">
            Answers cite your files
            <span className="hidden sm:inline"> · Enter to send, Shift+Enter for a new line</span>
          </span>
          <span
            id="tutor-question-count"
            className={cn(
              'ml-auto shrink-0 tabular-nums',
              draft.length >= TUTOR_MAX_QUESTION && 'text-red-700',
            )}
          >
            {draft.length}/{TUTOR_MAX_QUESTION}
          </span>
          <span role="status" className="sr-only">
            {streaming ? 'The tutor is answering.' : ''}
          </span>
        </div>
      </form>
    </>
  );
}
