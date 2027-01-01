'use client';

import type { Mermaid } from 'mermaid';
import { useEffect, useId, useRef, useState } from 'react';
import { Spinner } from '@/components/ui/spinner';
import { mermaidRenderId } from './mermaid-id';

// Loaded on first use so mermaid stays out of the server bundle; initialized once per page.
let mermaidPromise: Promise<Mermaid> | null = null;
function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // Matches the design tokens: brand-50 nodes, brand-500 borders, blue-grey lines, Open Sans.
      theme: 'base',
      themeVariables: {
        primaryColor: '#f1f7f6',
        primaryBorderColor: '#299a8d',
        lineColor: '#454f5b',
        fontFamily: 'var(--font-open-sans), ui-sans-serif, system-ui, sans-serif',
      },
    });
    return mermaid;
  });
  return mermaidPromise;
}

/** Outcome of rendering one source; a result for another source means the current one is loading. */
type Rendered = { source: string; ok: boolean };

export function MermaidDiagram({ source, title }: { source: string; title: string }) {
  const renderId = mermaidRenderId(useId());
  const container = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const status = rendered?.source !== source ? 'loading' : rendered.ok ? 'ready' : 'error';

  useEffect(() => {
    let stale = false;
    loadMermaid()
      .then((mermaid) => mermaid.render(renderId, source))
      .then(({ svg, bindFunctions }) => {
        const el = container.current;
        if (stale || !el) return;
        // Safe: with securityLevel 'strict' mermaid sanitizes the SVG it returns.
        el.innerHTML = svg;
        bindFunctions?.(el);
        setRendered({ source, ok: true });
      })
      .catch(() => {
        if (!stale) setRendered({ source, ok: false });
      });
    return () => {
      stale = true;
    };
  }, [renderId, source]);

  return (
    // role="img" hides children from assistive tech, so it is dropped while the error details show.
    <figure role={status === 'error' ? undefined : 'img'} aria-label={title} className="space-y-2">
      {status === 'loading' && (
        <div className="flex items-center gap-2 py-4 text-sm text-zinc-500">
          <Spinner className="size-4" label="Rendering diagram" />
          Rendering diagram…
        </div>
      )}
      {status === 'error' && (
        <div className="space-y-2 text-sm">
          <p className="text-zinc-600">Diagram could not be rendered.</p>
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-zinc-500 hover:text-zinc-700">
              Show source
            </summary>
            <pre className="mt-2 overflow-x-auto rounded-lg border border-zinc-200 bg-white p-3 font-mono text-xs text-zinc-700">
              {source}
            </pre>
          </details>
        </div>
      )}
      <div
        ref={container}
        hidden={status !== 'ready'}
        className="overflow-x-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      />
    </figure>
  );
}
