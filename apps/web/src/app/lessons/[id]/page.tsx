'use client';

import type { LectureSpecDto, LessonDetail, LessonProgressInput } from '@app/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { ApiClientError } from '@/lib/api-client';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, JobStatusBadge, isJobActive } from '@/features/jobs/job-status';
import { useJobEvents } from '@/features/jobs/use-job-events';
import { type InlineSegment, lineRange, parseBody, parseInline } from '@/features/lessons/format';
import { DiagramsSection } from '@/features/diagrams/diagrams-section';
import { SimulationSection } from '@/features/simulations/simulation-section';
import { VideoSection } from '@/features/video/video-section';
import { errorText, LOCAL_AI_SETUP, localizedMessage } from '@/features/local/mode';
import { useLocalMode } from '@/features/local/use-local-mode';

type Lecture = NonNullable<LessonDetail['lecture']>;
type Section = LectureSpecDto['sections'][number];
type Score = { correct: number; total: number };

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

  return (
    <>
      <PageHeader
        title={lesson.title}
        description={`${lesson.phase.name} · ${repository.fullName}`}
        actions={
          <div className="flex items-center gap-3">
            {lesson.progress?.status === 'completed' && <Badge variant="success">Completed</Badge>}
            {lesson.status === 'retired' && <Badge>No longer used in the code</Badge>}
            <Link
              href={`/repositories/${repository.id}/tutor?q=${encodeURIComponent(
                `Explain ${lesson.title} in my code`,
              )}`}
              className="inline-flex h-10 items-center rounded-md border border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-900 hover:bg-zinc-100"
            >
              Ask the tutor
            </Link>
            <Button
              variant="secondary"
              disabled={busy || aiOff}
              onClick={() => regenerate.mutate()}
            >
              Regenerate
            </Button>
          </div>
        }
      />
      <p className="mb-6 text-sm">
        <Link href={`/repositories/${repository.id}`} className="underline">
          ← {repository.fullName}
        </Link>
      </p>

      {mutationError && (
        <ErrorState
          className="mb-6"
          title="Request failed"
          message={errorText(mutationError, mode)}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {busy && (
            <Card>
              <CardHeader>
                <CardTitle>{spec ? 'Writing a new version…' : 'Writing your lecture…'}</CardTitle>
                <CardDescription>
                  The lecture is generated from this repository’s code. This page updates when it is
                  ready.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {job && jobActive ? (
                  <>
                    <div className="flex items-center gap-2">
                      <JobStatusBadge job={job} />
                      {job.message && <span className="text-zinc-500">{job.message}</span>}
                    </div>
                    <JobProgressBar job={job} />
                  </>
                ) : (
                  <LoadingState label="Starting" className="py-2" />
                )}
              </CardContent>
            </Card>
          )}
          {aiOff && !busy && (
            <Card role="status" className="border-amber-200 bg-amber-50">
              <CardHeader>
                <CardTitle>AI is off</CardTitle>
                <CardDescription className="text-amber-900">
                  {spec
                    ? 'This lecture was written earlier; it can’t be updated without an AI. '
                    : 'Lectures are written by an AI, so this lesson has no lecture yet. '}
                  The detected phase and lessons work without one. {LOCAL_AI_SETUP}
                </CardDescription>
              </CardHeader>
            </Card>
          )}
          {failure && (
            <ErrorState
              title="Lecture generation failed"
              message={failure}
              onRetry={() => regenerate.mutate()}
            />
          )}
          {lecture?.outdated && !busy && (
            <Card className="border-amber-300 bg-amber-50">
              <CardHeader>
                <CardTitle>The code changed since this lecture was written</CardTitle>
                <CardDescription>
                  Commit{' '}
                  <span className="font-mono">{lecture.outdated.latestCommitSha.slice(0, 7)}</span>{' '}
                  changed {lecture.outdated.changedPaths.length === 1 ? 'a file' : 'files'} it
                  teaches from:{' '}
                  {lecture.outdated.changedPaths.slice(0, 5).map((p, i) => (
                    <span key={p}>
                      {i > 0 && ', '}
                      <span className="font-mono">{p}</span>
                    </span>
                  ))}
                  {lecture.outdated.changedPaths.length > 5 &&
                    ` and ${lecture.outdated.changedPaths.length - 5} more`}
                  .
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button disabled={aiOff} onClick={() => regenerate.mutate()}>
                  Update the lecture
                </Button>
              </CardContent>
            </Card>
          )}
          {spec && lecture ? (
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
              completed={lesson.progress?.status === 'completed'}
              progress={lesson.progress}
              saving={progress.isPending}
              onComplete={(score) =>
                progress.mutate({
                  status: 'completed',
                  ...(score ? { quizCorrect: score.correct, quizTotal: score.total } : {}),
                })
              }
            />
          ) : (
            !busy &&
            !failure && (
              <Card>
                <CardHeader>
                  <CardDescription>{lesson.description}</CardDescription>
                </CardHeader>
              </Card>
            )
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Why this lesson</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-zinc-700">
              <p>{lesson.reason}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Prerequisites</CardTitle>
            </CardHeader>
            <CardContent>
              {prerequisites.length === 0 ? (
                <p className="text-sm text-zinc-500">None.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {prerequisites.map((p) => (
                    <li key={p.key}>
                      {p.lessonId ? (
                        <Link href={`/lessons/${p.lessonId}`} className="underline">
                          {p.name}
                        </Link>
                      ) : (
                        <>
                          {p.name}{' '}
                          <span className="text-xs text-zinc-500">not used in this repo yet</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {spec && (
            <Card>
              <CardHeader>
                <CardTitle>Sources</CardTitle>
                <CardDescription>Code the lecture was written from.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1">
                  {spec.sources.map((s) => (
                    <li
                      key={`${s.path}:${s.startLine}:${s.endLine}`}
                      className="flex items-center gap-2 font-mono text-xs text-zinc-600"
                    >
                      <span className="break-all">
                        {s.path}:{lineRange(s.startLine, s.endLine)}
                      </span>
                      {s.cited && <Badge variant="info">cited</Badge>}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Segments({ segments }: { segments: InlineSegment[] }) {
  return segments.map((seg, i) =>
    seg.kind === 'code' ? (
      <code key={i} className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em]">
        {seg.text}
      </code>
    ) : (
      <span key={i}>{seg.text}</span>
    ),
  );
}

const Inline = ({ text }: { text: string }) => <Segments segments={parseInline(text)} />;

function Body({ text }: { text: string }) {
  return parseBody(text).map((paragraph, i) => (
    <p key={i} className="whitespace-pre-line">
      <Segments segments={paragraph} />
    </p>
  ));
}

function CodeBlock({ code }: { code: NonNullable<Section['code']> }) {
  const lines = code.content.replace(/\n$/, '').split('\n');
  return (
    <figure className="space-y-2">
      <div className="overflow-hidden rounded-md border border-zinc-800">
        <figcaption className="bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-400">
          {code.path}:{lineRange(code.startLine, code.endLine)}
        </figcaption>
        <pre className="overflow-x-auto bg-zinc-950 py-2 font-mono text-xs leading-5 text-zinc-100">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              <span className="w-12 shrink-0 pr-3 text-right text-zinc-500 select-none">
                {code.startLine + i}
              </span>
              <span className="pr-3 whitespace-pre">{line}</span>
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
    <>
      <Card>
        <CardHeader>
          <CardTitle>Overview</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-zinc-800">
          <Body text={spec.summary} />
          {spec.objectives.length > 0 && (
            <div>
              <p className="mb-1 font-semibold">You will learn to</p>
              <ul className="ml-5 list-disc space-y-1">
                {spec.objectives.map((o, i) => (
                  <li key={i}>
                    <Inline text={o} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <VideoSection lessonId={lessonId} video={video} job={videoJob} enabled={videoEnabled} />

      {spec.sections.map((section, i) => (
        <Card key={i}>
          <CardHeader>
            <CardTitle>{section.heading}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-6 text-zinc-800">
            <Body text={section.body} />
            {section.code && <CodeBlock code={section.code} />}
          </CardContent>
        </Card>
      ))}

      <DiagramsSection diagrams={diagrams} job={diagramJob} />

      <SimulationSection simulation={simulation} job={simulationJob} />

      {spec.takeaways.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Takeaways</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="ml-5 list-disc space-y-1 text-sm text-zinc-800">
              {spec.takeaways.map((t, i) => (
                <li key={i}>
                  <Inline text={t} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {spec.quiz.length > 0 && <Quiz quiz={spec.quiz} onChecked={setScore} />}

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5 text-sm">
          {completed ? (
            <p className="text-emerald-700">
              Completed
              {progress?.quizTotal
                ? ` · quiz ${progress.quizCorrect ?? 0}/${progress.quizTotal}`
                : ''}
              {progress?.completedAt
                ? ` · ${new Date(progress.completedAt).toLocaleDateString()}`
                : ''}
            </p>
          ) : (
            <p className="text-zinc-600">
              {score
                ? `Quiz score ${score.correct}/${score.total} will be saved.`
                : 'Finished reading?'}
            </p>
          )}
          {(!completed || score) && (
            <Button className="ml-auto" disabled={saving} onClick={() => onComplete(score)}>
              {completed ? 'Save quiz score' : 'Mark as complete'}
            </Button>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-zinc-500">
        Lecture v{lecture.version} · {lecture.model ?? 'unknown model'} · commit{' '}
        <span className="font-mono">{lecture.commitSha.slice(0, 7)}</span> ·{' '}
        {new Date(lecture.createdAt).toLocaleString()}
      </p>
    </>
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
    <Card>
      <CardHeader>
        <CardTitle>Check your understanding</CardTitle>
        {checked && (
          <CardDescription>
            You got {correct} of {quiz.length} right.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {quiz.map((q, qi) => {
          const isRight = answers[qi] === q.answer;
          return (
            <fieldset key={qi} className="space-y-2">
              <legend className="mb-1 font-medium text-zinc-900">
                {qi + 1}. <Inline text={q.question} />
              </legend>
              {q.options.map((option, oi) => (
                <label
                  key={oi}
                  className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${
                    checked && oi === q.answer
                      ? 'border-emerald-300 bg-emerald-50'
                      : checked && answers[qi] === oi
                        ? 'border-red-300 bg-red-50'
                        : 'border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  <input
                    type="radio"
                    name={`q${qi}`}
                    className="mt-1"
                    checked={answers[qi] === oi}
                    onChange={() => {
                      setChecked(false);
                      setAnswers((prev) => prev.map((a, i) => (i === qi ? oi : a)));
                    }}
                  />
                  <span>
                    <Inline text={option} />
                  </span>
                </label>
              ))}
              {checked && (
                <p className={isRight ? 'text-emerald-700' : 'text-red-700'}>
                  {isRight ? 'Correct. ' : answers[qi] === null ? 'Not answered. ' : 'Incorrect. '}
                  <span className="text-zinc-700">
                    <Inline text={q.explanation} />
                  </span>
                </p>
              )}
            </fieldset>
          );
        })}
        <Button variant="secondary" disabled={answers.every((a) => a === null)} onClick={check}>
          Check answers
        </Button>
      </CardContent>
    </Card>
  );
}
