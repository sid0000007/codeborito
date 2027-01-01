'use client';

import type { TutorCitationDto, TutorMessageDto } from '@app/shared';
import { BookOpen, FileCode, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { lineRange } from '@/features/lessons/format';
import { type Inline, parseMarkdown } from './markdown';

const sourceId = (messageId: string, citationId: string) => `src-${messageId}-${citationId}`;

type CiteProps = {
  messageId: string;
  citations: TutorCitationDto[] | null;
  onCite: (id: string) => void;
};

function CiteChip({ id, messageId, citations, onCite }: CiteProps & { id: string }) {
  const citation = citations?.find((c) => c.id === id);
  const base =
    'mx-0.5 inline-flex items-center rounded-md px-1.5 align-baseline font-mono text-[0.7rem] leading-5 font-semibold';
  if (!citation) return <span className={cn(base, 'bg-zinc-100 text-zinc-500')}>{id}</span>;
  const label =
    citation.kind === 'code'
      ? `Source ${id}: ${citation.path} lines ${lineRange(citation.startLine, citation.endLine)}`
      : `Source ${id}: lesson ${citation.title}`;
  return (
    <a
      href={`#${sourceId(messageId, id)}`}
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.preventDefault();
        onCite(id);
      }}
      className={cn(
        base,
        'bg-info-50 text-info-700 no-underline hover:bg-info-100 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none',
      )}
    >
      {id}
    </a>
  );
}

function InlineContent({ inline, ...cite }: CiteProps & { inline: Inline[] }) {
  return inline.map((seg, i) => {
    if (seg.kind === 'code')
      return (
        <code
          key={i}
          className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] break-all text-zinc-800"
        >
          {seg.text}
        </code>
      );
    if (seg.kind === 'bold') return <strong key={i}>{seg.text}</strong>;
    if (seg.kind === 'cite') return <CiteChip key={i} id={seg.id} {...cite} />;
    return <span key={i}>{seg.text}</span>;
  });
}

export function Markdown({ text, ...cite }: CiteProps & { text: string }) {
  return parseMarkdown(text).map((block, i) => {
    switch (block.kind) {
      case 'code':
        return (
          <pre
            key={i}
            className="overflow-x-auto rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-3 font-mono text-[13px] leading-5 text-zinc-800"
          >
            <code>{block.code}</code>
          </pre>
        );
      case 'heading':
        return (
          <p key={i} className="font-semibold text-zinc-900">
            <InlineContent inline={block.inline} {...cite} />
          </p>
        );
      case 'list': {
        const List = block.ordered ? 'ol' : 'ul';
        return (
          <List
            key={i}
            className={cn(
              'ml-5 space-y-1.5 marker:text-zinc-400',
              block.ordered ? 'list-decimal' : 'list-disc',
            )}
          >
            {block.items.map((item, j) => (
              <li key={j}>
                <InlineContent inline={item} {...cite} />
              </li>
            ))}
          </List>
        );
      }
      default:
        return (
          <p key={i} className="whitespace-pre-line">
            <InlineContent inline={block.inline} {...cite} />
          </p>
        );
    }
  });
}

export function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-[15px] leading-6 break-words whitespace-pre-wrap text-white sm:max-w-[75%]">
        <span className="sr-only">You asked: </span>
        {text}
      </p>
    </div>
  );
}

/** Splits a path so the file name stays visible while the directory truncates. */
function splitPath(path: string): [string, string] {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? ['', path] : [path.slice(0, slash + 1), path.slice(slash + 1)];
}

const chip =
  'flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-700 transition-colors';

function Sources({
  messageId,
  citations,
  highlighted,
}: {
  messageId: string;
  citations: TutorCitationDto[];
  highlighted: string | null;
}) {
  return (
    <div className="pt-1">
      <p className="mb-2 text-xs font-bold tracking-wide text-zinc-500 uppercase">Sources</p>
      <ol className="flex flex-wrap gap-2">
        {citations.map((c) => {
          const lit = highlighted === c.id && 'border-brand-300 bg-brand-50 ring-2 ring-brand-100';
          if (c.kind === 'code') {
            const [dir, file] = splitPath(c.path);
            const where = `${c.path}:${lineRange(c.startLine, c.endLine)}`;
            return (
              <li
                key={c.id}
                id={sourceId(messageId, c.id)}
                tabIndex={-1}
                title={where}
                className={cn(chip, 'scroll-mt-24 outline-none hover:border-brand-300', lit)}
              >
                <span className="shrink-0 font-mono text-[11px] font-semibold text-info-700">
                  {c.id}
                </span>
                <FileCode className="size-3.5 shrink-0 text-brand-500" aria-hidden />
                <span className="flex min-w-0 font-mono">
                  {dir && <span className="min-w-0 shrink-[100] truncate">{dir}</span>}
                  <span className="min-w-0 truncate">
                    {file}:{lineRange(c.startLine, c.endLine)}
                  </span>
                </span>
              </li>
            );
          }
          return (
            <li
              key={c.id}
              id={sourceId(messageId, c.id)}
              tabIndex={-1}
              className={cn('flex max-w-full min-w-0 scroll-mt-24 rounded-full outline-none', lit)}
            >
              <Link
                href={`/lessons/${c.lessonId}`}
                className={cn(
                  chip,
                  'hover:border-brand-300 hover:text-brand-700',
                  'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none',
                )}
              >
                <span className="shrink-0 font-mono text-[11px] font-semibold text-info-700">
                  {c.id}
                </span>
                <BookOpen className="size-3.5 shrink-0 text-brand-500" aria-hidden />
                <span className="min-w-0 truncate">Lesson: {c.title}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The tutor's avatar and name row; `children` is the answer. */
function TutorTurn({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <div
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-600"
      >
        cb
      </div>
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-sm leading-8 font-semibold text-zinc-900" aria-hidden>
          Tutor
        </p>
        <div className="space-y-3 text-[15px] leading-7 break-words text-zinc-800">{children}</div>
      </div>
    </div>
  );
}

/** Three dots while the tutor is writing. */
function TypingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-1 py-2">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-bounce rounded-full bg-brand-400"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

export function AssistantMessage({
  message,
  onRetry,
  retryDisabled,
}: {
  message: TutorMessageDto;
  onRetry?: (() => void) | undefined;
  retryDisabled?: boolean;
}) {
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(null), 2000);
    return () => clearTimeout(timer);
  }, [highlighted]);

  const cite = (id: string) => {
    const el = document.getElementById(sourceId(message.id, id));
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    el?.focus({ preventScroll: true });
    setHighlighted(id);
  };

  return (
    <TutorTurn>
      <span className="sr-only">Tutor answered: </span>
      {message.content.trim() && (
        <Markdown
          text={message.content}
          messageId={message.id}
          citations={message.citations}
          onCite={cite}
        />
      )}
      {message.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-sm text-red-700">
            {message.error ?? 'The tutor could not finish this answer.'}
          </p>
          {onRetry && (
            <Button
              size="sm"
              variant="secondary"
              className="h-10 sm:h-8"
              disabled={retryDisabled}
              onClick={onRetry}
            >
              <RotateCcw aria-hidden />
              Try again
            </Button>
          )}
        </div>
      )}
      {message.status === 'streaming' && (
        <p className="text-sm text-amber-800">
          This answer is still being written, or was interrupted.
        </p>
      )}
      {message.status === 'complete' &&
        (message.citations.length > 0 ? (
          <Sources messageId={message.id} citations={message.citations} highlighted={highlighted} />
        ) : (
          <p className="text-xs text-zinc-500">No sources cited — treat this answer with care.</p>
        ))}
    </TutorTurn>
  );
}

/**
 * The answer while it streams: markers are neutral chips until `done` checks them. The message
 * log around it is the (polite, aria-busy while streaming) live region.
 */
export function StreamingAnswer({ text }: { text: string }) {
  return (
    <TutorTurn>
      <span className="sr-only">Tutor is answering: </span>
      {text.trim() && (
        <Markdown text={text} messageId="streaming" citations={null} onCite={() => {}} />
      )}
      <TypingDots />
    </TutorTurn>
  );
}
