import { describe, expect, it } from 'vitest';
import { skipReason } from './inventory';
import { parseManifest } from './manifests';

describe('parseManifest', () => {
  it('reads PEP 621 and Poetry dependencies from pyproject.toml', () => {
    const manifest = parseManifest(
      'pyproject.toml',
      [
        '[project]',
        'name = "svc"',
        'dependencies = [',
        '  "fastapi>=0.110",',
        '  "SQLAlchemy[asyncio]==2.0",',
        ']',
        '[tool.poetry.group.dev.dependencies]',
        'pytest = "^8"',
      ].join('\n'),
    );
    expect(manifest).toMatchObject({ name: 'svc', ecosystem: 'pypi' });
    expect(manifest?.dependencies).toEqual([
      { name: 'fastapi', version: '>=0.110', scope: 'runtime', line: 4 },
      { name: 'sqlalchemy', version: '==2.0', scope: 'runtime', line: 5 },
      { name: 'pytest', version: '^8', scope: 'dev', line: 8 },
    ]);
  });

  it('reads go.mod require blocks and single requires', () => {
    const manifest = parseManifest(
      'svc/go.mod',
      'module example.com/svc\n\nrequire github.com/a/b v1.0.0\nrequire (\n\tgithub.com/gin-gonic/gin v1.10.0 // indirect\n)\n',
    );
    expect(manifest?.name).toBe('example.com/svc');
    expect(manifest?.dependencies.map((d) => [d.name, d.line])).toEqual([
      ['github.com/a/b', 3],
      ['github.com/gin-gonic/gin', 5],
    ]);
  });

  it('returns null for invalid package.json instead of throwing', () => {
    expect(parseManifest('package.json', '{ not json')).toBeNull();
  });
});

describe('skipReason', () => {
  const entry = (path: string, bytes = 10) => ({ path, bytes, blobSha: '' });
  it('never reads secrets, but keeps env templates readable', () => {
    expect(skipReason(entry('.env'))).toBe('sensitive');
    expect(skipReason(entry('apps/api/.env.production'))).toBe('sensitive');
    expect(skipReason(entry('deploy/key.pem'))).toBe('sensitive');
    expect(skipReason(entry('.env.example'))).toBeNull();
  });
  it('skips vendored, generated, binary and oversized files', () => {
    expect(skipReason(entry('node_modules/x/index.js'))).toBe('vendored');
    expect(skipReason(entry('pnpm-lock.yaml'))).toBe('generated');
    expect(skipReason(entry('public/logo.png'))).toBe('binary');
    expect(skipReason(entry('data.json', 10_000_000))).toBe('too-large');
  });
});
