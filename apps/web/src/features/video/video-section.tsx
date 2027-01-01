'use client';

import type { JobRunDto, LessonVideo } from '@app/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MonitorPlay, RefreshCw, Video } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
import { CardIconTitle } from '@/features/lessons/section-heading';
import { activeChapterIndex, formatClock } from './chapters';

/**
 * The lesson's narrated video. Videos are made on request (rendering takes a while and runs a
 * local voice model), so without one the learner gets a "Create video" button.
 */
export function VideoSection({
  lessonId,
  video,
  job,
  enabled,
}: {
  lessonId: string;
  video: LessonVideo | null;
  job: JobRunDto | null;
  enabled: boolean;
}) {
  const cache = useQueryClient();
  const create = useMutation({
    mutationFn: (force: boolean) => learningApi.createVideo(lessonId, force),
    onSettled: () => void cache.invalidateQueries({ queryKey: learningKeys.lesson(lessonId) }),
  });
  const active = job !== null && isJobActive(job);
  const busy = active || create.isPending;
  // 409 without force means a video already exists (e.g. made in another tab): the refetch shows it.
  const error =
    create.error instanceof ApiClientError && create.error.code === 'CONFLICT' && !video
      ? null
      : create.error;

  const progress = busy && (
    <div className="space-y-2 rounded-lg bg-zinc-50 p-3 text-sm text-zinc-600" aria-live="polite">
      <p>
        {video ? 'Re-recording the video' : 'Making the video'}
        {active && job.message ? ` · ${job.message}` : '…'}
      </p>
      {active && <JobProgressBar job={job} />}
      <p className="text-xs">
        The first video can take a minute or two while the voice model downloads.
      </p>
    </div>
  );

  return (
    <Card id="video" className="scroll-mt-24">
      <CardHeader>
        <CardIconTitle icon={<MonitorPlay />}>Video</CardIconTitle>
        {!video && (
          <CardDescription>Watch this lesson as a narrated video with chapters.</CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {video && <VideoPlayer key={video.id} video={video} />}
        {progress}
        {!busy && !enabled && !video && (
          <p className="text-zinc-500">Videos need text-to-speech on the server (TTS_PROVIDER).</p>
        )}
        {!busy && job?.status === 'failed' && (
          <p className="text-zinc-500">
            {video ? 'Re-recording failed: ' : 'The video could not be made: '}
            {job.error ?? 'unknown error.'}
          </p>
        )}
        {error && (
          <p role="alert" className="text-red-700">
            {error.message}
          </p>
        )}
        {!busy && enabled && (
          <div className="flex flex-wrap gap-2">
            {video ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (window.confirm('Record this video again? The current one is replaced.'))
                    create.mutate(true);
                }}
              >
                <RefreshCw aria-hidden />
                Re-record
              </Button>
            ) : (
              <Button size="sm" onClick={() => create.mutate(false)}>
                <Video aria-hidden />
                {job?.status === 'failed' ? 'Try again' : 'Create video'}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function VideoPlayer({ video }: { video: LessonVideo }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [timeMs, setTimeMs] = useState(0);
  const current = activeChapterIndex(video.scenes, timeMs);

  const seek = (startMs: number) => {
    const element = ref.current;
    if (!element) return;
    element.currentTime = startMs / 1000;
    setTimeMs(startMs);
    // play() rejects when autoplay is blocked; the learner can press play themselves.
    element.play().catch(() => undefined);
  };

  return (
    <div className="space-y-3">
      <video
        ref={ref}
        controls
        preload="metadata"
        poster={video.thumbnailUrl ?? undefined}
        src={video.videoUrl}
        onTimeUpdate={(e) => setTimeMs(e.currentTarget.currentTime * 1000)}
        className="aspect-video w-full rounded-lg bg-zinc-950"
      >
        {video.captionsUrl && (
          <track kind="captions" srcLang="en" label="English" src={video.captionsUrl} />
        )}
      </video>
      {video.scenes.length > 0 && (
        <nav aria-label="Video chapters">
          <p className="mb-2 text-xs font-bold tracking-wide text-zinc-500 uppercase">Chapters</p>
          <ol className="space-y-0.5">
            {video.scenes.map((scene, i) => (
              <li key={scene.index}>
                <button
                  type="button"
                  onClick={() => seek(scene.startMs)}
                  aria-current={i === current ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-baseline gap-3 rounded-lg px-3 py-2 text-left text-zinc-700 hover:bg-zinc-50',
                    'focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none',
                    i === current && 'bg-brand-50 font-semibold text-brand-700 hover:bg-brand-50',
                  )}
                >
                  <span className="w-12 shrink-0 font-mono text-xs text-zinc-500 tabular-nums">
                    {formatClock(scene.startMs)}
                  </span>
                  <span>{scene.heading}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <p className="text-xs text-zinc-500">
        {formatClock(video.durationMs)} · Narration: {video.voice} · Script:{' '}
        {video.method === 'llm' ? 'written by the model' : 'from the lecture'}
      </p>
    </div>
  );
}
