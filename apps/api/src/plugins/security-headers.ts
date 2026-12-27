import type { AppInstance } from '../types';

/** API responses are JSON, redirects or streams: nothing in them may load or be framed. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
/**
 * Media (video/mp4, image/png, text/vtt) opened directly gets a browser media document, which
 * needs to load the media itself and apply its own inline styles. Still never frameable.
 */
export const MEDIA_CSP =
  "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

const MEDIA_ROUTES = new Set(['/api/v1/media/:id']);

export interface SecurityHeadersOptions {
  /** Adds strict-transport-security (production only: it is sticky in browsers). */
  hsts: boolean;
}

/**
 * Security headers on every response. They are set on the raw Node response in onRequest, so
 * Node merges them into whatever is written later: normal replies (Fastify's writeHead), error
 * and 404 replies, and hijacked streams that call `reply.raw.writeHead` themselves (SSE), which
 * never run onSend hooks. Headers a route sets explicitly take precedence.
 */
export function registerSecurityHeaders(app: AppInstance, options: SecurityHeadersOptions): void {
  app.addHook('onRequest', async (request, reply) => {
    const res = reply.raw;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader(
      'content-security-policy',
      MEDIA_ROUTES.has(request.routeOptions.url ?? '') ? MEDIA_CSP : API_CSP,
    );
    if (options.hsts)
      res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  });
}
