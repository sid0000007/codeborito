import type { LocalInfo } from '@app/shared';
import type { BadgeVariant } from '../../components/ui/badge';
import { ApiClientError } from '../../lib/api-client';

/**
 * Where the panel runs. Only the local CLI registers `GET /api/v1/local`, so its answer
 * decides: 200 → local (signed in), 401 → local but signed out (the route exists, the session
 * does not), 404 → the hosted product. Anything else (network, 5xx) is `unknown` and the panel
 * behaves as hosted, as it did before local mode existed.
 */
export type LocalMode =
  | { kind: 'pending' }
  | { kind: 'hosted' }
  | { kind: 'local'; info: LocalInfo }
  | { kind: 'signed-out' }
  | { kind: 'unknown' };

export function localModeFrom(query: {
  status: 'pending' | 'error' | 'success';
  data?: LocalInfo | undefined;
  error: unknown;
}): LocalMode {
  if (query.status === 'success' && query.data) return { kind: 'local', info: query.data };
  if (query.status === 'pending') return { kind: 'pending' };
  if (query.error instanceof ApiClientError) {
    if (query.error.status === 404) return { kind: 'hosted' };
    if (query.error.status === 401) return { kind: 'signed-out' };
  }
  return { kind: 'unknown' };
}

/** True inside the local CLI, signed in or not: no GitHub sign-in or GitHub App exists there. */
export const isLocal = (mode: LocalMode) => mode.kind === 'local' || mode.kind === 'signed-out';

/** Shown instead of "Sign in with GitHub" when the CLI's panel has no session. */
export const LOCAL_SIGN_IN_HINT =
  'Open the panel with the link printed by codeborito in your terminal (each link works once). Run codeborito again for a new link.';

/** How to turn the AI on in the local CLI. */
export const LOCAL_AI_SETUP =
  "Set CODEBORITO_AI_PROVIDER in the project's .env (ollama for a model on this machine, or openrouter / openai with CODEBORITO_AI_API_KEY), then restart codeborito.";

/** Server messages that mean "no LLM is configured" (they name the hosted track's variable). */
const AI_MISSING = /OPENROUTER_API_KEY|needs an LLM/i;

/**
 * Rewrites a server message for the local CLI: "no LLM" errors name the CLI's AI settings.
 * Hosted messages are returned unchanged.
 */
export function localizedMessage(message: string, mode: LocalMode): string {
  return isLocal(mode) && AI_MISSING.test(message) ? `AI is off. ${LOCAL_AI_SETUP}` : message;
}

/**
 * The message to show for a failed request. In the CLI a 401 means "use the sign-in link" and
 * "no LLM" errors explain CODEBORITO_AI_PROVIDER; hosted messages are unchanged.
 */
export function errorText(error: Error, mode: LocalMode): string {
  return isLocal(mode) && error instanceof ApiClientError && error.status === 401
    ? LOCAL_SIGN_IN_HINT
    : localizedMessage(error.message, mode);
}

export interface PrivacyBadgeText {
  label: string;
  variant: BadgeVariant;
  icon: 'local' | 'remote' | 'off';
  /** Extra explanation, shown under the badge. */
  help: string | null;
}

/** The privacy indicator: where code excerpts go when the AI is used. */
export function privacyBadge(ai: LocalInfo['ai']): PrivacyBadgeText {
  if (!ai.configured)
    return {
      label: 'No AI configured · phases only',
      variant: 'neutral',
      icon: 'off',
      help: `Phases and lessons work without AI; lectures and the tutor need it. ${LOCAL_AI_SETUP}`,
    };
  const model = ai.label ?? 'configured model';
  return ai.local
    ? {
        label: `AI on this machine · ${model}`,
        variant: 'success',
        icon: 'local',
        help: 'Your code never leaves this computer.',
      }
    : {
        label: `AI: ${model} · code excerpts go to this provider`,
        variant: 'warning',
        icon: 'remote',
        help: null,
      };
}
