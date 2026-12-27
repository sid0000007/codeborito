import { describe, expect, it } from 'vitest';
import {
  budgetSources,
  buildTutorPrompt,
  conversationTitle,
  extractCitations,
  rankLessons,
  type TutorSource,
} from './tutor';

const sources: TutorSource[] = [
  {
    id: 'S1',
    kind: 'code',
    path: 'src/app.ts',
    startLine: 10,
    endLine: 12,
    language: 'TypeScript',
    content:
      'const app = express();\nconst token = "sk-live-abcdefabcdefabcdef1234";\napp.use(router);',
  },
  {
    id: 'S2',
    kind: 'code',
    path: 'src/routes.ts',
    startLine: 1,
    endLine: 2,
    language: 'TypeScript',
    content: 'router.get("/todos", list);\nexport default router;',
  },
  {
    id: 'L1',
    kind: 'lesson',
    lessonId: '7b1d6c1e-55a1-4e43-9d9b-2f4a4c1a0001',
    title: 'HTTP routing',
    content: 'Routes map paths to handlers.',
  },
];

describe('extractCitations', () => {
  it('keeps markers that name given sources, in source order, and removes the rest', () => {
    const out = extractCitations(
      'Routes live in routes.ts [S2] and are mounted in app.ts [S1, S7]. See the lesson [L1]. Made up [S9].',
      sources,
    );
    expect(out.text).toBe(
      'Routes live in routes.ts [S2] and are mounted in app.ts [S1]. See the lesson [L1]. Made up.',
    );
    expect(out.citations.map((c) => c.id)).toEqual(['S1', 'S2', 'L1']);
    expect(out.citations[0]).toEqual({
      id: 'S1',
      kind: 'code',
      path: 'src/app.ts',
      startLine: 10,
      endLine: 12,
    });
    expect(out.citations[2]).toMatchObject({ kind: 'lesson', title: 'HTTP routing' });
    expect(out.removed).toEqual(['S7', 'S9']);
  });

  it('returns no citations for an uncited answer and leaves other brackets alone', () => {
    const out = extractCitations('Arrays look like [1, 2] and links like [docs](x).', sources);
    expect(out.citations).toEqual([]);
    expect(out.text).toBe('Arrays look like [1, 2] and links like [docs](x).');
  });
});

describe('buildTutorPrompt', () => {
  it('numbers code lines, redacts secrets, lists lessons and keeps recent history', () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
      content: `m${i}`,
    }));
    const p = buildTutorPrompt({
      repository: 'acme/api',
      question: 'How are routes mounted?',
      history,
      sources,
    });
    expect(p.system).toContain('[S1] src/app.ts lines 10-12');
    expect(p.system).toContain('  10| const app = express();');
    expect(p.system).not.toContain('sk-live-abcdef');
    expect(p.system).toContain('[L1] Lesson "HTTP routing"');
    expect(p.messages.map((m) => m.content)).toEqual([
      'm4',
      'm5',
      'm6',
      'm7',
      'm8',
      'm9',
      'How are routes mounted?',
    ]);
  });

  it('says when nothing matched', () => {
    expect(
      buildTutorPrompt({ repository: 'a/b', question: 'q', history: [], sources: [] }).system,
    ).toContain('No sources matched');
  });
});

describe('helpers', () => {
  it('budgets sources by size, keeping order', () => {
    expect(budgetSources(sources, 80).map((s) => s.id)).toEqual(['S2', 'L1']);
  });

  it('ranks lessons by overlap with the question', () => {
    const lessons = [
      { title: 'Caching', text: 'Redis keeps hot data.' },
      { title: 'HTTP routing', text: 'Express routers map paths.' },
      { title: 'Testing', text: 'Unit tests.' },
    ];
    expect(
      rankLessons('how does routing map paths in express?', lessons).map((l) => l.title),
    ).toEqual(['HTTP routing']);
    expect(rankLessons('zzz', lessons)).toEqual([]);
  });

  it('makes short titles', () => {
    expect(conversationTitle('  How   does it work? ')).toBe('How does it work?');
    expect(conversationTitle('word '.repeat(30)).length).toBeLessThanOrEqual(58);
  });
});
