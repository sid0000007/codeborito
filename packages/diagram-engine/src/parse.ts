/**
 * Mermaid's own parser, run in Node. Mermaid expects a browser, so a minimal jsdom window is
 * installed once per process before mermaid is first imported. Parsing never renders and never
 * executes diagram content.
 */
import type { Mermaid } from 'mermaid';

let loading: Promise<Mermaid> | undefined;

async function load(): Promise<Mermaid> {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.document === 'undefined') {
    const { JSDOM } = await import('jsdom');
    const { window } = new JSDOM('<!doctype html><html><body></body></html>');
    for (const key of [
      'window',
      'document',
      'DOMParser',
      'Element',
      'HTMLElement',
      'SVGElement',
      'Node',
    ])
      if (typeof g[key] === 'undefined')
        Object.defineProperty(globalThis, key, {
          value: key === 'window' ? window : (window as unknown as Record<string, unknown>)[key],
          configurable: true,
          writable: true,
        });
    if (typeof g.navigator === 'undefined')
      Object.defineProperty(globalThis, 'navigator', {
        value: window.navigator,
        configurable: true,
      });
  }
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
  return mermaid;
}

export type ParseResult = { ok: true; type: string } | { ok: false; error: string };

/** Parses Mermaid source with Mermaid itself; the first line of the error on failure. */
export async function parseMermaid(source: string): Promise<ParseResult> {
  loading ??= load();
  const mermaid = await loading;
  try {
    const result = await mermaid.parse(source);
    return { ok: true, type: result ? result.diagramType : 'unknown' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message.split('\n')[0]!.slice(0, 300) };
  }
}
