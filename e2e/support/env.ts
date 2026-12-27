import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadWorkspaceEnv } from '@app/shared/node';
import type { Fixture } from './seed';

/** Ports differ from `pnpm dev` (3000/4000) and the usual alternatives, so both can run at once. */
export const API_PORT = Number(process.env.E2E_API_PORT ?? 4100);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3200);
/** Must be "localhost": the API checks the Origin header of state changes against it. */
export const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://127.0.0.1:${API_PORT}`;

/** Written by globalSetup, read by specs and globalTeardown. */
export const FIXTURE_FILE = fileURLToPath(new URL('../.state/fixture.json', import.meta.url));

export function databaseUrl(): string {
  loadWorkspaceEnv();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example at the repository root).');
  return url;
}

export const readFixture = (): Fixture => JSON.parse(readFileSync(FIXTURE_FILE, 'utf8')) as Fixture;
