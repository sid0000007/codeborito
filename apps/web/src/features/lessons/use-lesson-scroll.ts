'use client';

import { type RefObject, useEffect, useState } from 'react';

/** Offset below the sticky top bar at which a section counts as the one being read. */
const ACTIVE_OFFSET = 120;

/**
 * Follows window scroll through the reading column: how far through it the reader is (0–1) and
 * which of the given section ids is the current one (the last whose top has passed the offset).
 */
export function useLessonScroll(
  column: RefObject<HTMLElement | null>,
  ids: string[],
): { progress: number; activeId: string | null } {
  const [progress, setProgress] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const key = ids.join('|');

  useEffect(() => {
    const sectionIds = key ? key.split('|') : [];
    let frame = 0;
    const measure = () => {
      frame = 0;
      const el = column.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const scrollable = rect.height - window.innerHeight;
        const value = scrollable <= 0 ? 1 : -rect.top / scrollable;
        setProgress(Math.min(1, Math.max(0, value)));
      }
      let current: string | null = sectionIds[0] ?? null;
      for (const id of sectionIds) {
        const target = document.getElementById(id);
        if (target && target.getBoundingClientRect().top <= ACTIVE_OFFSET) current = id;
      }
      // At the very bottom the last section is current even if it is too short to reach the top.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2)
        current = sectionIds[sectionIds.length - 1] ?? current;
      setActiveId(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [column, key]);

  return { progress, activeId };
}
