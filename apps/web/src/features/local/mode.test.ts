import type { LocalInfo } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../../lib/api-client';
import {
  errorText,
  LOCAL_AI_SETUP,
  LOCAL_SIGN_IN_HINT,
  type LocalMode,
  localizedMessage,
  localModeFrom,
  privacyBadge,
} from './mode';

const info: LocalInfo = {
  mode: 'local',
  project: { name: 'shop', branch: 'main', repositoryId: 'r1' },
  ai: { configured: true, label: 'Ollama · qwen2.5-coder:7b', local: true, embeddings: true },
};
const httpError = (status: number | null, message = `HTTP ${status}`) =>
  new ApiClientError({ code: 'X', message, status });
const failed = (error: unknown) => ({ status: 'error' as const, error });

describe('localModeFrom', () => {
  it('is pending until /local answers', () => {
    expect(localModeFrom({ status: 'pending', error: null })).toEqual({ kind: 'pending' });
  });

  it('is local with the project and AI when /local answers', () => {
    expect(localModeFrom({ status: 'success', data: info, error: null })).toEqual({
      kind: 'local',
      info,
    });
  });

  it('is hosted on 404: only the CLI registers /local', () => {
    expect(localModeFrom(failed(httpError(404)))).toEqual({ kind: 'hosted' });
  });

  it('is the signed-out CLI on 401: the route exists, the session does not', () => {
    expect(localModeFrom(failed(httpError(401)))).toEqual({ kind: 'signed-out' });
  });

  it('is unknown (treated as hosted) on server, network and other errors', () => {
    expect(localModeFrom(failed(httpError(503)))).toEqual({ kind: 'unknown' });
    expect(localModeFrom(failed(httpError(null)))).toEqual({ kind: 'unknown' });
    expect(localModeFrom(failed(new Error('boom')))).toEqual({ kind: 'unknown' });
  });
});

describe('privacyBadge', () => {
  it('says a local model keeps code on this machine', () => {
    expect(privacyBadge(info.ai)).toEqual({
      label: 'AI on this machine · Ollama · qwen2.5-coder:7b',
      variant: 'success',
      icon: 'local',
      help: 'Your code never leaves this computer.',
    });
  });

  it('says code excerpts go to a remote provider', () => {
    const badge = privacyBadge({ ...info.ai, label: 'OpenRouter · deepseek', local: false });
    expect(badge).toMatchObject({
      label: 'AI: OpenRouter · deepseek · code excerpts go to this provider',
      variant: 'warning',
      icon: 'remote',
    });
  });

  it('explains how to configure an AI when there is none', () => {
    const badge = privacyBadge({ configured: false, label: null, local: false, embeddings: false });
    expect(badge).toMatchObject({
      label: 'No AI configured · phases only',
      variant: 'neutral',
      icon: 'off',
    });
    expect(badge.help).toContain('CODEBORITO_AI_PROVIDER');
    expect(badge.help).toContain('CODEBORITO_AI_API_KEY');
    expect(badge.help).toContain('restart codeborito');
  });

  it('names the model generically when the label is missing', () => {
    expect(privacyBadge({ ...info.ai, label: null }).label).toBe(
      'AI on this machine · configured model',
    );
  });
});

describe('errorText', () => {
  const local: LocalMode = { kind: 'local', info };
  const hosted: LocalMode = { kind: 'hosted' };
  const signIn = httpError(401, 'Sign in with GitHub to continue.');
  const noLlm = httpError(503, 'The tutor needs OPENROUTER_API_KEY on the server.');

  it('points the CLI to its sign-in link on 401', () => {
    expect(errorText(signIn, local)).toBe(LOCAL_SIGN_IN_HINT);
    expect(errorText(signIn, { kind: 'signed-out' })).toBe(LOCAL_SIGN_IN_HINT);
  });

  it('names the CLI AI settings for "no LLM" errors', () => {
    expect(errorText(noLlm, local)).toBe(`AI is off. ${LOCAL_AI_SETUP}`);
    expect(
      localizedMessage('Lecture generation needs an LLM: set OPENROUTER_API_KEY.', local),
    ).toContain('CODEBORITO_AI_PROVIDER');
  });

  it('keeps hosted (and undecided) messages unchanged', () => {
    for (const mode of [hosted, { kind: 'pending' }, { kind: 'unknown' }] as LocalMode[]) {
      expect(errorText(signIn, mode)).toBe('Sign in with GitHub to continue.');
      expect(errorText(noLlm, mode)).toBe('The tutor needs OPENROUTER_API_KEY on the server.');
    }
    expect(errorText(httpError(500, 'Boom'), local)).toBe('Boom');
  });
});
