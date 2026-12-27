import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { FIXTURE_FILE, databaseUrl } from './env';
import { seed } from './seed';

export default async function globalSetup() {
  const fixture = await seed(databaseUrl());
  mkdirSync(dirname(FIXTURE_FILE), { recursive: true });
  writeFileSync(FIXTURE_FILE, JSON.stringify(fixture));
}
