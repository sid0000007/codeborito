import ts from 'typescript';
import type { RawSignal } from './raw';

const IMPORT = 0.7;
const STRUCTURE = 0.9;

/** Module specifier → signal implied by importing it. Prefix keys end with '/' or '*'. */
const IMPORT_SIGNALS: [match: string, kind: string, key: string][] = [
  ['express', 'http.server', 'express'],
  ['fastify', 'http.server', 'fastify'],
  ['koa', 'http.server', 'koa'],
  ['hono', 'http.server', 'hono'],
  ['@nestjs/*', 'http.server', 'nestjs'],
  ['@trpc/server', 'http.server', 'trpc'],
  ['axios', 'http.client', 'axios'],
  ['@octokit/*', 'integration.github', 'octokit'],
  ['drizzle-orm*', 'db.orm', 'drizzle'],
  ['@prisma/client', 'db.orm', 'prisma'],
  ['typeorm', 'db.orm', 'typeorm'],
  ['sequelize', 'db.orm', 'sequelize'],
  ['mongoose', 'db.orm', 'mongoose'],
  ['knex', 'db.orm', 'knex'],
  ['kysely', 'db.orm', 'kysely'],
  ['pg', 'db.driver', 'postgresql'],
  ['postgres', 'db.driver', 'postgresql'],
  ['mysql2*', 'db.driver', 'mysql'],
  ['better-sqlite3', 'db.driver', 'sqlite'],
  ['mongodb', 'db.driver', 'mongodb'],
  ['bullmq', 'jobs.queue', 'bullmq'],
  ['bull', 'jobs.queue', 'bull'],
  ['bee-queue', 'jobs.queue', 'bee-queue'],
  ['agenda', 'jobs.queue', 'agenda'],
  ['ioredis', 'cache.redis', 'redis'],
  ['redis', 'cache.redis', 'redis'],
  ['jsonwebtoken', 'auth.token', 'jwt'],
  ['jose', 'auth.token', 'jwt'],
  ['bcrypt', 'auth.password', 'bcrypt'],
  ['bcryptjs', 'auth.password', 'bcrypt'],
  ['argon2', 'auth.password', 'argon2'],
  ['passport*', 'auth.library', 'passport'],
  ['next-auth*', 'auth.library', 'authjs'],
  ['@auth/*', 'auth.library', 'authjs'],
  ['better-auth*', 'auth.library', 'better-auth'],
  ['lucia', 'auth.library', 'lucia'],
  ['@fastify/cookie', 'auth.session', 'cookies'],
  ['cookie-parser', 'auth.session', 'cookies'],
  ['express-session', 'auth.session', 'server-session'],
  ['@fastify/rate-limit', 'security.rate-limit', 'rate-limit'],
  ['express-rate-limit', 'security.rate-limit', 'rate-limit'],
  ['zod*', 'validation.schema', 'zod'],
  ['yup', 'validation.schema', 'yup'],
  ['joi', 'validation.schema', 'joi'],
  ['valibot', 'validation.schema', 'valibot'],
  ['vitest', 'testing.unit', 'vitest'],
  ['@jest/globals', 'testing.unit', 'jest'],
  ['mocha', 'testing.unit', 'mocha'],
  ['@playwright/test', 'testing.e2e', 'playwright'],
  ['cypress', 'testing.e2e', 'cypress'],
  ['@testing-library/*', 'testing.component', 'testing-library'],
  ['supertest', 'testing.integration', 'supertest'],
  ['@tanstack/react-query', 'ui.data-fetching', 'tanstack-query'],
  ['swr', 'ui.data-fetching', 'swr'],
  ['socket.io*', 'realtime.websocket', 'socket.io'],
  ['ws', 'realtime.websocket', 'ws'],
  ['pino*', 'observability.logging', 'pino'],
  ['winston', 'observability.logging', 'winston'],
  ['@sentry/*', 'observability.monitoring', 'sentry'],
  ['@opentelemetry/*', 'observability.monitoring', 'opentelemetry'],
  ['@anthropic-ai/sdk', 'ai.llm', 'anthropic'],
  ['openai', 'ai.llm', 'openai'],
  ['ai', 'ai.llm', 'vercel-ai'],
  ['child_process', 'system.process', 'child-process'],
];

const SERVER_FRAMEWORK = /^(express|fastify|@fastify\/|fastify-|koa|hono|@nestjs\/)/;
const ROUTE_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'options', 'head']);
const HTTP_VERBS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const NEST_ROUTE_DECORATORS = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'All']);
const TEST_FUNCTIONS = new Set(['describe', 'it', 'test']);
/** Conventional names for server/router objects, used when the framework import is not recognised. */
const ROUTER_RECEIVER = /^(app|router|server|routes?|v\d+)$/;

const bareModule = (specifier: string) => specifier.replace(/^node:/, '');

function matchImport(specifier: string): [kind: string, key: string] | null {
  const mod = bareModule(specifier);
  for (const [match, kind, key] of IMPORT_SIGNALS) {
    if (match.endsWith('*') ? mod.startsWith(match.slice(0, -1)) : mod === match)
      return [kind, key];
    if (match.endsWith('/*') && mod === match.slice(0, -2)) return [kind, key];
  }
  return null;
}

export function scriptKind(path: string): ts.ScriptKind {
  if (/\.tsx$/.test(path)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(path)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export const isScriptPath = (path: string) =>
  /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) && !path.endsWith('.d.ts');

const containsJsx = (node: ts.Node): boolean =>
  ts.isJsxElement(node) ||
  ts.isJsxSelfClosingElement(node) ||
  ts.isJsxFragment(node) ||
  (ts.forEachChild(node, containsJsx) ?? false);

const isPascalCase = (name: string) => /^[A-Z][A-Za-z0-9]*$/.test(name);

/**
 * Extracts structural signals from one TypeScript/JavaScript file. Parsing is syntax-only (no
 * type checker), so it is fast and needs nothing but the file itself.
 */
export function extractScriptSignals(path: string, content: string): RawSignal[] {
  const source = ts.createSourceFile(
    path,
    content,
    ts.ScriptTarget.Latest,
    false,
    scriptKind(path),
  );
  const out: RawSignal[] = [];
  const at = (node: ts.Node, kind: string, key: string, strength = STRUCTURE) => {
    const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const end = source.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
    out.push({ kind, key, strength, evidence: { path, startLine: start, endLine: end } });
  };

  const imports: string[] = [];
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    )
      imports.push(statement.moduleSpecifier.text);
  }
  // CommonJS require('x') and dynamic import('x') are collected while walking.
  const collectRequire = (node: ts.CallExpression) => {
    const [arg] = node.arguments;
    if (
      arg &&
      ts.isStringLiteral(arg) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword)
    )
      imports.push(arg.text);
  };
  const preScan = (node: ts.Node) => {
    if (ts.isCallExpression(node)) collectRequire(node);
    ts.forEachChild(node, preScan);
  };
  preScan(source);

  const serverFramework = imports.map(bareModule).find((m) => SERVER_FRAMEWORK.test(m));
  const routeKey = serverFramework
    ? serverFramework.startsWith('@nestjs/')
      ? 'nestjs'
      : serverFramework.replace(/^@?([a-z]+).*$/, '$1')
    : null;
  const imported = new Set(imports.map(bareModule));
  const isTestFile = /(^|\/)(__tests__|tests?|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
  const isE2e =
    /(^|\/)e2e\//.test(path) || imported.has('@playwright/test') || imported.has('cypress');
  const testKey = imported.has('vitest')
    ? 'vitest'
    : imported.has('@playwright/test')
      ? 'playwright'
      : 'describe-it';

  // Import statements themselves
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const hit = matchImport(statement.moduleSpecifier.text);
      if (hit) at(statement, hit[0], hit[1], IMPORT);
    }
  }

  // Next.js route handlers and API routes are identified by location plus exported verbs.
  const nextRoute = /(^|\/)app\/(.+\/)?route\.[cm]?[jt]sx?$/.test(path);
  const nextApi = /(^|\/)pages\/api\//.test(path);

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      collectRequireSignal(node);
      const callee = node.expression;
      const [first] = node.arguments;
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        const receiver = callee.expression.getText(source);
        if (
          ROUTE_METHODS.has(method) &&
          first &&
          ts.isStringLiteralLike(first) &&
          first.text.startsWith('/')
        ) {
          // `request(app).get('/x')` in tests exercises routes; it is not an outgoing call.
          const testRequest =
            ts.isCallExpression(callee.expression) &&
            /^(request|supertest|agent)$/.test(callee.expression.expression.getText(source));
          if (testRequest) at(node, 'testing.integration', 'http-request');
          else if (routeKey || ROUTER_RECEIVER.test(receiver))
            at(node, 'http.route', routeKey ?? 'router');
          else if (!isTestFile && /client|axios|http|fetcher/i.test(receiver))
            at(node, 'http.client', 'wrapper');
        }
        if (method === 'route' && routeKey && first && ts.isObjectLiteralExpression(first))
          at(node, 'http.route', routeKey);
        if (method === 'transaction') at(node, 'db.transaction', 'transaction');
        if (
          method === 'setCookie' ||
          (method === 'cookie' && /^(res|reply|response)$/.test(receiver))
        )
          at(node, 'auth.session', 'cookies');
        if ((method === 'sign' || method === 'verify') && /^(jwt|jsonwebtoken)$/.test(receiver))
          at(node, 'auth.token', 'jwt');
        if (
          method === 'select' ||
          method === 'insert' ||
          method === 'update' ||
          method === 'delete'
        ) {
          if (/(^|\.)(db|tx|database|trx|knex|prisma)$/.test(receiver))
            at(node, 'db.query', 'query-builder');
        }
        if (method === 'publish' && /redis|pub/i.test(receiver))
          at(node, 'realtime.pubsub', 'redis');
      } else if (ts.isIdentifier(callee)) {
        const name = callee.text;
        if (name === 'fetch') at(node, 'http.client', 'fetch');
        if (/^(pg|mysql|sqlite)Table$/.test(name)) at(node, 'db.schema', 'drizzle');
        if (TEST_FUNCTIONS.has(name) && first && ts.isStringLiteralLike(first))
          at(
            node,
            isE2e ? 'testing.e2e' : 'testing.unit',
            isE2e && testKey === 'describe-it' ? 'e2e' : testKey,
          );
        if (name === 'createHmac' || name === 'timingSafeEqual')
          at(node, 'security.signature', 'hmac');
        if (name === 'createCipheriv') at(node, 'security.encryption', 'aes');
        if (name === 'createHash') at(node, 'security.hashing', 'hash');
        if (/^use[A-Z]/.test(name) && /\.[jt]sx$/.test(path)) {
          if (name === 'useState' || name === 'useReducer') at(node, 'ui.state', 'react-state');
          else if (name === 'useEffect' || name === 'useLayoutEffect')
            at(node, 'ui.effects', 'react-effect');
        }
        if (name === 'spawn' || name === 'execFile' || name === 'exec') {
          if (imported.has('child_process')) at(node, 'system.process', 'child-process');
        }
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (name === 'Queue' && (imported.has('bullmq') || imported.has('bull')))
        at(node, 'jobs.queue', 'bullmq');
      if (name === 'Worker' && imported.has('bullmq')) at(node, 'jobs.worker', 'bullmq');
      if (name === 'Schema' && imported.has('mongoose')) at(node, 'db.schema', 'mongoose');
      if (name === 'EventSource') at(node, 'realtime.sse', 'event-source');
      if (name === 'WebSocket') at(node, 'realtime.websocket', 'websocket');
      if (name === 'Redis' && imported.has('ioredis')) at(node, 'cache.redis', 'redis');
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'env' &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'process'
    ) {
      at(node, 'config.env', 'process-env');
    } else if (ts.isStringLiteralLike(node) && node.text === 'text/event-stream') {
      at(node, 'realtime.sse', 'server-sent-events');
    } else if (
      ts.isDecorator(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression)
    ) {
      const name = node.expression.expression.text;
      if (NEST_ROUTE_DECORATORS.has(name) && imported.has('@nestjs/common'))
        at(node, 'http.route', 'nestjs');
      if (name === 'Entity' && imported.has('typeorm')) at(node, 'db.schema', 'typeorm');
    } else if (ts.isClassDeclaration(node) && node.heritageClauses) {
      const extendsError = node.heritageClauses.some((h) =>
        h.types.some((t) => /(^|\.)\w*Error$/.test(t.expression.getText(source))),
      );
      if (extendsError) at(node, 'errors.custom', 'error-class');
    }

    // React components: PascalCase functions that render JSX.
    if (/\.[jt]sx$/.test(path)) {
      if (
        ts.isFunctionDeclaration(node) &&
        node.name &&
        isPascalCase(node.name.text) &&
        node.body &&
        containsJsx(node.body)
      )
        at(node.name, 'ui.component', 'react');
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        isPascalCase(node.name.text) &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
        containsJsx(node.initializer)
      )
        at(node.name, 'ui.component', 'react');
    }

    // Next.js route handlers: exported functions named after HTTP verbs.
    if ((nextRoute || nextApi) && ts.isFunctionDeclaration(node) && node.name) {
      const exported = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (exported && (nextApi || HTTP_VERBS.has(node.name.text)))
        at(node.name, 'http.route', 'nextjs');
    }
    ts.forEachChild(node, visit);
  };
  function collectRequireSignal(node: ts.CallExpression) {
    const [arg] = node.arguments;
    if (
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      arg &&
      ts.isStringLiteral(arg)
    ) {
      const hit = matchImport(arg.text);
      if (hit) at(node, hit[0], hit[1], IMPORT);
    }
  }
  visit(source);

  if (isTestFile && !out.some((s) => s.kind.startsWith('testing.')))
    out.push({
      kind: isE2e ? 'testing.e2e' : 'testing.unit',
      key: testKey,
      strength: STRUCTURE,
      evidence: { path, startLine: 1, endLine: 1 },
    });
  return out;
}
