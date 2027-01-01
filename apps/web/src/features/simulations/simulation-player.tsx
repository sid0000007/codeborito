'use client';

import type { SimulationDto } from '@app/shared';
import { type SimActor, type SimControl, show, type Value } from '@app/simulation-engine';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Zap } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { RefList } from '@/features/diagrams/diagrams-section';
import { CardIconTitle } from '@/features/lessons/section-heading';
import { cn } from '@/lib/utils';
import {
  activeActors,
  canAdvance,
  frameAt,
  shownVariables,
  sliderValues,
  stateAt,
} from './player-state';
import { type SimulationPlayer as Player, useSimulation } from './use-simulation';

export function SimulationPlayer({ simulation }: { simulation: SimulationDto }) {
  const { player, error } = useSimulation(simulation.spec);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardIconTitle icon={<Zap />}>{simulation.title}</CardIconTitle>
          <Badge variant="primary">Simulation</Badge>
        </div>
        <CardDescription>
          {simulation.method === 'llm' ? 'Generated from the lecture' : 'Code walkthrough'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm text-zinc-800">
        <p className="text-[15px] leading-6 text-zinc-700">{simulation.goal}</p>
        {player ? (
          <PlayerBody player={player} />
        ) : (
          <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
            <p className="font-medium">This simulation could not be loaded.</p>
            <p className="mt-1 font-mono text-xs break-words text-zinc-500">{error}</p>
          </div>
        )}
        {simulation.refs.length > 0 && <RefList refs={simulation.refs} />}
      </CardContent>
    </Card>
  );
}

function PlayerBody({ player }: { player: Player }) {
  const { sim, trace, cursor } = player;
  const frame = frameAt(trace, cursor);
  const total = trace.frames.length;
  const atEnd = !canAdvance(cursor, total);

  // Arrow keys step through the run, except while a control has focus.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, select, textarea')) return;
    if (event.key === 'ArrowRight' && !atEnd) {
      event.preventDefault();
      player.next();
    } else if (event.key === 'ArrowLeft' && cursor > -1) {
      event.preventDefault();
      player.back();
    }
  };

  return (
    <div className="space-y-5" onKeyDown={onKeyDown}>
      {sim.spec.controls.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-3 rounded-lg bg-zinc-50 p-3 sm:p-4">
          {sim.spec.controls.map((control) => (
            <Control
              key={control.variable}
              control={control}
              value={player.inputs[control.variable]}
              onChange={(value) => player.setInput(control.variable, value)}
            />
          ))}
        </div>
      )}

      <Stage actors={sim.spec.actors} frame={frame} />

      <div className="rounded-lg border-l-[3px] border-brand-500 bg-brand-50 px-4 py-3">
        <p className="mb-1 text-xs font-bold tracking-wide text-brand-700 uppercase">
          {cursor < 0 ? `Ready · ${total} steps` : `Step ${cursor + 1} of ${total}`}
        </p>
        <p aria-live="polite" className="min-h-12 text-[15px] leading-6 text-zinc-800">
          {frame ? frame.narration : 'Press Play or Next to start the run.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Playback">
        <Button variant="ghost" size="sm" disabled={cursor < 0} onClick={player.reset}>
          <RotateCcw aria-hidden />
          Reset
        </Button>
        <Button variant="secondary" size="sm" disabled={cursor < 0} onClick={player.back}>
          <ChevronLeft aria-hidden />
          Back
        </Button>
        <Button
          size="sm"
          className="min-w-24"
          disabled={total === 0}
          aria-pressed={player.playing}
          onClick={player.playing ? player.pause : player.play}
        >
          {player.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          {player.playing ? 'Pause' : atEnd && cursor >= 0 ? 'Replay' : 'Play'}
        </Button>
        <Button variant="secondary" size="sm" disabled={atEnd} onClick={player.next}>
          Next
          <ChevronRight aria-hidden />
        </Button>
      </div>

      {trace.status !== 'ended' && (
        <p className="text-xs text-zinc-500">
          {trace.status === 'step-limit'
            ? 'This run was stopped after the step limit.'
            : `This run stopped early: ${trace.error ?? 'unknown error'}`}
        </p>
      )}

      <StatePanel
        watch={sim.spec.watch}
        state={stateAt(trace, cursor)}
        changed={frame?.changed ?? []}
        highlightKey={cursor}
      />

      {total > 0 && (
        <nav aria-label="Steps">
          <ol className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            <li>
              <TimelineButton current={cursor === -1} onClick={() => player.seek(-1)}>
                Start
              </TimelineButton>
            </li>
            {trace.frames.map((f) => (
              <li key={f.index}>
                <TimelineButton current={cursor === f.index} onClick={() => player.seek(f.index)}>
                  {f.index + 1}. {f.stepId}
                </TimelineButton>
              </li>
            ))}
          </ol>
        </nav>
      )}
    </div>
  );
}

function Control({
  control,
  value,
  onChange,
}: {
  control: SimControl;
  value: Value | undefined;
  onChange: (value: Value) => void;
}) {
  const id = useId();
  if (control.kind === 'toggle')
    return (
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          className="size-4 accent-brand-500"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
        {control.label}
      </label>
    );
  if (control.kind === 'slider') {
    const values = sliderValues(control);
    const current = typeof value === 'number' ? value : values[0]!;
    return (
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="font-medium">
          {control.label}
        </label>
        <input
          id={id}
          type="range"
          className="w-32 accent-brand-500"
          min={values[0]}
          max={values[values.length - 1]}
          step={control.step ?? 1}
          value={current}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output htmlFor={id} className="w-10 font-mono text-xs text-zinc-700">
          {current}
        </output>
      </div>
    );
  }
  const options = control.options ?? [];
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">{control.label}</legend>
      <span aria-hidden className="font-medium">
        {control.label}
      </span>
      <div className="inline-flex overflow-hidden rounded-full border border-zinc-300 bg-white">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={cn(
              'px-3 py-1 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none focus-visible:ring-inset',
              value === option
                ? 'bg-brand-600 text-white'
                : 'bg-white text-zinc-700 hover:bg-zinc-50',
            )}
          >
            {option}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const kindLabel: Record<SimActor['kind'], string> = {
  client: 'client',
  server: 'server',
  database: 'database',
  queue: 'queue',
  cache: 'cache',
  worker: 'worker',
  external: 'external',
  component: 'component',
};

function Stage({ actors, frame }: { actors: SimActor[]; frame: ReturnType<typeof frameAt> }) {
  const active = activeActors(frame);
  const labelOf = (id: string) => actors.find((a) => a.id === id)?.label ?? id;
  const message = frame?.message ?? null;
  return (
    <div className="space-y-3">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {actors.map((actor) => {
          const acting = frame?.actor === actor.id;
          const involved = active.has(actor.id);
          return (
            <li
              key={actor.id}
              aria-current={acting ? 'step' : undefined}
              className={cn(
                'rounded-lg border px-3 py-2 motion-safe:transition-colors',
                acting
                  ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                  : involved
                    ? 'border-brand-200 bg-brand-50/50'
                    : 'border-zinc-200 bg-white',
              )}
            >
              <p className="text-[0.7rem] font-bold tracking-wide text-zinc-500 uppercase">
                {kindLabel[actor.kind]}
              </p>
              <p className="font-semibold break-words text-zinc-900">{actor.label}</p>
            </li>
          );
        })}
      </ul>
      <div
        className={cn(
          'flex min-h-9 items-center justify-center rounded-lg border border-dashed px-3 py-1.5 text-center',
          message ? 'border-brand-300 bg-brand-50 text-zinc-800' : 'border-zinc-200 text-zinc-400',
        )}
      >
        {message ? (
          <p>
            <span className="font-semibold">{labelOf(message.from)}</span>
            <span aria-hidden className="text-brand-500">
              {' '}
              ──▶{' '}
            </span>
            <span className="sr-only"> sends to </span>
            <span className="font-semibold">{labelOf(message.to)}</span>
            <span className="text-brand-700">: {message.label}</span>
          </p>
        ) : (
          <p className="text-xs">No message in this step</p>
        )}
      </div>
    </div>
  );
}

function StatePanel({
  watch,
  state,
  changed,
  highlightKey,
}: {
  watch: string[];
  state: Record<string, Value>;
  changed: string[];
  highlightKey: number;
}) {
  const names = shownVariables(watch, state);
  if (names.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {names.map((name) => {
        const isChanged = changed.includes(name);
        return (
          <div
            // Remounting on each step restarts the highlight fade for changed values.
            key={isChanged ? `${name}:${highlightKey}` : name}
            className={cn(
              'flex items-baseline justify-between gap-3 rounded-lg border px-3 py-1.5',
              isChanged
                ? 'border-accent-500/40 bg-accent-50 motion-safe:animate-flash'
                : 'border-zinc-200 bg-white',
            )}
          >
            <dt className="font-mono text-xs text-zinc-500">{name}</dt>
            <dd className="font-mono text-xs break-all text-zinc-900">
              {show(state[name]!)}
              {isChanged && <span className="sr-only"> (changed)</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function TimelineButton({
  current,
  onClick,
  children,
}: {
  current: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-current={current ? 'step' : undefined}
      onClick={onClick}
      className={cn(
        'rounded-full px-2.5 py-0.5 font-mono text-xs focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none',
        current ? 'bg-brand-600 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200',
      )}
    >
      {children}
    </button>
  );
}
