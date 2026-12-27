import { describe, expect, it } from 'vitest';
import { extractScriptSignals } from './typescript';

const kinds = (path: string, code: string) =>
  extractScriptSignals(path, code).map((s) => `${s.kind}:${s.key}@${s.evidence.startLine}`);

describe('extractScriptSignals', () => {
  it('treats app/router calls as routes even when the framework import is relative', () => {
    // Express's own examples import the framework as require('../..').
    const code =
      "var express = require('../..');\nvar app = express();\napp.get('/', h);\nrouter.post('/users', h);\n";
    expect(kinds('examples/index.js', code)).toEqual([
      'http.route:router@3',
      'http.route:router@4',
    ]);
  });

  it('classifies supertest requests in tests as integration tests, not HTTP clients', () => {
    const code =
      "describe('GET /', function () {\n  it('works', function (done) {\n    request(app).get('/').expect(200, done);\n  });\n});\n";
    expect(kinds('test/app.js', code)).toEqual([
      'testing.unit:describe-it@1',
      'testing.unit:describe-it@2',
      'testing.integration:http-request@3',
    ]);
  });

  it('keeps API client wrappers as outgoing HTTP calls', () => {
    expect(kinds('src/lib/api.ts', "apiClient.get('/api/v1/repositories');\n")).toEqual([
      'http.client:wrapper@1',
    ]);
  });
});
