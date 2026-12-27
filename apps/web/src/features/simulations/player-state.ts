import type { Frame, SimControl, Trace, Value } from '@app/simulation-engine';

/** Cursor -1 is the initial state, before the first step; otherwise an index into the frames. */
export const clampCursor = (cursor: number, frameCount: number) =>
  Math.max(-1, Math.min(frameCount - 1, Math.floor(cursor)));

export const frameAt = (trace: Trace, cursor: number): Frame | null =>
  cursor >= 0 ? (trace.frames[cursor] ?? null) : null;

/** Variable values shown at a cursor position. */
export const stateAt = (trace: Trace, cursor: number): Record<string, Value> =>
  frameAt(trace, cursor)?.state ?? trace.initial;

/** Variables in the state panel: the spec's watch list (when it names known variables) or all. */
export function shownVariables(watch: string[], state: Record<string, Value>): string[] {
  const watched = watch.filter((name) => name in state);
  return watched.length > 0 ? watched : Object.keys(state);
}

/** Actors involved in a frame: the acting actor and both ends of its message. */
export function activeActors(frame: Frame | null): Set<string> {
  const active = new Set<string>();
  if (!frame) return active;
  if (frame.actor) active.add(frame.actor);
  if (frame.message) {
    active.add(frame.message.from);
    active.add(frame.message.to);
  }
  return active;
}

/** The values a slider can take, from min to max in `step` increments (max always included). */
export function sliderValues(
  control: Pick<SimControl, 'min' | 'max' | 'step'>,
  cap = 200,
): number[] {
  const min = control.min ?? 0;
  const max = control.max ?? min;
  const step = control.step && control.step > 0 ? control.step : 1;
  if (max <= min) return [min];
  const values: number[] = [];
  for (let i = 0; values.length < cap; i++) {
    const v = Math.round((min + i * step) * 1e9) / 1e9;
    if (v >= max) break;
    values.push(v);
  }
  values.push(max);
  return values;
}

/** Whether playback can go on from a cursor. */
export const canAdvance = (cursor: number, frameCount: number) => cursor < frameCount - 1;
