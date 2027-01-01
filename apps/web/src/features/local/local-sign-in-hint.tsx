import { KeyRound } from 'lucide-react';

/** What the local CLI's panel shows instead of "Sign in with GitHub" when there is no session. */
export function LocalSignInHint() {
  return (
    <div className="flex gap-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-card sm:p-6">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50">
        <KeyRound className="size-5 text-brand-600" aria-hidden />
      </span>
      <p className="text-[15px] leading-6 text-zinc-700">
        Open the panel with the link printed by{' '}
        <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] text-zinc-800">
          codeborito
        </code>{' '}
        in your terminal (each link works once). Run{' '}
        <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] text-zinc-800">
          codeborito
        </code>{' '}
        again for a new link.
      </p>
    </div>
  );
}
