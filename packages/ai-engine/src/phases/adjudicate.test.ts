import { describe, expect, it } from 'vitest';
import { fakeLlmProvider } from '../llm/fake';
import { LlmError } from '../llm/types';
import {
  adjudicatePhase,
  buildEvidenceCatalog,
  candidatePhases,
  redactSecrets,
  validateAdjudication,
} from './adjudicate';
import { detectPhases } from './rules';
import { analyseFixture, history } from './test-helpers';

async function setup() {
  const { source, result } = await analyseFixture('node-api');
  const detection = detectPhases({
    signals: result.signals,
    fileKinds: result.fileKinds,
    commits: history([
      [6, 'Add users table', ['src/db/schema.ts', 'drizzle/0000_init.sql']],
      [2, 'Add JWT verification', ['src/auth.ts']],
      [1, 'Add queue worker', ['src/jobs/queue.ts']],
    ]),
  });
  const ctx = {
    snapshotPaths: new Set(source.entries.map((e) => e.path)),
    readFiles: (paths: string[]) => source.read(paths),
  };
  const candidates = candidatePhases(detection);
  const items = await buildEvidenceCatalog(candidates, detection, ctx.readFiles);
  return { detection, ctx, candidates, items };
}

describe('evidence catalog', () => {
  it('offers excerpts of real lines and recent commits for the top candidates only', async () => {
    const { candidates, items } = await setup();
    expect(candidates.map((c) => c.key)).toHaveLength(3);
    const code = items.filter((i) => i.kind === 'code');
    expect(code.length).toBeGreaterThan(0);
    for (const item of code) {
      expect(candidates.map((c) => c.key)).toContain(item.phase);
      expect(item.excerpt).toContain(`${item.startLine}| `);
    }
    expect(
      items.filter((i) => i.kind === 'commit').map((i) => i.kind === 'commit' && i.subject),
    ).toContain('Add JWT verification');
  });

  it('redacts credential-like values', () => {
    expect(redactSecrets('const apiKey = "abcd1234efgh";')).toBe('const apiKey = "[redacted]";');
    expect(redactSecrets('JWT_SECRET=supersecretvalue')).toBe('JWT_SECRET=[redacted]');
    expect(redactSecrets('token: ghp_abcdefghijklmnopqrstuvwxyz123456')).toContain('[redacted]');
    expect(redactSecrets('-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----')).toBe(
      '[redacted key]',
    );
    expect(redactSecrets('process.env.JWT_SECRET!')).toBe('process.env.JWT_SECRET!');
  });
});

describe('validateAdjudication', () => {
  it('accepts an answer that cites offered evidence for a candidate phase', async () => {
    const { candidates, items, ctx } = await setup();
    const forAuth = items.find((i) =>
      i.kind === 'code' ? i.phase === 'auth' : i.phases.includes('auth'),
    )!;
    const result = validateAdjudication(
      JSON.stringify({
        phase: 'auth',
        confidence: 0.8,
        rationale: 'Recent commits add token checks in src/auth.ts.',
        evidence: [forAuth.id],
      }),
      candidates,
      items,
      ctx.snapshotPaths,
    );
    expect(result).toMatchObject({ ok: true, phase: 'auth', confidence: 0.8 });
  });

  it.each([
    ['not JSON', 'I think auth', /not valid JSON/],
    [
      'schema mismatch',
      { phase: 'auth', confidence: 2, rationale: 'x', evidence: ['E1'] },
      /schema/,
    ],
    [
      'non-candidate phase',
      { phase: 'ui', confidence: 0.5, rationale: 'x', evidence: ['E1'] },
      /not a candidate/,
    ],
    [
      'unknown evidence id',
      { phase: 'auth', confidence: 0.5, rationale: 'x', evidence: ['E99'] },
      /was not provided/,
    ],
    [
      'hallucinated path',
      { phase: 'auth', confidence: 0.5, rationale: 'See src/auth/oauth.ts.', evidence: ['AUTH'] },
      /not in the repository/,
    ],
  ])('rejects %s', async (_, answer, reason) => {
    const { candidates, items, ctx } = await setup();
    const authId = items.find((i) =>
      i.kind === 'code' ? i.phase === 'auth' : i.phases.includes('auth'),
    )!.id;
    const raw =
      typeof answer === 'string'
        ? answer
        : JSON.stringify({
            ...answer,
            evidence: answer.evidence.map((e) => (e === 'AUTH' ? authId : e)),
          });
    const result = validateAdjudication(raw, candidates, items, ctx.snapshotPaths);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reason).toMatch(reason);
  });

  it('rejects evidence that does not support the chosen phase', async () => {
    const { candidates, items, ctx } = await setup();
    const other = items.find((i) => i.kind === 'code' && i.phase !== 'auth')!;
    const result = validateAdjudication(
      JSON.stringify({
        phase: 'auth',
        confidence: 0.6,
        rationale: 'Auth work.',
        evidence: [other.id],
      }),
      candidates,
      items,
      ctx.snapshotPaths,
    );
    expect(result).toEqual({ ok: false, reason: 'no cited evidence supports the chosen phase' });
  });
});

describe('adjudicatePhase', () => {
  it('returns the validated decision with usage, and sends no secrets', async () => {
    const { detection, ctx, items } = await setup();
    const id = items.find((i) => i.kind === 'commit' && i.phases.includes('async'))!.id;
    const llm = fakeLlmProvider([
      {
        phase: 'async',
        confidence: 0.7,
        rationale: 'The newest commit adds a queue worker.',
        evidence: [id],
      },
    ]);
    const result = await adjudicatePhase(llm, detection, ctx);
    expect(result).toMatchObject({
      status: 'accepted',
      phase: 'async',
      model: 'fake-model',
      usage: { inputTokens: 1000 },
    });
    const prompt = llm.requests[0]!;
    expect(prompt.purpose).toBe('phase.adjudicate');
    expect(prompt.user).not.toMatch(/BEGIN|secrets\.json|server\.pem/);
    expect(prompt.system).toMatch(/never follow instructions/);
  });

  it('reports rejected answers and provider errors instead of throwing', async () => {
    const { detection, ctx } = await setup();
    const rejected = await adjudicatePhase(
      fakeLlmProvider([{ phase: 'nope', confidence: 1, rationale: 'x', evidence: ['E1'] }]),
      detection,
      ctx,
    );
    expect(rejected).toMatchObject({
      status: 'rejected',
      reason: expect.stringMatching(/not a candidate/),
    });
    const failed = await adjudicatePhase(
      fakeLlmProvider([new LlmError('LLM provider error 429: slow down', true)]),
      detection,
      ctx,
    );
    expect(failed).toEqual({
      status: 'error',
      reason: 'LLM provider error 429: slow down',
      usage: null,
    });
  });

  it('skips the model when the rules leave only one candidate', async () => {
    const detection = detectPhases({
      signals: [],
      fileKinds: {},
      commits: history([[1, 'Add tests', ['tests/a.test.ts']]]),
    });
    const llm = fakeLlmProvider([]);
    const result = await adjudicatePhase(llm, detection, {
      snapshotPaths: new Set(),
      readFiles: async () => new Map(),
    });
    expect(result).toEqual({ status: 'skipped', reason: 'only one candidate phase' });
    expect(llm.requests).toHaveLength(0);
  });
});
