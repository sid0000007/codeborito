'use client';

import type { LectureSpecDto, LessonDetail, LessonProgressInput } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CircleCheck,
  CircleOff,
  Clock,
  FileCode,
  GitCommit,
  Lightbulb,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, isJobActive } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { Callout } from '@/features/lessons/callout';
import { type InlineSegment, lineRange, parseBody, parseInline } from '@/features/lessons/format';
import { LessonRail, MobileToc, type TocItem } from '@/features/lessons/lesson-rail';
import { LessonToolbar } from '@/features/lessons/lesson-toolbar';
import { SectionHeading } from '@/features/lessons/section-heading';
import { useLessonScroll } from '@/features/lessons/use-lesson-scroll';
import { DiagramsSection, diagramsVisible } from '@/features/diagrams/diagrams-section';
import { SimulationSection, simulationVisible } from '@/features/simulations/simulation-section';
import { VideoSection } from '@/features/video/video-section';
import { errorText, LOCAL_AI_SETUP, localizedMessage } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';

type Lecture = NonNullable<LessonDetail['lecture']>;
type Section = LectureSpecDto['sections'][number];
type Score = { correct: number; total: number };

const sectionId = (index: number) => `section-${index + 1}`;

/** The page's sections in reading order, for "On this page" and the reading position. */
function tocItems(data: LessonDetail | undefined): TocItem[] {
  if (!data) return [];
  const items: TocItem[] = [];
  if (data.lesson.reason) items.push({ id: 'why', label: 'Why this lesson' });
  const spec = data.lecture?.spec;
  if (!spec) return items;
  items.push({ id: 'overview', label: 'Overview' });
  spec.sections.forEach((section, i) => items.push({ id: sectionId(i), label: section.heading }));
  items.push({ id: 'video', label: 'Video' });
  if (diagramsVisible(data.diagrams, data.diagramJob))
    items.push({ id: 'diagrams', label: 'Diagrams' });
  if (simulationVisible(data.simulation, data.simulationJob))
    items.push({ id: 'simulation', label: 'Simulation' });
  if (spec.takeaways.length > 0) items.push({ id: 'takeaways', label: 'Takeaways' });
  if (spec.quiz.length > 0) items.push({ id: 'quiz', label: 'Check your understanding' });
  if (spec.sources.length > 0) items.push({ id: 'sources', label: 'Sources' });
  return items;
}

/** Reading time of the lecture text at ~200 words per minute. */
function readingMinutes(spec: LectureSpecDto): number {
  const text = [
    spec.summary,
    ...spec.objectives,
    ...spec.sections.flatMap((s) => [s.heading, s.body, s.code?.note ?? '']),
    ...spec.takeaways,
  ].join(' ');
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

export default function LessonPage() {
  const { id } = useParams<{ id: string }>();
  useJobEvents();
  const cache = useQueryClient();
  const mode = useLocalMode();
  // Local CLI without an AI: lectures cannot be written, so none is requested.
  const aiOff = mode.kind === 'local' && !mode.info.ai.configured;
  const detail = useQuery({
    queryKey: learningKeys.lesson(id),
    queryFn: ({ signal }) => learningApi.lesson(id, signal),
  });
  const repositoryId = detail.data?.repository.id;
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: learningKeys.lesson(id) });
    if (repositoryId)
      void cache.invalidateQueries({ queryKey: learningKeys.lessons(repositoryId) });
  };
  const generate = useMutation({
    mutationFn: () => learningApi.generateLecture(id),
    onSettled: refresh,
  });
  const regenerate = useMutation({
    mutationFn: () => learningApi.regenerateLecture(id),
    onSettled: refresh,
  });
  const progress = useMutation({
    mutationFn: (input: LessonProgressInput) => learningApi.saveProgress(id, input),
    onSuccess: refresh,
  });

  const data = detail.data;
  const job = data?.job ?? null;
  const jobActive = job !== null && isJobActive(job);
  const spec = data?.lecture?.spec ?? null;

  // Reading progress and the current section follow window scroll through the reading column.
  const column = useRef<HTMLElement>(null);
  const toc = tocItems(data);
  const scroll = useLessonScroll(
    column,
    toc.map((item) => item.id),
  );

  // Lazy generation: the first visit asks for a lecture. Failures are never retried automatically.
  const requested = useRef(false);
  // Waits for the mode so a local CLI without an AI never queues a job that must fail.
  useEffect(() => {
    if (!data || requested.current || mode.kind === 'pending' || aiOff) return;
    if (data.lecture === null && !jobActive && job?.status !== 'failed') {
      requested.current = true;
      generate.mutate();
    }
  }, [data, job, jobActive, generate, mode.kind, aiOff]);

  // The first time a lecture is shown, the lesson counts as started.
  const started = useRef(false);
  useEffect(() => {
    if (!data || !spec || data.lesson.progress || started.current) return;
    started.current = true;
    progress.mutate({ status: 'in_progress' });
  }, [data, spec, progress]);

  if (detail.isPending) return <LoadingState label="Loading lesson" />;
  if (detail.error)
    return (
      <ErrorState
        title="Lesson unavailable"
        message={errorText(detail.error, mode)}
        onRetry={() => void detail.refetch()}
      />
    );

  const { lesson, repository, prerequisites, lecture } = detail.data;
  const busy = jobActive || generate.isPending || regenerate.isPending;
  // 409 means a lecture already exists (e.g. generated in another tab): the refetch shows it.
  const generateError =
    generate.error instanceof ApiClientError && generate.error.code === 'CONFLICT'
      ? null
      : generate.error;
  const mutationError = generateError ?? regenerate.error ?? progress.error;
  // Without an AI a failed lecture job is expected: the notice below explains it instead.
  const failed =
    aiOff && !spec
      ? null
      : !busy && job?.status === 'failed'
        ? (job.error ?? 'The lecture could not be generated.')
        : !busy && lecture?.status === 'failed'
          ? (lecture.error ?? 'The lecture could not be generated.')
          : null;
  const failure = failed && localizedMessage(failed, mode);
  const completed = lesson.progress?.status === 'completed';
  const tutorHref = `/repositories/${repository.id}/tutor?q=${encodeURIComponent(
    `Explain ${lesson.title} in my code`,
  )}`;

  return (
    <div className="grid grid-cols-1 pb-20 md:pb-0 xl:grid-cols-[minmax(0,720px)_256px] xl:justify-between xl:gap-12">
      <article ref={column} className="min-w-0">
        <header className="space-y-4 border-b border-zinc-200 pb-6 sm:pb-8">
          <p className="text-[15px] text-zinc-600">
            {lesson.phase.name} · <span className="break-all">{repository.fullName}</span>
          </p>
          <h1 className="text-[32px] leading-tight font-semibold tracking-tight break-words text-zinc-900 sm:text-[40px]">
            {lesson.title}
          </h1>
          {lesson.description && <p className="text-article text-zinc-600">{lesson.description}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-500">
            {spec && (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-4" aria-hidden />
                {readingMinutes(spec)} min read
              </span>
            )}
            {lecture && (
              <span className="inline-flex items-center gap-1.5">
                <GitCommit className="size-4" aria-hidden />
                <span className="sr-only">Commit</span>
                <span className="font-mono text-[13px]">{lecture.commitSha.slice(0, 7)}</span>
              </span>
            )}
            {completed && <Badge variant="success">Completed</Badge>}
            {lesson.status === 'retired' && <Badge>No longer used in the code</Badge>}
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              disabled={busy || aiOff}
              onClick={() => regenerate.mutate()}
            >
              <RefreshCw aria-hidden />
              Regenerate
            </Button>
          </div>
        </header>

        <div className="mt-8 space-y-8">
          {mutationError && (
            <ErrorState title="Request failed" message={errorText(mutationError, mode)} />
          )}

          {busy && (
            <Callout
              icon={Sparkles}
              title={spec ? 'Writing a new version…' : 'Writing your lecture…'}
              aria-live="polite"
            >
              <div className="space-y-3">
                <p>
                  The lecture is generated from this repository’s code. This page updates when it is
                  ready.
                </p>
                {job && jobActive ? (
                  <div className="space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <JobStatusBadge job={job} />
                      {job.message && <span className="text-zinc-500">{job.message}</span>}
                    </div>
                    <JobProgressBar job={job} />
                  </div>
                ) : (
                  <LoadingState label="Starting" className="justify-start py-1" />
                )}
              </div>
            </Callout>
          )}
          {aiOff && !busy && (
            <Callout tone="amber" icon={CircleOff} title="AI is off" role="status">
              {spec
                ? 'This lecture was written earlier; it can’t be updated without an AI. '
                : 'Lectures are written by an AI, so this lesson has no lecture yet. '}
              The detected phase and lessons work without one. {LOCAL_AI_SETUP}
            </Callout>
          )}
          {failure && (
            <ErrorState
              title="Lecture generation failed"
              message={failure}
              onRetry={() => regenerate.mutate()}
            />
          )}
          {lecture?.outdated && !busy && (
            <Callout
              tone="amber"
              icon={AlertTriangle}
              title="The code changed since this lecture was written"
              action={
                <Button size="sm" disabled={aiOff} onClick={() => regenerate.mutate()}>
                  <RefreshCw aria-hidden />
                  Update the lecture
                </Button>
              }
            >
              Commit{' '}
              <span className="font-mono text-[13px]">
                {lecture.outdated.latestCommitSha.slice(0, 7)}
              </span>{' '}
              changed {lecture.outdated.changedPaths.length === 1 ? 'a file' : 'files'} it teaches
              from:{' '}
              {lecture.outdated.changedPaths.slice(0, 5).map((p, i) => (
                <span key={p}>
                  {i > 0 && ', '}
                  <span className="font-mono text-[13px] break-all">{p}</span>
                </span>
              ))}
              {lecture.outdated.changedPaths.length > 5 &&
                ` and ${lecture.outdated.changedPaths.length - 5} more`}
              .
            </Callout>
          )}

          {(lesson.reason || prerequisites.length > 0) && (
            <div className="space-y-4">
              {lesson.reason && (
                <Callout
                  id="why"
                  className="scroll-mt-24"
                  icon={Lightbulb}
                  titleAs="h2"
                  title="Why this lesson"
                >
                  <p>{lesson.reason}</p>
                </Callout>
              )}
              {prerequisites.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-semibold text-zinc-600">Before this:</span>
                  {prerequisites.map((p) =>
                    p.lessonId ? (
                      <Link
                        key={p.key}
                        href={`/lessons/${p.lessonId}`}
                        className="inline-flex min-h-8 items-center rounded-full border border-zinc-200 bg-white px-3 py-1 text-[13px] font-semibold text-zinc-700 transition-colors hover:border-brand-500 hover:text-brand-600 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
                      >
                        {p.name}
                      </Link>
                    ) : (
                      <span
                        key={p.key}
                        title="Not in this repo yet"
                        className="inline-flex min-h-8 items-center rounded-full border border-dashed border-zinc-300 px-3 py-1 text-[13px] text-zinc-400"
                      >
                        {p.name}
                        <span className="sr-only"> (not in this repo yet)</span>
                      </span>
                    ),
                  )}
                </div>
              )}
            </div>
          )}

          {spec && toc.length > 1 && <MobileToc items={toc} activeId={scroll.activeId} />}

          {spec && lecture && (
            <LectureView
              key={lecture.id}
              lecture={lecture}
              spec={spec}
              diagrams={detail.data.diagrams}
              diagramJob={detail.data.diagramJob}
              simulation={detail.data.simulation}
              simulationJob={detail.data.simulationJob}
              lessonId={lesson.id}
              video={detail.data.video}
              videoJob={detail.data.videoJob}
              videoEnabled={detail.data.videoEnabled}
              completed={completed}
              progress={lesson.progress}
              saving={progress.isPending}
              onComplete={(score) =>
                progress.mutate({
                  status: 'completed',
                  ...(score ? { quizCorrect: score.correct, quizTotal: score.total } : {}),
                })
              }
            />
          )}
        </div>

        <LessonToolbar
          tutorHref={tutorHref}
          hasDiagrams={toc.some((item) => item.id === 'diagrams')}
          hasSimulation={toc.some((item) => item.id === 'simulation')}
          hasQuiz={toc.some((item) => item.id === 'quiz')}
        />
      </article>

      <LessonRail
        tutorHref={tutorHref}
        progress={scroll.progress}
        items={toc}
        activeId={scroll.activeId}
      />
    </div>
  );
}

function Segments({ segments }: { segments: InlineSegment[] }) {
  return segments.map((seg, i) =>
    seg.kind === 'code' ? (
      <code
        key={i}
        className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] break-words text-zinc-800"
      >
        {seg.text}
      </code>
    ) : (
      <span key={i}>{seg.text}</span>
    ),
  );
}

const Inline = ({ text }: { text: string }) => <Segments segments={parseInline(text)} />;

/** Lecture prose: 17/28 article text with spaced paragraphs. */
function Body({ text }: { text: string }) {
  return (
    <div className="space-y-5 text-article text-zinc-700">
      {parseBody(text).map((paragraph, i) => (
        <p key={i} className="whitespace-pre-line">
          <Segments segments={paragraph} />
        </p>
      ))}
    </div>
  );
}

function CodeBlock({ code }: { code: NonNullable<Section['code']> }) {
  const lines = code.content.replace(/\n$/, '').split('\n');
  return (
    <figure className="space-y-2">
      <div className="overflow-hidden rounded-xl border border-zinc-200">
        <figcaption className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5">
          <FileCode className="size-4 shrink-0 text-brand-500" aria-hidden />
          <span className="min-w-0 truncate font-mono text-[13px] font-semibold text-zinc-800">
            {code.path}
          </span>
          <span className="ml-auto shrink-0 text-xs text-zinc-500">
            lines {lineRange(code.startLine, code.endLine)}
          </span>
        </figcaption>
        <pre className="overflow-x-auto bg-white py-3 font-mono text-[13px] leading-5 text-zinc-800">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              <span className="w-12 shrink-0 pr-4 text-right text-zinc-400 select-none">
                {code.startLine + i}
              </span>
              <span className="pr-4 whitespace-pre">{line}</span>
            </div>
          ))}
        </pre>
      </div>
      {code.note && (
        <p className="text-sm text-zinc-600">
          <Inline text={code.note} />
        </p>
      )}
    </figure>
  );
}

function LectureView({
  lecture,
  spec,
  diagrams,
  diagramJob,
  simulation,
  simulationJob,
  lessonId,
  video,
  videoJob,
  videoEnabled,
  completed,
  progress,
  saving,
  onComplete,
}: {
  lecture: Lecture;
  spec: LectureSpecDto;
  diagrams: LessonDetail['diagrams'];
  diagramJob: LessonDetail['diagramJob'];
  simulation: LessonDetail['simulation'];
  simulationJob: LessonDetail['simulationJob'];
  lessonId: string;
  video: LessonDetail['video'];
  videoJob: LessonDetail['videoJob'];
  videoEnabled: boolean;
  completed: boolean;
  progress: LessonDetail['lesson']['progress'];
  saving: boolean;
  onComplete: (score: Score | null) => void;
}) {
  const [score, setScore] = useState<Score | null>(null);
  return (
    <div className="space-y-12">
      <section id="overview" className="scroll-mt-24 space-y-5">
        <SectionHeading>Overview</SectionHeading>
        <Body text={spec.summary} />
        {spec.objectives.length > 0 && (
          <div className="rounded-xl border border-zinc-200 p-4 sm:p-5">
            <p className="mb-3 text-xs font-bold tracking-wide text-brand-600 uppercase">
              You will learn to
            </p>
            <ul className="space-y-2.5">
              {spec.objectives.map((o, i) => (
                <li key={i} className="flex gap-3 text-[15px] leading-6 text-zinc-700">
                  <Check className="mt-1 size-4 shrink-0 text-brand-500" aria-hidden />
                  <span className="min-w-0">
                    <Inline text={o} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {spec.sections.map((section, i) => (
        <section key={i} id={sectionId(i)} className="scroll-mt-24 space-y-5">
          <SectionHeading>{section.heading}</SectionHeading>
          <Body text={section.body} />
          {section.code && <CodeBlock code={section.code} />}
        </section>
      ))}

      <VideoSection lessonId={lessonId} video={video} job={videoJob} enabled={videoEnabled} />

      <DiagramsSection diagrams={diagrams} job={diagramJob} />

      <SimulationSection simulation={simulation} job={simulationJob} />

      {spec.takeaways.length > 0 && (
        <Card id="takeaways" className="scroll-mt-24">
          <CardHeader>
            <CardTitle>Takeaways</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-3">
              {spec.takeaways.map((t, i) => (
                <li key={i} className="flex gap-3 text-[15px] leading-6 text-zinc-700">
                  <CircleCheck className="mt-0.5 size-5 shrink-0 text-brand-500" aria-hidden />
                  <span className="min-w-0">
                    <Inline text={t} />
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {spec.quiz.length > 0 && <Quiz quiz={spec.quiz} onChecked={setScore} />}

      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:flex-row sm:items-center sm:p-5">
        {completed ? (
          <p className="flex items-center gap-2 text-[15px] font-semibold text-emerald-700">
            <CircleCheck className="size-5 shrink-0" aria-hidden />
            <span>
              Completed
              {progress?.quizTotal
                ? ` · quiz ${progress.quizCorrect ?? 0}/${progress.quizTotal}`
                : ''}
              {progress?.completedAt
                ? ` · ${new Date(progress.completedAt).toLocaleDateString()}`
                : ''}
            </span>
          </p>
        ) : (
          <p className="text-[15px] text-zinc-700">
            {score
              ? `Quiz score ${score.correct}/${score.total} will be saved.`
              : 'Finished reading?'}
          </p>
        )}
        {(!completed || score) && (
          <Button
            className="w-full sm:ml-auto sm:w-auto"
            disabled={saving}
            onClick={() => onComplete(score)}
          >
            {completed ? 'Save quiz score' : 'Mark as complete'}
          </Button>
        )}
      </div>

      {spec.sources.length > 0 && (
        <section id="sources" className="scroll-mt-24 space-y-4">
          <div className="space-y-1">
            <SectionHeading>Sources</SectionHeading>
            <p className="text-sm text-zinc-500">
              Code the lecture was written from.{' '}
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="size-1.5 rounded-full bg-brand-500" />
                cited in the text
              </span>
            </p>
          </div>
          <ul className="flex flex-wrap gap-2">
            {spec.sources.map((s) => (
              <li
                key={`${s.path}:${s.startLine}:${s.endLine}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 font-mono text-xs text-zinc-700"
              >
                <FileCode className="size-3.5 shrink-0 text-zinc-400" aria-hidden />
                <span className="min-w-0 break-all">
                  {s.path}:{lineRange(s.startLine, s.endLine)}
                </span>
                {s.cited && (
                  <span
                    title="Cited in the lecture"
                    className="size-1.5 shrink-0 rounded-full bg-brand-500"
                  >
                    <span className="sr-only">(cited)</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-xs text-zinc-500">
        Lecture v{lecture.version} · {lecture.model ?? 'unknown model'} · commit{' '}
        <span className="font-mono">{lecture.commitSha.slice(0, 7)}</span> ·{' '}
        {new Date(lecture.createdAt).toLocaleString()}
      </p>
    </div>
  );
}

function Quiz({
  quiz,
  onChecked,
}: {
  quiz: LectureSpecDto['quiz'];
  onChecked: (score: Score) => void;
}) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => quiz.map(() => null));
  const [checked, setChecked] = useState(false);
  const correct = quiz.filter((q, i) => answers[i] === q.answer).length;

  const check = () => {
    setChecked(true);
    onChecked({ correct, total: quiz.length });
  };

  return (
    <Card id="quiz" className="scroll-mt-24">
      <CardHeader>
        <h2 className="text-xs font-bold tracking-wide text-brand-600 uppercase">
          Check your understanding
        </h2>
        <p className="text-sm text-zinc-500" aria-live="polite">
          {checked
            ? `You got ${correct} of ${quiz.length} right.`
            : `${quiz.length} question${quiz.length === 1 ? '' : 's'} about this lesson.`}
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {quiz.map((q, qi) => {
          const isRight = answers[qi] === q.answer;
          return (
            <fieldset key={qi} className="space-y-2.5">
              <legend className="mb-2 text-[15px] leading-6 font-semibold text-zinc-900">
                {qi + 1}. <Inline text={q.question} />
              </legend>
              {q.options.map((option, oi) => {
                const selected = answers[qi] === oi;
                return (
                  <label
                    key={oi}
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-[15px] leading-6 text-zinc-700 transition-colors',
                      'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500',
                      checked && oi === q.answer
                        ? 'border-emerald-300 bg-emerald-50'
                        : checked && selected
                          ? 'border-red-300 bg-red-50'
                          : selected
                            ? 'border-brand-500 bg-brand-50'
                            : 'border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50',
                    )}
                  >
                    <input
                      type="radio"
                      name={`q${qi}`}
                      className="mt-1.5 size-4 shrink-0 accent-brand-600"
                      checked={selected}
                      onChange={() => {
                        setChecked(false);
                        setAnswers((prev) => prev.map((a, i) => (i === qi ? oi : a)));
                      }}
                    />
                    <span className="min-w-0">
                      <Inline text={option} />
                    </span>
                  </label>
                );
              })}
              {checked && (
                <p
                  className={cn('text-sm leading-6', isRight ? 'text-emerald-700' : 'text-red-700')}
                >
                  <span className="font-semibold">
                    {isRight
                      ? 'Correct. '
                      : answers[qi] === null
                        ? 'Not answered. '
                        : 'Incorrect. '}
                  </span>
                  <span className="text-zinc-700">
                    <Inline text={q.explanation} />
                  </span>
                </p>
              )}
            </fieldset>
          );
        })}
        <Button
          className="w-full sm:w-auto"
          disabled={answers.every((a) => a === null)}
          onClick={check}
        >
          Check answers
        </Button>
      </CardContent>
    </Card>
  );
}
