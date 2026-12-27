import { describe, expect, it } from 'vitest';
import { commitPhases, detectPhases, phasesForPath, weekOf } from './rules';
import { analyseFixture, history } from './test-helpers';

describe('commit heuristics', () => {
  const fileKinds = {
    'src/auth.ts': ['auth.token', 'config.env', 'errors.custom'],
    'src/db/schema.ts': ['db.orm', 'db.schema'],
  };

  it('maps paths through signals and path conventions', () => {
    expect(phasesForPath('tests/server.test.ts', fileKinds)).toEqual(['testing']);
    expect(phasesForPath('src/components/Button.test.tsx', fileKinds)).toEqual(['testing']);
    expect(phasesForPath('drizzle/0001_users.sql', fileKinds)).toEqual(['data']);
    expect(phasesForPath('src/db/schema.ts', fileKinds)).toEqual(['data']);
    expect(phasesForPath('src/auth.ts', fileKinds)).toEqual(['auth']);
    expect(phasesForPath('src/config.ts', { 'src/config.ts': ['config.env'] })).toEqual([
      'foundation',
    ]);
    expect(phasesForPath('.github/workflows/ci.yml', fileKinds)).toEqual(['delivery']);
    expect(phasesForPath('README.md', fileKinds)).toEqual(['foundation']);
    expect(phasesForPath('package.json', fileKinds)).toEqual(['foundation']);
    expect(phasesForPath('assets/logo.png', fileKinds)).toEqual([]);
  });

  it('splits a commit between phases and rewards a subject that names one', () => {
    expect(
      commitPhases({ subject: 'wip', files: ['drizzle/0001.sql', 'tests/a.test.ts'] }, {}),
    ).toEqual({ data: 0.5, testing: 0.5 });
    const named = commitPhases(
      { subject: 'Add migration for users', files: ['drizzle/0001.sql', 'tests/a.test.ts'] },
      {},
    );
    expect(named.data).toBeGreaterThan(named.testing!);
    expect(commitPhases({ subject: 'Add JWT login', files: [] }, {})).toEqual({ auth: 1 });
    expect(commitPhases({ subject: 'misc', files: ['logo.png'] }, {})).toEqual({});
  });

  it('buckets commits into ISO weeks starting on Monday', () => {
    expect(weekOf(new Date('2026-12-20T12:00:00Z'))).toBe('2026-12-14'); // Sunday
    expect(weekOf(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14'); // Monday
  });
});

describe('phase detection on fixture repositories at known phases', () => {
  it('node-api adding authentication is in the auth phase', async () => {
    const { result } = await analyseFixture('node-api');
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: history([
        [40, 'Initial commit', ['package.json', 'README.md', 'tsconfig.json']],
        [30, 'Add users table', ['src/db/schema.ts', 'drizzle/0000_init.sql']],
        [25, 'Add health route', ['src/server.ts']],
        [6, 'Add JWT verification', ['src/auth.ts']],
        [4, 'Protect routes with requireUser', ['src/auth.ts', 'src/server.ts']],
        [1, 'Handle expired tokens', ['src/auth.ts']],
        [0, 'Bump jsonwebtoken from 9.0.1 to 9.0.2', ['package.json']],
        [0, 'deps: body-parser@^2.4.0 (#7563)', ['package.json']],
        [0, 'chore(deps): update fastify', ['package.json']],
      ]),
    });
    expect(detection.currentPhase).toBe('auth');
    expect(detection.confidence).toBeGreaterThan(0.3);
    const status = Object.fromEntries(detection.phases.map((p) => [p.key, p.status]));
    expect(status).toMatchObject({
      auth: 'current',
      api: 'established',
      data: 'established',
      async: 'established',
      testing: 'established',
      delivery: 'established',
    });
    // Dependency upgrades are maintenance noise, not phase work.
    expect(detection.mappedCommits).toHaveLength(6);
    const auth = detection.phases.find((p) => p.key === 'auth')!;
    expect(auth.evidence[0]!.path).toBe('src/auth.ts');
    expect(auth.commits[0]!.subject).toBe('Handle expired tokens');
    expect(detection.rationale).toMatch(/authentication and security/);
  });

  it('node-api building its schema is in the data phase', async () => {
    const { result } = await analyseFixture('node-api');
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: history([
        [5, 'Set up project', ['package.json', 'README.md']],
        [3, 'Add users table', ['src/db/schema.ts', 'drizzle/0000_init.sql']],
        [2, 'Connect to Postgres', ['src/db/client.ts']],
        [1, 'Add index on email', ['drizzle/0001_email_index.sql']],
      ]),
    });
    expect(detection.currentPhase).toBe('data');
  });

  it('next-app building components is in the ui phase', async () => {
    const { result } = await analyseFixture('next-app');
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: history([
        [9, 'Add items API route', ['app/api/items/route.ts']],
        [3, 'Add Counter component', ['components/Counter.tsx']],
        [2, 'Render item list', ['components/ItemList.tsx', 'app/page.tsx']],
        [1, 'Style the page layout', ['app/page.tsx', 'app/globals.css']],
      ]),
    });
    expect(detection.currentPhase).toBe('ui');
    expect(detection.phases.find((p) => p.key === 'ui')!.status).toBe('current');
  });

  it('python-flask writing tests is in the testing phase', async () => {
    const { result } = await analyseFixture('python-flask');
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: history([
        [12, 'Add item routes', ['app.py']],
        [10, 'Add Item model', ['models.py']],
        [2, 'Test listing items', ['tests/test_app.py']],
        [1, 'Add fixtures for the test client', ['tests/conftest.py', 'tests/test_app.py']],
      ]),
    });
    expect(detection.currentPhase).toBe('testing');
  });

  it('recent work outweighs older, larger work', async () => {
    const { result } = await analyseFixture('node-api');
    const old = Array.from({ length: 8 }, (_, i): [number, string, string[]] => [
      60 + i,
      'Schema work',
      ['src/db/schema.ts'],
    ]);
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: history([
        ...old,
        [2, 'Add CI workflow', ['.github/workflows/ci.yml']],
        [1, 'Add Dockerfile', ['Dockerfile']],
      ]),
    });
    expect(detection.currentPhase).toBe('delivery');
    expect(detection.timeline.length).toBeGreaterThanOrEqual(2);
    expect(detection.timeline.at(-1)!.dominant).toBe('delivery');
    expect(detection.timeline[0]!.dominant).toBe('data');
  });

  it('without history falls back to the most advanced established phase', async () => {
    const { result } = await analyseFixture('node-api');
    const detection = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: [],
    });
    expect(detection.currentPhase).toBe('delivery');
    expect(detection.confidence).toBeLessThanOrEqual(0.5);
    expect(detection.timeline).toEqual([]);
  });

  it('an empty repository has no phase', () => {
    const detection = detectPhases({ signals: [], fileKinds: {}, commits: [] });
    expect(detection.currentPhase).toBeNull();
    expect(detection.phases.every((p) => p.status === 'absent')).toBe(true);
  });

  it('is deterministic regardless of commit order', async () => {
    const { result } = await analyseFixture('node-api');
    const commits = history([
      [3, 'Add users table', ['src/db/schema.ts']],
      [2, 'Add JWT', ['src/auth.ts']],
      [1, 'Add queue', ['src/jobs/queue.ts']],
    ]);
    const a = detectPhases({ signals: result.signals, fileKinds: result.fileKinds, commits });
    const b = detectPhases({
      signals: result.signals,
      fileKinds: result.fileKinds,
      commits: [...commits].reverse(),
    });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
});
