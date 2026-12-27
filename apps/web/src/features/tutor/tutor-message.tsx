'use client';

import type { TutorCitationDto, TutorMessageDto } from '@app/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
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
    'mx-0.5 inline-flex items-center rounded px-1 align-baseline font-mono text-[0.7rem] leading-4';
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
      className={cn(base, 'bg-sky-100 text-sky-800 no-underline hover:bg-sky-200')}
    >
      {id}
    </a>
  );
}

function InlineContent({ inline, ...cite }: CiteProps & { inline: Inline[] }) {
  return inline.map((seg, i) => {
    if (seg.kind === 'code')
      return (
        <code key={i} className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em]">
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
            className="overflow-x-auto rounded-md bg-zinc-950 px-3 py-2 font-mono text-xs leading-5 text-zinc-100"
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
            className={cn('ml-5 space-y-1', block.ordered ? 'list-decimal' : 'list-disc')}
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
      <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2 text-sm whitespace-pre-wrap text-white">
        <span className="sr-only">You asked: </span>
        {text}
      </p>
    </div>
  );
}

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
    <div className="mt-3 border-t border-zinc-200 pt-2">
      <p className="mb-1 text-xs font-medium tracking-wide text-zinc-500 uppercase">Sources</p>
      <ol className="space-y-1 text-xs">
        {citations.map((c) => (
          <li
            key={c.id}
            id={sourceId(messageId, c.id)}
            tabIndex={-1}
            className={cn(
              'flex scroll-mt-24 gap-2 rounded px-1 py-0.5 transition-colors outline-none',
              highlighted === c.id && 'bg-amber-100',
            )}
          >
            <span className="shrink-0 font-mono text-zinc-500">{c.id}</span>
            {c.kind === 'code' ? (
              <span className="font-mono break-all text-zinc-700">
                {c.path}:{lineRange(c.startLine, c.endLine)}
              </span>
            ) : (
              <Link href={`/lessons/${c.lessonId}`} className="text-zinc-700 underline">
                Lesson: {c.title}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

const bubble =
  'max-w-[85%] space-y-3 rounded-2xl rounded-bl-sm border border-zinc-200 bg-white px-4 py-3 text-sm leading-6 text-zinc-800 shadow-sm';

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
    <div className="flex justify-start">
      <div className={bubble}>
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
          <div className="flex flex-wrap items-center gap-2 text-zinc-500">
            <p className="italic">{message.error ?? 'The tutor could not finish this answer.'}</p>
            {onRetry && (
              <Button size="sm" variant="secondary" disabled={retryDisabled} onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        )}
        {message.status === 'streaming' && (
          <p className="text-xs text-zinc-500 italic">
            This answer is still being written, or was interrupted.
          </p>
        )}
        {message.status === 'complete' &&
          (message.citations.length > 0 ? (
            <Sources
              messageId={message.id}
              citations={message.citations}
              highlighted={highlighted}
            />
          ) : (
            <p className="text-xs text-zinc-500">No sources cited — treat this answer with care.</p>
          ))}
      </div>
    </div>
  );
}

/**
 * The answer while it streams: markers are neutral chips until `done` checks them. The message
 * log around it is the (polite, aria-busy while streaming) live region.
 */
export function StreamingAnswer({ text }: { text: string }) {
  return (
    <div className="flex justify-start">
      <div className={bubble}>
        <span className="sr-only">Tutor is answering: </span>
        {text.trim() ? (
          <Markdown text={text} messageId="streaming" citations={null} onCite={() => {}} />
        ) : (
          <p className="text-zinc-500">Thinking…</p>
        )}
        <span
          aria-hidden
          className="inline-block h-4 w-1.5 animate-pulse rounded-sm bg-zinc-400 align-text-bottom"
        />
      </div>
    </div>
  );
}
