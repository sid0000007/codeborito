'use client';

import {
  type CompiledSimulation,
  compileSimulation,
  defaultInputs,
  type Inputs,
  runSimulation,
  type Trace,
  type Value,
} from '@app/simulation-engine';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { canAdvance, clampCursor } from './player-state';

const FRAME_MS = 1100;
/** With reduced motion, playback still works but advances at half speed. */
const REDUCED_FRAME_MS = 2200;

type Compiled = { sim: CompiledSimulation; error: null } | { sim: null; error: string };

function compile(spec: unknown): Compiled {
  try {
    return { sim: compileSimulation(spec), error: null };
  } catch (error) {
    return { sim: null, error: error instanceof Error ? error.message : String(error) };
  }
}

const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
function subscribeReducedMotion(onChange: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(reducedMotionQuery).matches,
    () => false,
  );
}

export interface SimulationPlayer {
  sim: CompiledSimulation;
  inputs: Inputs;
  setInput: (variable: string, value: Value) => void;
  trace: Trace;
  /** -1 is the initial state, before step 1. */
  cursor: number;
  playing: boolean;
  play: () => void;
  pause: () => void;
  next: () => void;
  back: () => void;
  reset: () => void;
  seek: (cursor: number) => void;
}

/**
 * Compiles a simulation spec once, runs it for the current inputs (pure and fast, so on every
 * input change) and drives playback over the resulting frames.
 */
export function useSimulation(
  spec: unknown,
): { player: SimulationPlayer; error: null } | { player: null; error: string } {
  const compiled = useMemo(() => compile(spec), [spec]);
  const [inputs, setInputs] = useState<Inputs>(() =>
    compiled.sim ? defaultInputs(compiled.sim) : {},
  );
  const [cursor, setCursor] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const reducedMotion = usePrefersReducedMotion();

  const trace = useMemo(
    () => (compiled.sim ? runSimulation(compiled.sim, inputs) : null),
    [compiled, inputs],
  );
  const frameCount = trace?.frames.length ?? 0;

  // Playback: one timer per frame, so pausing or seeking simply replaces it.
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(
      () => {
        const nextCursor = clampCursor(cursor + 1, frameCount);
        setCursor(nextCursor);
        if (!canAdvance(nextCursor, frameCount)) setPlaying(false);
      },
      reducedMotion ? REDUCED_FRAME_MS : FRAME_MS,
    );
    return () => clearTimeout(timer);
  }, [playing, cursor, frameCount, reducedMotion]);

  const setInput = useCallback((variable: string, value: Value) => {
    setInputs((prev) => ({ ...prev, [variable]: value }));
    setCursor(-1);
    setPlaying(false);
  }, []);
  const play = useCallback(() => {
    if (frameCount === 0) return;
    // Playing from the end starts over.
    if (!canAdvance(cursor, frameCount)) setCursor(-1);
    setPlaying(true);
  }, [cursor, frameCount]);
  const pause = useCallback(() => setPlaying(false), []);
  const seek = useCallback(
    (to: number) => {
      setPlaying(false);
      setCursor(clampCursor(to, frameCount));
    },
    [frameCount],
  );
  const next = useCallback(() => seek(cursor + 1), [seek, cursor]);
  const back = useCallback(() => seek(cursor - 1), [seek, cursor]);
  const reset = useCallback(() => seek(-1), [seek]);

  if (!compiled.sim || !trace) return { player: null, error: compiled.error ?? 'Unknown error' };
  return {
    player: {
      sim: compiled.sim,
      inputs,
      setInput,
      trace,
      cursor: clampCursor(cursor, frameCount),
      playing,
      play,
      pause,
      next,
      back,
      reset,
      seek,
    },
    error: null,
  };
}
