'use client';

import type { JobRunDto, LessonVideo } from '@app/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { learningApi, learningKeys } from '@/features/jobs/api';
import { JobProgressBar, isJobActive } from '@/features/jobs/job-status';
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
    <div className="space-y-2 text-sm text-zinc-500" aria-live="polite">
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
    <Card>
      <CardHeader>
        <CardTitle>Video</CardTitle>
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
        {error && <p className="text-red-700">{error.message}</p>}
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
                Re-record
              </Button>
            ) : (
              <Button size="sm" onClick={() => create.mutate(false)}>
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
        className="aspect-video w-full rounded-md bg-black"
      >
        {video.captionsUrl && (
          <track kind="captions" srcLang="en" label="English" src={video.captionsUrl} />
        )}
      </video>
      {video.scenes.length > 0 && (
        <nav aria-label="Video chapters">
          <ol className="space-y-1">
            {video.scenes.map((scene, i) => (
              <li key={scene.index}>
                <button
                  type="button"
                  onClick={() => seek(scene.startMs)}
                  aria-current={i === current ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-baseline gap-3 rounded-md px-2 py-1 text-left hover:bg-zinc-100',
                    'focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none',
                    i === current && 'bg-zinc-100 font-medium text-zinc-900',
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
