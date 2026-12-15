'use client';

import { errorDigest } from '@/lib/errors';
import './globals.css';

/** Last-resort boundary for errors in the root layout itself; must render its own <html>. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = errorDigest(error);

  return (
    <html lang="en">
      <body className="grid min-h-dvh place-items-center p-6">
        <title>Application error</title>
        <div role="alert" className="max-w-md space-y-3 text-center">
          <h1 className="text-lg font-semibold">The application failed to load</h1>
          <p className="text-sm text-zinc-600">
            Please try again. If it keeps failing, check the web server logs.
          </p>
          {digest ? <p className="font-mono text-xs text-zinc-400">Ref: {digest}</p> : null}
          <button
            type="button"
            onClick={retry}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white"
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
