/** Formats a time in milliseconds as m:ss (or h:mm:ss from one hour on). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Index of the chapter playing at `timeMs` (the last one started), or -1 when none has started. */
export function activeChapterIndex(
  chapters: readonly { startMs: number }[],
  timeMs: number,
): number {
  let active = -1;
  chapters.forEach((chapter, i) => {
    if (chapter.startMs <= timeMs) active = i;
  });
  return active;
}
